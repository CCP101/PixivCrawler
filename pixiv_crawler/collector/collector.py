import concurrent.futures as futures
import json
import os
from typing import Dict, Iterable, List, Set

from config import DOWNLOAD_CONFIG, USER_CONFIG
from downloader.downloader import Downloader
from tqdm import tqdm
from utils import printInfo

from .collector_unit import collect
from .selectors import selectPage, selectTag


class Collector():
    """[summary]
    collect all image ids in each artwork, and send to downloader
    NOTE: an artwork may contain multiple images
    """

    def __init__(self, downloader: Downloader):
        self.id_group: Set[str] = set()  # illust_id
        self.downloader = downloader

    def add(self, image_ids: Iterable[str]):
        for image_id in image_ids:
            self.id_group.add(image_id)

    def collectTags(self):
        """[summary]
        collect artwork tags and save in tags.json
        """
        printInfo("===== tag collector start =====")

        self.tags: Dict[str, List] = dict()
        n_thread = DOWNLOAD_CONFIG["N_THREAD"]
        with futures.ThreadPoolExecutor(n_thread) as executor:
            with tqdm(total=len(self.id_group), desc="collecting tags") as pbar:
                illust_ids = list(self.id_group)
                urls = [f"https://www.pixiv.net/ajax/illust/{illust_id}?lang=zh"
                        for illust_id in illust_ids]
                additional_headers = [
                    {
                        "Referer": f"https://www.pixiv.net/artworks/{illust_id}",
                        "Cookie": USER_CONFIG["COOKIE"],
                        "x-user-id": USER_CONFIG["USER_ID"]
                    }
                    for illust_id in illust_ids]
                for illust_id, tags in zip(
                        illust_ids, executor.map(collect, zip(
                            urls, [selectTag] * len(urls),
                            additional_headers))):
                    if tags is not None:
                        self.tags[illust_id] = tags
                    pbar.update()

        file_path = DOWNLOAD_CONFIG["STORE_PATH"] + "tags.json"
        os.makedirs(DOWNLOAD_CONFIG["STORE_PATH"], exist_ok=True)
        with open(file_path, "w", encoding="utf-8") as f:
            f.write(json.dumps(self.tags, indent=4, ensure_ascii=False))

        printInfo("===== tag collector complete =====")

    def collect(self):
        """[summary]
        collect all image ids in each artwork, and send to downloader
        NOTE: an artwork may contain multiple images
        """
        if DOWNLOAD_CONFIG["WITH_TAG"]:
            self.collectTags()

        printInfo("===== collector start =====")

        n_thread = DOWNLOAD_CONFIG["N_THREAD"]
        with futures.ThreadPoolExecutor(n_thread) as executor:
            with tqdm(total=len(self.id_group), desc="collecting urls") as pbar:
                illust_ids = list(self.id_group)
                urls = [f"https://www.pixiv.net/ajax/illust/{illust_id}/pages?lang=zh"
                        for illust_id in illust_ids]
                additional_headers = [
                    {
                        "Referer": f"https://www.pixiv.net/artworks/{illust_id}",
                        "x-user-id": USER_CONFIG["USER_ID"]
                    }
                    for illust_id in illust_ids]
                for illust_id, image_urls in zip(illust_ids, executor.map(collect, zip(
                        urls, [selectPage] * len(urls), additional_headers))):
                    if image_urls is not None:
                        if DOWNLOAD_CONFIG["WITH_TAG"]:
                            tags = self.tags.get(illust_id, [])
                            self.downloader.add((image_url, tags)
                                                for image_url in image_urls)
                        else:
                            self.downloader.add(image_urls)
                    pbar.update()

        printInfo("===== collector complete =====")
        printInfo(f"total images: {len(self.downloader.url_group)}")
