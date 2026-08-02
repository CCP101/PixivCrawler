import concurrent.futures as futures
import re
import threading
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Set, Tuple

import requests
from atomic_files import mergeJsonMap
from collector.selectors import selectTag
from config import (NETWORK_CONFIG, OUTPUT_CONFIG, TAG_COLLECT_CONFIG,
                    TAG_METADATA_CONFIG, USER_CONFIG)
from tag_metadata_store import TagMetadataStore, loadJsonRecords
from tqdm import tqdm
from utils import printInfo, printWarn, writeFailLog


PIXIV_IMAGE_RE = re.compile(
    r"^(?P<illust_id>\d+)_p\d+\.(?:jpg|jpeg|png|gif|webp)$",
    re.IGNORECASE,
)


class TagRequestLimiter:
    def __init__(self, request_interval: float,
                 max_consecutive_429: int):
        if request_interval < 0:
            raise ValueError("request interval must be non-negative")
        if max_consecutive_429 <= 0:
            raise ValueError("max consecutive 429 must be positive")
        self.request_interval = request_interval
        self.max_consecutive_429 = max_consecutive_429
        self._lock = threading.Lock()
        self._next_request_at = 0.0
        self._consecutive_429 = 0
        self._stop_event = threading.Event()
        self._abort_reason: Optional[str] = None

    @property
    def abort_reason(self) -> Optional[str]:
        with self._lock:
            return self._abort_reason

    def waitForRequest(self) -> bool:
        while not self._stop_event.is_set():
            with self._lock:
                now = time.monotonic()
                delay = self._next_request_at - now
                if delay <= 0:
                    self._next_request_at = now + self.request_interval
                    return True
            self._stop_event.wait(delay)
        return False

    def deferRequests(self, delay: float) -> None:
        with self._lock:
            self._next_request_at = max(
                self._next_request_at,
                time.monotonic() + max(0.0, delay),
            )

    def recordSuccess(self) -> None:
        with self._lock:
            self._consecutive_429 = 0

    def recordRateLimit(self) -> None:
        with self._lock:
            self._consecutive_429 += 1
            if self._consecutive_429 >= self.max_consecutive_429:
                self._abort_reason = (
                    "Pixiv returned repeated 429 responses; stopping TAG "
                    "collection so it can be resumed later"
                )
                self._stop_event.set()

    def abort(self, reason: str) -> None:
        with self._lock:
            if self._abort_reason is None:
                self._abort_reason = reason
            self._stop_event.set()


def findIllustIdsInDirectory(source_dir: Path) -> Set[str]:
    if not source_dir.is_dir():
        raise ValueError(f"source directory does not exist: {source_dir}")

    illust_ids: Set[str] = set()
    for path in source_dir.iterdir():
        if not path.is_file():
            continue
        match = PIXIV_IMAGE_RE.match(path.name)
        if match:
            illust_ids.add(match.group("illust_id"))
    return illust_ids


def _buildTagCollectArgs(illust_id: str) \
        -> Tuple[str, Callable, Dict[str, str]]:
    return (
        f"https://www.pixiv.net/ajax/illust/{illust_id}?lang=zh",
        selectTag,
        {
            "Referer": f"https://www.pixiv.net/artworks/{illust_id}",
            "Cookie": USER_CONFIG["COOKIE"],
            "x-user-id": USER_CONFIG["USER_ID"],
        },
    )


def _retryDelay(attempt: int) -> float:
    return min(
        TAG_COLLECT_CONFIG["MAX_BACKOFF"],
        TAG_COLLECT_CONFIG["FAIL_DELAY"] * (2 ** attempt),
    )


def _retryAfterSeconds(response: requests.Response,
                       fallback: float) -> float:
    value = response.headers.get("Retry-After", "").strip()
    try:
        return max(fallback, float(value))
    except (TypeError, ValueError):
        return fallback


def _handleTagResponse(response: requests.Response, url: str,
                       selector: Callable, limiter: TagRequestLimiter,
                       attempt: int,
                       error_output: bool) -> Tuple[bool, Optional[List[str]]]:
    if response.status_code == 200:
        tags = list(selector(response))
        limiter.recordSuccess()
        return True, tags

    if response.status_code in (401, 403):
        limiter.abort(
            f"Pixiv returned {response.status_code}; check the Cookie "
            "before resuming TAG collection"
        )
        return True, None

    if response.status_code == 429:
        delay = min(
            TAG_COLLECT_CONFIG["MAX_BACKOFF"],
            _retryAfterSeconds(response, _retryDelay(attempt)),
        )
        limiter.deferRequests(delay)
        limiter.recordRateLimit()
        message = limiter.abort_reason or (
            f"Pixiv rate-limited TAG collection; waiting {delay:g}s"
        )
        printWarn(True, message)
        return False, None

    if 500 <= response.status_code < 600:
        delay = _retryDelay(attempt)
        limiter.deferRequests(delay)
        printWarn(
            error_output,
            f"collect {url} returned status {response.status_code}; "
            f"waiting {delay:g}s",
        )
        return False, None

    printWarn(
        error_output,
        f"collect {url} returned status {response.status_code}",
    )
    return True, None


def _collectTag(args: Tuple[str, Callable, Dict[str, str]],
                limiter: TagRequestLimiter) -> Optional[List[str]]:
    url, selector, additional_headers = args
    headers = NETWORK_CONFIG["HEADER"].copy()
    headers.update(additional_headers)
    error_output = OUTPUT_CONFIG["PRINT_ERROR"]

    for attempt in range(TAG_COLLECT_CONFIG["N_TIMES"]):
        if not limiter.waitForRequest():
            return None

        try:
            response = requests.get(
                url,
                headers=headers,
                proxies=NETWORK_CONFIG["PROXY"],
                timeout=10,
            )
            finished, tags = _handleTagResponse(
                response,
                url,
                selector,
                limiter,
                attempt,
                error_output,
            )
            if finished:
                return tags
        except Exception as exc:
            delay = _retryDelay(attempt)
            limiter.deferRequests(delay)
            printWarn(error_output, exc)
            printWarn(
                error_output,
                f"attempt {attempt + 1} failed for {url}; waiting {delay:g}s",
            )

    writeFailLog(f"fail to collect {url} \n")
    return None


def _positiveConfig(value: int, label: str) -> int:
    if value <= 0:
        raise ValueError(f"{label} must be positive")
    return value


def _prepareTagCollection(source_dir: Path, tags_json: Path,
                          metadata_db: Optional[Path]
                          ) -> Tuple[List[str], Path, int, List[str]]:
    illust_ids = sorted(findIllustIdsInDirectory(source_dir))
    printInfo(f"===== collect tags for {len(illust_ids)} local artworks =====")

    current_metadata_db = Path(
        metadata_db
        or TAG_METADATA_CONFIG["DB_PATH"]
        or tags_json.parent / ".pixivcrawler-metadata.sqlite3"
    )
    with TagMetadataStore(current_metadata_db) as metadata:
        if tags_json.exists():
            metadata.importJson(tags_json)
        cached_tags = metadata.loadTags(illust_ids)

    json_tags = loadJsonRecords(tags_json) if tags_json.exists() else {}
    missing_from_json = {
        illust_id: tag_group
        for illust_id, tag_group in cached_tags.items()
        if json_tags.get(illust_id) != tag_group
    }
    if missing_from_json:
        mergeJsonMap(tags_json, missing_from_json)

    existing_ids = set(cached_tags)
    saved_count = len(existing_ids & set(illust_ids))
    pending_ids = [illust_id for illust_id in illust_ids
                   if illust_id not in existing_ids]
    if saved_count:
        printInfo(
            f"===== skipping {saved_count} artworks already in "
            "the TAG metadata database =====")
    return illust_ids, current_metadata_db, saved_count, pending_ids


def _tagCollectionSettings(n_thread: Optional[int],
                           batch_size: Optional[int],
                           batch_delay: Optional[float],
                           request_interval: Optional[float]
                           ) -> Tuple[int, int, float, float]:
    worker_count = _positiveConfig(
        n_thread if n_thread is not None else TAG_COLLECT_CONFIG["N_THREAD"],
        "TAG thread count",
    )
    current_batch_size = _positiveConfig(
        batch_size if batch_size is not None
        else TAG_COLLECT_CONFIG["BATCH_SIZE"],
        "TAG batch size",
    )
    current_batch_delay = (
        batch_delay if batch_delay is not None
        else TAG_COLLECT_CONFIG["BATCH_DELAY"]
    )
    current_request_interval = (
        request_interval if request_interval is not None
        else TAG_COLLECT_CONFIG["REQUEST_INTERVAL"]
    )
    if current_batch_delay < 0:
        raise ValueError("TAG batch delay must be non-negative")
    return (
        worker_count,
        current_batch_size,
        current_batch_delay,
        current_request_interval,
    )


def _collectTagBatch(batch_ids: List[str], worker_count: int,
                     limiter: TagRequestLimiter, pbar) -> Dict[str, List[str]]:
    collect_args = [_buildTagCollectArgs(illust_id)
                    for illust_id in batch_ids]
    with futures.ThreadPoolExecutor(worker_count) as executor:
        results = executor.map(
            lambda args: _collectTag(args, limiter),
            collect_args,
        )
        batch_tags: Dict[str, List[str]] = {}
        for illust_id, tag_group in zip(batch_ids, results):
            if tag_group is not None:
                batch_tags[illust_id] = tag_group
            pbar.update()
    return batch_tags


def _saveTagBatch(metadata_db: Path, tags_json: Path,
                  batch_tags: Dict[str, List[str]]) -> None:
    with TagMetadataStore(metadata_db) as metadata:
        metadata.upsertTags(batch_tags)
    mergeJsonMap(tags_json, batch_tags)


def collectTagsForDirectory(source_dir: Path, tags_json: Path,
                            n_thread: Optional[int] = None,
                            batch_size: Optional[int] = None,
                            batch_delay: Optional[float] = None,
                            request_interval: Optional[float] = None,
                            metadata_db: Optional[Path] = None) \
        -> Tuple[int, int]:
    illust_ids, current_metadata_db, saved_count, pending_ids = \
        _prepareTagCollection(source_dir, tags_json, metadata_db)
    worker_count, current_batch_size, current_batch_delay, \
        current_request_interval = _tagCollectionSettings(
            n_thread,
            batch_size,
            batch_delay,
            request_interval,
        )
    limiter = TagRequestLimiter(
        current_request_interval,
        TAG_COLLECT_CONFIG["MAX_CONSECUTIVE_429"],
    )
    with tqdm(
            total=len(illust_ids),
            initial=saved_count,
            desc="collecting tags") as pbar:
        for start in range(0, len(pending_ids), current_batch_size):
            batch_ids = pending_ids[start:start + current_batch_size]
            batch_tags = _collectTagBatch(
                batch_ids,
                worker_count,
                limiter,
                pbar,
            )
            if batch_tags:
                _saveTagBatch(current_metadata_db, tags_json, batch_tags)
                saved_count += len(batch_tags)

            abort_reason = limiter.abort_reason
            if abort_reason:
                raise RuntimeError(abort_reason)

            has_more = start + current_batch_size < len(pending_ids)
            if has_more and current_batch_delay:
                printInfo(
                    f"===== checkpoint saved; pausing "
                    f"{current_batch_delay:g}s before next TAG batch =====")
                time.sleep(current_batch_delay)

    printInfo(
        f"===== tag collection complete: "
        f"{saved_count}/{len(illust_ids)} saved =====")
    return len(illust_ids), saved_count
