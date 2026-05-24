import json
import os
import sys
import tempfile
import unittest
from html import escape


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from config import DOWNLOAD_CONFIG
from downloader.download_image import downloadImage
from downloader.downloader import Downloader

try:
    from collector.selectors import selectTag
except ModuleNotFoundError as exc:
    selectTag = None
    SELECT_TAG_IMPORT_ERROR = exc
else:
    SELECT_TAG_IMPORT_ERROR = None


class DummyResponse:
    def __init__(self, url, text):
        self.url = url
        self.text = text


class TagMetadataTest(unittest.TestCase):
    def test_select_tag_keeps_original_and_translations_without_duplicates(self):
        if selectTag is None:
            self.skipTest(f"missing optional test dependency: {SELECT_TAG_IMPORT_ERROR}")

        preload = {
            "illust": {
                "12345": {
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
        }
        html = (
            '<meta id="meta-preload-data" content="'
            + escape(json.dumps(preload, ensure_ascii=False), quote=True)
            + '">'
        )
        response = DummyResponse("https://www.pixiv.net/artworks/12345", html)

        self.assertEqual(selectTag(response), ["猫", "cat", "オリジナル"])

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
