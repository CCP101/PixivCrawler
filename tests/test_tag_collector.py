import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from tag_collector import collectTagsForDirectory, findIllustIdsInDirectory


class TagCollectorTest(unittest.TestCase):
    def test_find_illust_ids_in_directory_reads_pixiv_image_names_once(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            source = Path(tmp_dir)
            (source / "144431180_p0.png").write_bytes(b"image")
            (source / "144431180_p1.jpg").write_bytes(b"image")
            (source / "145045333_p0.jpeg").write_bytes(b"image")
            (source / "not-a-pixiv-file.png").write_bytes(b"image")
            (source / "144431180_p0.txt").write_text("skip", encoding="utf-8")

            self.assertEqual(
                findIllustIdsInDirectory(source),
                {"144431180", "145045333"},
            )

    def test_collect_tags_for_directory_fetches_and_merges_tags(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            source = Path(tmp_dir) / "images"
            source.mkdir()
            (source / "144431180_p0.png").write_bytes(b"image")
            (source / "145045333_p0.jpg").write_bytes(b"image")
            tags_json = source / "tags.json"
            tags_json.write_text(
                json.dumps({"999": ["existing"]}, ensure_ascii=False),
                encoding="utf-8",
            )

            def fake_collect(args):
                url, selector, additional_headers = args
                illust_id = url.split("/ajax/illust/")[1].split("?")[0]
                self.assertEqual(
                    additional_headers["Referer"],
                    f"https://www.pixiv.net/artworks/{illust_id}",
                )
                tag_data = {
                    "body": {
                        "tags": {
                            "tags": [
                                {
                                    "tag": f"tag-{illust_id}",
                                    "translation": {"en": f"translated-{illust_id}"},
                                }
                            ]
                        }
                    }
                }
                response = mock.Mock()
                response.url = url
                response.json.return_value = tag_data
                return selector(response)

            with mock.patch("tag_collector.collect", side_effect=fake_collect):
                found_count, saved_count = collectTagsForDirectory(
                    source_dir=source,
                    tags_json=tags_json,
                )

            self.assertEqual((found_count, saved_count), (2, 2))
            self.assertEqual(
                json.loads(tags_json.read_text(encoding="utf-8")),
                {
                    "999": ["existing"],
                    "144431180": ["tag-144431180", "translated-144431180"],
                    "145045333": ["tag-145045333", "translated-145045333"],
                },
            )


if __name__ == "__main__":
    unittest.main()
