import concurrent.futures as futures
import re
from pathlib import Path
from typing import Dict, List, Set, Tuple

from atomic_files import mergeJsonMap
from collector.collector_unit import collect
from collector.selectors import selectTag
from config import DOWNLOAD_CONFIG, USER_CONFIG
from tqdm import tqdm
from utils import printInfo


PIXIV_IMAGE_RE = re.compile(
    r"^(?P<illust_id>\d+)_p\d+\.(?:jpg|jpeg|png|gif|webp)$",
    re.IGNORECASE,
)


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


def _buildTagCollectArgs(illust_id: str) -> Tuple[str, object, Dict[str, str]]:
    return (
        f"https://www.pixiv.net/ajax/illust/{illust_id}?lang=zh",
        selectTag,
        {
            "Referer": f"https://www.pixiv.net/artworks/{illust_id}",
            "Cookie": USER_CONFIG["COOKIE"],
            "x-user-id": USER_CONFIG["USER_ID"],
        },
    )


def collectTagsForDirectory(source_dir: Path, tags_json: Path) -> Tuple[int, int]:
    illust_ids = sorted(findIllustIdsInDirectory(source_dir))
    printInfo(f"===== collect tags for {len(illust_ids)} local artworks =====")

    tags: Dict[str, List[str]] = {}
    n_thread = DOWNLOAD_CONFIG["N_THREAD"]
    with futures.ThreadPoolExecutor(n_thread) as executor:
        collect_args = [_buildTagCollectArgs(illust_id)
                        for illust_id in illust_ids]
        with tqdm(total=len(illust_ids), desc="collecting tags") as pbar:
            for illust_id, tag_group in zip(
                    illust_ids, executor.map(collect, collect_args)):
                if tag_group is not None:
                    tags[illust_id] = list(tag_group)
                pbar.update()

    if tags:
        mergeJsonMap(tags_json, tags)

    printInfo(
        f"===== tag collection complete: {len(tags)}/{len(illust_ids)} saved =====")
    return len(illust_ids), len(tags)
