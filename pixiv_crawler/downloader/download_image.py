import os
import re
import time
from typing import Iterable, List, Optional, Tuple, Union

import requests
from config import DOWNLOAD_CONFIG, NETWORK_CONFIG, OUTPUT_CONFIG
from utils import printError, printInfo, printWarn, writeFailLog


DownloadItem = Union[str, Tuple[str, Iterable[str]]]


def _parseDownloadItem(item: DownloadItem) -> Tuple[str, Optional[List[str]]]:
    if isinstance(item, str):
        return item, None

    url, tags = item
    return url, list(tags)


def _writeTags(image_path: str, tags: Optional[List[str]]) -> None:
    if not DOWNLOAD_CONFIG["WITH_TAG"] or not tags:
        return

    tag_path = os.path.splitext(image_path)[0] + ".tags.txt"
    tag_dir = os.path.dirname(tag_path)
    if tag_dir:
        os.makedirs(tag_dir, exist_ok=True)
    with open(tag_path, "w", encoding="utf-8") as f:
        f.write("\n".join(tags))
        f.write("\n")


def downloadImage(item: DownloadItem) -> float:
    """[summary]
    download image

    Returns: image size (MB)

    NOTE: url sample "https://i.pximg.net/
        img-original/img/2022/05/11/00/00/12/98259515_p0.jpg"
    """

    url, tags = _parseDownloadItem(item)
    image_name = url[url.rfind("/") + 1:]
    result = re.search(r"/(\d+)_", url)
    printError(result is None, "bad url in image downloader")
    image_id = result.group(1)
    headers = {"Referer": f"https://www.pixiv.net/artworks/{image_id}"}
    headers.update(NETWORK_CONFIG["HEADER"])

    verbose_output = OUTPUT_CONFIG["VERBOSE"]
    error_output = OUTPUT_CONFIG["PRINT_ERROR"]
    if verbose_output:
        printInfo(f"downloading {image_name}")
    time.sleep(DOWNLOAD_CONFIG["THREAD_DELAY"])

    image_path = DOWNLOAD_CONFIG["STORE_PATH"] + image_name
    if os.path.exists(image_path):
        _writeTags(image_path, tags)
        printWarn(verbose_output, f"{image_path} exists")
        return 0

    wait_time = 10
    for i in range(DOWNLOAD_CONFIG["N_TIMES"]):
        try:
            response = requests.get(
                url, headers=headers,
                proxies=NETWORK_CONFIG["PROXY"],
                timeout=(4, wait_time))

            if response.status_code == 200:
                image_size = int(
                    response.headers["content-length"])
                # deletc incomplete image
                if len(response.content) != image_size:
                    time.sleep(DOWNLOAD_CONFIG["FAIL_DELAY"])
                    wait_time += 2
                    continue

                with open(image_path, "wb") as f:
                    f.write(response.content)
                _writeTags(image_path, tags)
                if verbose_output:
                    printInfo(f"{image_name} complete")
                return image_size / (1 << 20)

        except Exception as e:
            printWarn(error_output, e)
            printWarn(error_output,
                      f"This is {i} attempt to download {image_name}")

            time.sleep(DOWNLOAD_CONFIG["FAIL_DELAY"])

    printWarn(error_output, f"fail to download {image_name}")
    writeFailLog(f"fail to download {image_name} \n")
    return 0
