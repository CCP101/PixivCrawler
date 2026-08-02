import json
import os
import sys
import tempfile
import unittest
from pathlib import Path


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from tag_metadata_store import TagMetadataStore


class TagMetadataStoreTest(unittest.TestCase):
    def test_imports_legacy_json_and_merges_without_losing_tags(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            root = Path(tmp_dir)
            database = root / "metadata.sqlite3"
            first = root / "first.json"
            second = root / "second.json"
            first.write_text(
                json.dumps({"100": ["猫", "cat", "猫"]},
                           ensure_ascii=False),
                encoding="utf-8",
            )
            second.write_text(
                json.dumps({"100": ["cat", "blue"], "200": ["dog"]},
                           ensure_ascii=False),
                encoding="utf-8",
            )

            with TagMetadataStore(database) as metadata:
                self.assertEqual(metadata.importJson(first), (1, 1))
                self.assertEqual(metadata.importJson(second), (2, 2))
                self.assertEqual(
                    metadata.loadTags(["100", "200", "missing"]),
                    {
                        "100": ["猫", "cat", "blue"],
                        "200": ["dog"],
                    },
                )

            with TagMetadataStore(database) as metadata:
                self.assertEqual(metadata.importJson(second), (2, 0))

    def test_rolls_back_entire_batch_when_one_record_is_invalid(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            database = Path(tmp_dir) / "metadata.sqlite3"
            with TagMetadataStore(database) as metadata:
                with self.assertRaisesRegex(ValueError, "array"):
                    metadata.upsertTags({
                        "100": ["cat"],
                        "200": None,
                    })
                self.assertEqual(metadata.loadTags(["100", "200"]), {})


if __name__ == "__main__":
    unittest.main()
