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

from atomic_files import atomicWriteBytes, mergeJsonMap


class AtomicFilesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_merge_json_map_preserves_existing_keys(self):
        path = self.root / "tags.json"

        mergeJsonMap(path, {"1": ["cat"]})
        mergeJsonMap(path, {"2": ["dog"]})

        self.assertEqual(
            json.loads(path.read_text(encoding="utf-8")),
            {"1": ["cat"], "2": ["dog"]},
        )
        self.assertFalse((self.root / "tags.json.lock").exists())

    def test_merge_json_map_replaces_existing_artwork_tags(self):
        path = self.root / "tags.json"
        path.write_text('{"1": ["old"]}', encoding="utf-8")

        mergeJsonMap(path, {"1": ["new"]})

        self.assertEqual(
            json.loads(path.read_text(encoding="utf-8")),
            {"1": ["new"]},
        )

    def test_merge_json_map_removes_lock_owned_by_dead_process(self):
        path = self.root / "tags.json"
        lock_path = self.root / "tags.json.lock"
        lock_path.write_text("99999999", encoding="ascii")

        mergeJsonMap(path, {"1": ["cat"]})

        self.assertEqual(
            json.loads(path.read_text(encoding="utf-8")),
            {"1": ["cat"]},
        )
        self.assertFalse(lock_path.exists())

    def test_atomic_write_bytes_replaces_target_without_temp_files(self):
        path = self.root / "123_p0.jpg"
        path.write_bytes(b"old")

        atomicWriteBytes(path, b"complete")

        self.assertEqual(path.read_bytes(), b"complete")
        self.assertEqual(list(self.root.glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
