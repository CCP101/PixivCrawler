import json
import os
import sys
import tempfile
import unittest
from unittest import mock


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from config import DOWNLOAD_CONFIG
from collector.collector import Collector
from collector.selectors import selectTag
from downloader.download_image import downloadImage
from downloader.downloader import Downloader


class DummyResponse:
    def __init__(self, url, json_data=None, text=""):
        self.url = url
        self._json_data = json_data
        self.text = text

    def json(self):
        if self._json_data is None:
            raise ValueError("no json data")
        return self._json_data


class TagMetadataTest(unittest.TestCase):
    def test_select_tag_keeps_original_and_translations_without_duplicates(self):
        tag_data = {
            "body": {
                "tags": {
                    "tags": [
                        {
                            "tag": "猫",
                            "translation": {
                                "en": "cat",
                                "zh": "猫"
                            }
                        },
                        {
                            "tag": "オリジナル",
                            "translation": None
                        }
                    ]
                }
            }
        }
        response = DummyResponse(
            "https://www.pixiv.net/ajax/illust/12345?lang=zh",
            json_data=tag_data)

        self.assertEqual(selectTag(response), ["猫", "cat", "オリジナル"])

    def test_collector_uses_ajax_tag_endpoint_and_pairs_tags_with_images(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        original_with_tag = DOWNLOAD_CONFIG["WITH_TAG"]
        image_url = (
            "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/"
            "12345_p0.jpg"
        )
        tag_headers = []

        def fake_collect(args):
            url, selector, additional_headers = args
            if "/pages?" in url:
                page_data = {
                    "body": [
                        {"urls": {"original": image_url}}
                    ]
                }
                return selector(DummyResponse(url, json_data=page_data))

            tag_headers.append(additional_headers)
            tag_data = {
                "body": {
                    "tags": {
                        "tags": [
                            {
                                "tag": "猫",
                                "translation": {"en": "cat"}
                            }
                        ]
                    }
                }
            }
            return selector(DummyResponse(url, json_data=tag_data))

        try:
            with tempfile.TemporaryDirectory() as tmp_dir:
                DOWNLOAD_CONFIG["STORE_PATH"] = tmp_dir + os.sep
                DOWNLOAD_CONFIG["WITH_TAG"] = True
                downloader = Downloader(capacity=1)
                collector = Collector(downloader)
                collector.add(["12345"])

                with mock.patch("collector.collector.collect",
                                side_effect=fake_collect):
                    collector.collect()

                self.assertEqual(
                    tag_headers[0]["Referer"],
                    "https://www.pixiv.net/artworks/12345")
                self.assertIn(
                    (image_url, ("猫", "cat")),
                    downloader.url_group)
                with open(os.path.join(tmp_dir, "tags.json"),
                          encoding="utf-8") as f:
                    self.assertEqual(json.load(f), {"12345": ["猫", "cat"]})
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path
            DOWNLOAD_CONFIG["WITH_TAG"] = original_with_tag

    def test_downloader_accepts_urls_with_tags(self):
        downloader = Downloader(capacity=1)
        downloader.add([
            "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/1_p0.jpg",
            (
                "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/2_p0.jpg",
                ["猫", "cat"],
            ),
        ])

        self.assertIn(
            (
                "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/2_p0.jpg",
                ("猫", "cat"),
            ),
            downloader.url_group,
        )

    def test_existing_image_gets_sidecar_tags_without_redownload(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        original_with_tag = DOWNLOAD_CONFIG["WITH_TAG"]
        try:
            with tempfile.TemporaryDirectory() as tmp_dir:
                DOWNLOAD_CONFIG["STORE_PATH"] = tmp_dir + os.sep
                DOWNLOAD_CONFIG["WITH_TAG"] = True
                image_name = "98259515_p0.jpg"
                image_path = os.path.join(tmp_dir, image_name)
                with open(image_path, "wb") as f:
                    f.write(b"existing")

                size = downloadImage((
                    "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/"
                    + image_name,
                    ["猫", "cat"],
                ))

                self.assertEqual(size, 0)
                with open(os.path.join(tmp_dir, "98259515_p0.tags.txt"),
                          encoding="utf-8") as f:
                    self.assertEqual(f.read(), "猫\ncat\n")
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path
            DOWNLOAD_CONFIG["WITH_TAG"] = original_with_tag
