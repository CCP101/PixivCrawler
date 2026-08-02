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

from config import DOWNLOAD_CONFIG, TAG_METADATA_CONFIG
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

    def test_select_tag_parses_html_fallback_with_beautifulsoup(self):
        preload_data = {
            "illust": {
                "12345": {
                    "tags": {
                        "tags": [
                            {
                                "tag": "猫",
                                "translation": {"en": "cat"},
                            },
                            {
                                "tag": "オリジナル",
                                "translation": None,
                            },
                        ]
                    }
                }
            }
        }
        html = (
            "<html><head><meta id='meta-preload-data' content='"
            + json.dumps(preload_data, ensure_ascii=False)
            + "'></head></html>"
        )
        response = DummyResponse(
            "https://www.pixiv.net/artworks/12345",
            text=html,
        )

        self.assertEqual(selectTag(response), ["猫", "cat", "オリジナル"])

    def test_collector_uses_ajax_tag_endpoint_and_keeps_tags_in_json(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        original_with_tag = DOWNLOAD_CONFIG["WITH_TAG"]
        original_metadata_db = TAG_METADATA_CONFIG["DB_PATH"]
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
                TAG_METADATA_CONFIG["DB_PATH"] = os.path.join(
                    tmp_dir,
                    "metadata.sqlite3",
                )
                downloader = Downloader(capacity=1)
                collector = Collector(downloader)
                collector.add(["12345"])
                with open(os.path.join(tmp_dir, "tags.json"), "w",
                          encoding="utf-8") as f:
                    json.dump({"67890": ["dog"]}, f)

                with mock.patch("collector.collector.collect",
                                side_effect=fake_collect):
                    collector.collect()

                self.assertEqual(
                    tag_headers[0]["Referer"],
                    "https://www.pixiv.net/artworks/12345")
                self.assertIn(image_url, downloader.url_group)
                with open(os.path.join(tmp_dir, "tags.json"),
                          encoding="utf-8") as f:
                    self.assertEqual(
                        json.load(f),
                        {"67890": ["dog"], "12345": ["猫", "cat"]})
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path
            DOWNLOAD_CONFIG["WITH_TAG"] = original_with_tag
            TAG_METADATA_CONFIG["DB_PATH"] = original_metadata_db

    def test_downloader_accepts_urls(self):
        downloader = Downloader(capacity=1)
        downloader.add([
            "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/1_p0.jpg",
            "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/2_p0.jpg",
        ])

        self.assertIn(
            "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/2_p0.jpg",
            downloader.url_group,
        )

    def test_existing_image_does_not_create_sidecar_tags(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        try:
            with tempfile.TemporaryDirectory() as tmp_dir:
                DOWNLOAD_CONFIG["STORE_PATH"] = tmp_dir + os.sep
                image_name = "98259515_p0.jpg"
                image_path = os.path.join(tmp_dir, image_name)
                with open(image_path, "wb") as f:
                    f.write(b"existing")

                size = downloadImage(
                    "https://i.pximg.net/img-original/img/2022/05/11/00/00/12/"
                    + image_name)

                self.assertEqual(size, 0)
                self.assertFalse(
                    os.path.exists(os.path.join(tmp_dir, "98259515_p0.tags.txt")))
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path

    def test_download_writes_complete_response_atomically(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        original_thread_delay = DOWNLOAD_CONFIG["THREAD_DELAY"]
        response = mock.Mock()
        response.status_code = 200
        response.content = b"complete image"
        response.headers = {"content-length": str(len(response.content))}

        try:
            with tempfile.TemporaryDirectory() as tmp_dir:
                DOWNLOAD_CONFIG["STORE_PATH"] = tmp_dir + os.sep
                DOWNLOAD_CONFIG["THREAD_DELAY"] = 0
                with mock.patch(
                        "downloader.download_image.requests.get",
                        return_value=response), mock.patch(
                            "downloader.download_image.atomicWriteBytes"
                        ) as atomic_write:
                    size = downloadImage(
                        "https://i.pximg.net/img-original/"
                        "img/2022/05/11/00/00/12/98259515_p0.jpg")

                atomic_write.assert_called_once_with(
                    os.path.join(tmp_dir, "98259515_p0.jpg"),
                    b"complete image")
                self.assertGreater(size, 0)
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path
            DOWNLOAD_CONFIG["THREAD_DELAY"] = original_thread_delay

    def test_download_retries_non_success_responses_with_delay(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        original_thread_delay = DOWNLOAD_CONFIG["THREAD_DELAY"]
        original_fail_delay = DOWNLOAD_CONFIG["FAIL_DELAY"]
        original_attempts = DOWNLOAD_CONFIG["N_TIMES"]
        response = mock.Mock(status_code=403)

        try:
            with tempfile.TemporaryDirectory() as tmp_dir:
                DOWNLOAD_CONFIG["STORE_PATH"] = tmp_dir + os.sep
                DOWNLOAD_CONFIG["THREAD_DELAY"] = 0
                DOWNLOAD_CONFIG["FAIL_DELAY"] = 0
                DOWNLOAD_CONFIG["N_TIMES"] = 2
                with mock.patch(
                        "downloader.download_image.requests.get",
                        return_value=response) as request, mock.patch(
                            "downloader.download_image.time.sleep"
                        ) as sleep, mock.patch(
                            "downloader.download_image.writeFailLog"
                        ):
                    size = downloadImage(
                        "https://i.pximg.net/img-original/"
                        "img/2022/05/11/00/00/12/98259515_p0.jpg")

                self.assertEqual(size, 0)
                self.assertEqual(request.call_count, 2)
                self.assertGreaterEqual(sleep.call_count, 3)
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path
            DOWNLOAD_CONFIG["THREAD_DELAY"] = original_thread_delay
            DOWNLOAD_CONFIG["FAIL_DELAY"] = original_fail_delay
            DOWNLOAD_CONFIG["N_TIMES"] = original_attempts

    def test_download_retries_incomplete_content_without_writing(self):
        original_store_path = DOWNLOAD_CONFIG["STORE_PATH"]
        original_thread_delay = DOWNLOAD_CONFIG["THREAD_DELAY"]
        original_fail_delay = DOWNLOAD_CONFIG["FAIL_DELAY"]
        original_attempts = DOWNLOAD_CONFIG["N_TIMES"]
        response = mock.Mock(
            status_code=200,
            content=b"short",
            headers={"content-length": "10"},
        )

        try:
            with tempfile.TemporaryDirectory() as tmp_dir:
                DOWNLOAD_CONFIG["STORE_PATH"] = tmp_dir + os.sep
                DOWNLOAD_CONFIG["THREAD_DELAY"] = 0
                DOWNLOAD_CONFIG["FAIL_DELAY"] = 0
                DOWNLOAD_CONFIG["N_TIMES"] = 2
                with mock.patch(
                        "downloader.download_image.requests.get",
                        return_value=response) as request, mock.patch(
                            "downloader.download_image.time.sleep"
                        ), mock.patch(
                            "downloader.download_image.atomicWriteBytes"
                        ) as atomic_write, mock.patch(
                            "downloader.download_image.writeFailLog"
                        ):
                    size = downloadImage(
                        "https://i.pximg.net/img-original/"
                        "img/2022/05/11/00/00/12/98259515_p0.jpg")

                self.assertEqual(size, 0)
                self.assertEqual(request.call_count, 2)
                atomic_write.assert_not_called()
        finally:
            DOWNLOAD_CONFIG["STORE_PATH"] = original_store_path
            DOWNLOAD_CONFIG["THREAD_DELAY"] = original_thread_delay
            DOWNLOAD_CONFIG["FAIL_DELAY"] = original_fail_delay
            DOWNLOAD_CONFIG["N_TIMES"] = original_attempts
