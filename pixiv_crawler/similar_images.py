from dataclasses import dataclass
from itertools import combinations
from pathlib import Path
import re
import sys
import time
from typing import Callable, Dict, Iterable, List, Optional, Tuple

import numpy as np
from PIL import Image, ImageOps

from image_fingerprint_cache import (
    CACHE_FILENAME,
    ImageFingerprintCache,
    openImageFingerprintCache,
)


IMAGE_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".bmp",
    ".gif",
}
HASH_BITS = 64
PHASH_SIZE = 32
PHASH_LOW_FREQ_SIZE = 8
FINGERPRINT_ALGORITHM_VERSION = "phash-dct32-low8-v1"
PROGRESS_MIN_INTERVAL_SECONDS = 0.1
RESAMPLE_LANCZOS = getattr(Image, "Resampling", Image).LANCZOS
PIXIV_PAGE_PATTERN = re.compile(r"^(?P<artwork_id>\d+)_p(?P<page>\d+)$")


def _dctMatrix(size: int) -> np.ndarray:
    samples = np.arange(size)
    matrix = np.empty((size, size), dtype=np.float32)
    matrix[0, :] = 1 / np.sqrt(size)
    scale = np.sqrt(2 / size)
    for frequency in range(1, size):
        matrix[frequency, :] = scale * np.cos(
            ((2 * samples + 1) * frequency * np.pi) / (2 * size))
    return matrix


DCT_MATRIX = _dctMatrix(PHASH_SIZE)
ProgressCallback = Callable[[Dict], None]
ProgressClock = Callable[[], float]


class ProgressReporter:
    def __init__(
            self,
            callback: Optional[ProgressCallback],
            min_interval: float = PROGRESS_MIN_INTERVAL_SECONDS,
            clock: ProgressClock = time.monotonic) -> None:
        self.callback = callback
        self.min_interval = min_interval
        self.clock = clock
        self.last_reported_at: Optional[float] = None

    def report(self, event: Dict) -> None:
        if self.callback is None:
            return
        current = event.get("current")
        total = event.get("total")
        force = (
            not isinstance(current, (int, float))
            or not isinstance(total, (int, float))
            or current <= 0
            or total <= 0
            or current >= total
        )
        now = self.clock()
        if (
            force
            or self.last_reported_at is None
            or now - self.last_reported_at >= self.min_interval
        ):
            self.callback(event)
            self.last_reported_at = now


@dataclass
class ImageRecord:
    path: Path
    hash_value: int
    width: int
    height: int
    image_format: str
    size_bytes: int

    @property
    def pixels(self) -> int:
        return self.width * self.height


class UnionFind:
    def __init__(self, size: int) -> None:
        self.parents = list(range(size))

    def find(self, item: int) -> int:
        parent = self.parents[item]
        if parent != item:
            self.parents[item] = self.find(parent)
        return self.parents[item]

    def union(self, left: int, right: int) -> None:
        left_root = self.find(left)
        right_root = self.find(right)
        if left_root != right_root:
            self.parents[right_root] = left_root


class BKTree:
    def __init__(self) -> None:
        self.root: Optional[Dict] = None

    def add(self, value: int, index: int) -> None:
        if self.root is None:
            self.root = {"value": value, "indexes": [index], "children": {}}
            return

        node = self.root
        while True:
            distance = hammingDistance(value, node["value"])
            if distance == 0:
                node["indexes"].append(index)
                return
            child = node["children"].get(distance)
            if child is None:
                node["children"][distance] = {
                    "value": value,
                    "indexes": [index],
                    "children": {},
                }
                return
            node = child

    def query(self, value: int, threshold: int) -> List[int]:
        if self.root is None:
            return []

        matches: List[int] = []
        stack = [self.root]
        while stack:
            node = stack.pop()
            distance = hammingDistance(value, node["value"])
            if distance <= threshold:
                matches.extend(node["indexes"])
            low = distance - threshold
            high = distance + threshold
            for edge, child in node["children"].items():
                if low <= edge <= high:
                    stack.append(child)
        return matches


def hammingDistance(left: int, right: int) -> int:
    return (left ^ right).bit_count()


def perceptualHash(image: Image.Image) -> int:
    normalized = ImageOps.exif_transpose(image).convert("L").resize(
        (PHASH_SIZE, PHASH_SIZE),
        RESAMPLE_LANCZOS,
    )
    pixels = np.asarray(normalized, dtype=np.float32)
    dct = DCT_MATRIX @ pixels @ DCT_MATRIX.T
    low_freq = dct[:PHASH_LOW_FREQ_SIZE, :PHASH_LOW_FREQ_SIZE].copy()
    median = np.median(low_freq.flatten()[1:])
    bits = low_freq > median
    bits[0, 0] = False

    value = 0
    for bit in bits.flatten():
        value = (value << 1) | int(bit)
    return value


def iterImagePaths(source_dir: Path, recursive: bool = False) -> Iterable[Path]:
    pattern = "**/*" if recursive else "*"
    for path in sorted(source_dir.glob(pattern)):
        if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS:
            yield path


def loadImageRecord(path: Path) -> Optional[ImageRecord]:
    try:
        with Image.open(path) as image:
            width, height = ImageOps.exif_transpose(image).size
            return ImageRecord(
                path=path.resolve(),
                hash_value=perceptualHash(image),
                width=width,
                height=height,
                image_format=image.format or path.suffix.lstrip(".").upper(),
                size_bytes=path.stat().st_size,
            )
    except Exception as exc:
        print(f"skipped image {path}: {exc}", file=sys.stderr)
        return None


def cachedImageRecord(path: Path, cache: ImageFingerprintCache,
                      size_bytes: int,
                      modified_ns: int) -> Optional[ImageRecord]:
    cached = cache.get(path, size_bytes, modified_ns)
    if cached is None:
        return None
    return ImageRecord(
        path=path.resolve(),
        hash_value=cached.hash_value,
        width=cached.width,
        height=cached.height,
        image_format=cached.image_format,
        size_bytes=cached.size_bytes,
    )


def imageRecordToDict(record: ImageRecord, representative: ImageRecord) -> Dict:
    return {
        "path": str(record.path),
        "name": record.path.name,
        "width": record.width,
        "height": record.height,
        "format": record.image_format,
        "sizeBytes": record.size_bytes,
        "hash": f"{record.hash_value:016x}",
        "distanceToRepresentative": hammingDistance(
            record.hash_value,
            representative.hash_value,
        ),
    }


def pixivPageIdentity(path: Path) -> Optional[Dict]:
    match = PIXIV_PAGE_PATTERN.match(path.stem)
    if not match:
        return None
    return {
        "artwork_id": match.group("artwork_id"),
        "page": int(match.group("page")),
    }


def shouldIgnoreSameArtworkDifferentPage(left: ImageRecord,
                                         right: ImageRecord) -> bool:
    left_identity = pixivPageIdentity(left.path)
    right_identity = pixivPageIdentity(right.path)
    if left_identity is None or right_identity is None:
        return False
    return (
        left_identity["artwork_id"] == right_identity["artwork_id"]
        and left_identity["page"] != right_identity["page"]
    )


def groupRecords(records: List[ImageRecord], threshold: int,
                 progress_callback: Optional[ProgressCallback] = None
                 ) -> List[List[int]]:
    union_find = UnionFind(len(records))
    tree = BKTree()
    total = len(records)
    for index, record in enumerate(records):
        for matched_index in tree.query(record.hash_value, threshold):
            if shouldIgnoreSameArtworkDifferentPage(
                    record,
                    records[matched_index],
            ):
                continue
            union_find.union(index, matched_index)
        tree.add(record.hash_value, index)
        if progress_callback is not None:
            progress_callback({
                "phase": "grouping",
                "current": index + 1,
                "total": total,
                "label": "匹配相似图片",
            })

    grouped: Dict[int, List[int]] = {}
    for index in range(len(records)):
        root = union_find.find(index)
        grouped.setdefault(root, []).append(index)
    return [group for group in grouped.values() if len(group) > 1]


def summarizeGroup(records: List[ImageRecord], indexes: List[int],
                   group_id: int) -> Dict:
    group_records = [records[index] for index in indexes]
    group_records.sort(
        key=lambda item: (item.pixels, item.size_bytes, item.path.name),
        reverse=True,
    )
    representative = group_records[0]
    distances = [
        hammingDistance(left.hash_value, right.hash_value)
        for left, right in combinations(group_records, 2)
    ]
    return {
        "id": group_id,
        "count": len(group_records),
        "maxDistance": max(distances) if distances else 0,
        "representativePath": str(representative.path),
        "images": [
            imageRecordToDict(record, representative)
            for record in group_records
        ],
    }


def _cacheImageRecord(cache: ImageFingerprintCache, path: Path,
                      record: Optional[ImageRecord],
                      initial_stat) -> None:
    if record is None:
        cache.discard(path)
        return
    try:
        final_stat = path.stat()
    except OSError:
        final_stat = None
    if (
        final_stat is None
        or final_stat.st_size != initial_stat.st_size
        or final_stat.st_mtime_ns != initial_stat.st_mtime_ns
    ):
        cache.discard(path)
        return
    cache.put(
        path=path,
        size_bytes=final_stat.st_size,
        modified_ns=final_stat.st_mtime_ns,
        hash_value=record.hash_value,
        width=record.width,
        height=record.height,
        image_format=record.image_format,
    )


def _loadImageRecordWithCache(
        path: Path,
        cache: Optional[ImageFingerprintCache]
) -> Tuple[Optional[ImageRecord], bool, bool]:
    try:
        initial_stat = path.stat()
    except OSError as exc:
        print(f"skipped image {path}: {exc}", file=sys.stderr)
        return None, False, False

    if cache is not None:
        record = cachedImageRecord(
            path,
            cache,
            initial_stat.st_size,
            initial_stat.st_mtime_ns,
        )
        if record is not None:
            return record, True, False

    record = loadImageRecord(path)
    if cache is not None:
        _cacheImageRecord(cache, path, record, initial_stat)
    return record, False, record is not None


def _loadImageRecords(
        image_paths: List[Path],
        cache: Optional[ImageFingerprintCache],
        progress: ProgressReporter
) -> Tuple[List[ImageRecord], int, int]:
    records: List[ImageRecord] = []
    cached_image_count = 0
    scanned_image_count = 0
    for index, path in enumerate(image_paths, 1):
        record, cache_hit, scanned = _loadImageRecordWithCache(path, cache)
        cached_image_count += int(cache_hit)
        scanned_image_count += int(scanned)
        if record is not None:
            records.append(record)
        progress.report({
            "phase": "hashing",
            "current": index,
            "total": len(image_paths),
            "label": (
                "复用已缓存图片指纹"
                if cache_hit else "计算图片指纹"
            ),
            "path": str(path),
            "cached": cache_hit,
        })
    return records, cached_image_count, scanned_image_count


def findSimilarImages(source_dir: Path, threshold: int = 6,
                      recursive: bool = False,
                      progress_callback: Optional[ProgressCallback] = None
                      ) -> Dict:
    source_dir = source_dir.resolve()
    if not source_dir.is_dir():
        raise ValueError(f"source directory does not exist: {source_dir}")
    if threshold < 0 or threshold > HASH_BITS:
        raise ValueError("threshold must be between 0 and 64")

    image_paths = list(iterImagePaths(source_dir, recursive=recursive))
    progress = ProgressReporter(progress_callback)
    progress.report({
        "phase": "hashing",
        "current": 0,
        "total": len(image_paths),
        "label": "准备读取图片指纹缓存",
    })

    cache = openImageFingerprintCache(
        source_dir,
        FINGERPRINT_ALGORITHM_VERSION,
    )
    try:
        if cache is not None:
            cache.pruneMissing(image_paths, recursive)
        records, cached_image_count, scanned_image_count = _loadImageRecords(
            image_paths,
            cache,
            progress,
        )
    finally:
        if cache is not None:
            cache.close()

    progress.report({
        "phase": "grouping",
        "current": 0,
        "total": len(records),
        "label": "准备匹配相似图片",
    })
    groups = [
        summarizeGroup(records, indexes, group_id)
        for group_id, indexes in enumerate(
            groupRecords(records, threshold, progress.report),
            1,
        )
    ]
    groups.sort(key=lambda group: (-group["count"], group["maxDistance"]))
    for group_id, group in enumerate(groups, 1):
        group["id"] = group_id

    return {
        "sourceDir": str(source_dir),
        "recursive": recursive,
        "threshold": threshold,
        "imageCount": len(records),
        "cachedImageCount": cached_image_count,
        "scannedImageCount": scanned_image_count,
        "cachePath": str(source_dir / CACHE_FILENAME),
        "cacheEnabled": cache is not None,
        "groupCount": len(groups),
        "groups": groups,
    }
