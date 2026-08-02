import os
import sys
import unittest
from unittest import mock


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from collector.collector import Collector
from config import DOWNLOAD_CONFIG, USER_CONFIG
from downloader.downloader import Downloader


class CollectorTest(unittest.TestCase):
    def test_add_deduplicates_artwork_ids_without_starting_network_work(self):
        collector = Collector(Downloader(capacity=1024))

        collector.add(("89362167", "85275328", "89362167"))

        self.assertEqual(
            collector.id_group,
            {"89362167", "85275328"},
        )

    def test_collect_pages_sends_cookie(self):
        original_with_tag = DOWNLOAD_CONFIG["WITH_TAG"]
        original_cookie = USER_CONFIG["COOKIE"]
        captured_headers = []

        def fake_collect(args):
            _, _, additional_headers = args
            captured_headers.append(additional_headers)
            return set()

        try:
            DOWNLOAD_CONFIG["WITH_TAG"] = False
            USER_CONFIG["COOKIE"] = "secret-cookie"
            collector = Collector(Downloader(capacity=1024))
            collector.add(("89362167",))

            with mock.patch(
                    "collector.collector.collect", side_effect=fake_collect):
                collector.collect()

            self.assertEqual(captured_headers[0]["Cookie"], "secret-cookie")
        finally:
            DOWNLOAD_CONFIG["WITH_TAG"] = original_with_tag
            USER_CONFIG["COOKIE"] = original_cookie


if __name__ == "__main__":
    unittest.main()
