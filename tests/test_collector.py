import os
import sys
import unittest


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from collector.collector import Collector
from downloader.downloader import Downloader


class CollectorTest(unittest.TestCase):
    def test_add_deduplicates_artwork_ids_without_starting_network_work(self):
        collector = Collector(Downloader(capacity=1024))

        collector.add(("89362167", "85275328", "89362167"))

        self.assertEqual(
            collector.id_group,
            {"89362167", "85275328"},
        )


if __name__ == "__main__":
    unittest.main()
