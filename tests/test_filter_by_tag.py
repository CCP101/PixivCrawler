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

from filter_by_tag import (findIllustIds, iterImages, loadTags, moveImages,
                           runFilter)
from tag_metadata_store import TagMetadataStore


class FilterByTagTest(unittest.TestCase):
    def test_find_illust_ids_matches_exact_tag_case_insensitive(self):
        tags = {
            "12345": ["猫", "Cat"],
            "67890": ["dog"],
        }

        self.assertEqual(findIllustIds(tags, "cat"), {"12345"})
        self.assertEqual(findIllustIds(tags, "猫"), {"12345"})
        self.assertEqual(findIllustIds(tags, "at"), set())

    def test_find_illust_ids_supports_partial_match(self):
        tags = {
            "12345": ["オリジナル"],
            "67890": ["landscape"],
        }

        self.assertEqual(
            findIllustIds(tags, "land", partial=True),
            {"67890"})

    def test_moves_images_matching_tag_index(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            source_dir = Path(tmp_dir) / "images"
            output_dir = Path(tmp_dir) / "selected"
            source_dir.mkdir()
            tags_json = source_dir / "tags.json"
            tags_json.write_text(
                json.dumps({
                    "12345": ["猫", "cat"],
                    "67890": ["dog"],
                }, ensure_ascii=False),
                encoding="utf-8")

            (source_dir / "12345_p0.jpg").write_bytes(b"image-0")
            (source_dir / "12345_p1.png").write_bytes(b"image-1")
            (source_dir / "67890_p0.jpg").write_bytes(b"other")
            (source_dir / "12345_p0.tags.txt").write_text(
                "ignored", encoding="utf-8")

            tags = loadTags(tags_json)
            illust_ids = findIllustIds(tags, "cat")
            image_paths = list(iterImages(source_dir, illust_ids))
            moved = moveImages(image_paths, output_dir)

            self.assertEqual(moved, 2)
            self.assertEqual(
                sorted(path.name for path in output_dir.iterdir()),
                ["12345_p0.jpg", "12345_p1.png"])
            self.assertEqual(
                (output_dir / "12345_p0.jpg").read_bytes(),
                b"image-0")
            self.assertFalse((source_dir / "12345_p0.jpg").exists())
            self.assertFalse((source_dir / "12345_p1.png").exists())
            self.assertTrue((source_dir / "67890_p0.jpg").exists())

    def test_dry_run_does_not_create_output_directory(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            source_dir = Path(tmp_dir) / "images"
            output_dir = Path(tmp_dir) / "selected"
            source_dir.mkdir()
            image_path = source_dir / "12345_p0.jpg"
            image_path.write_bytes(b"image")

            moved = moveImages([image_path], output_dir, dry_run=True)

            self.assertEqual(moved, 1)
            self.assertFalse(output_dir.exists())
            self.assertTrue(image_path.exists())

    def test_filter_uses_central_metadata_without_local_tags_json(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            root = Path(tmp_dir)
            source_dir = root / "moved"
            output_dir = root / "selected"
            metadata_db = root / "metadata.sqlite3"
            source_dir.mkdir()
            (source_dir / "12345_p0.jpg").write_bytes(b"image")
            with TagMetadataStore(metadata_db) as metadata:
                metadata.upsertTags({"12345": ["cat"]})

            matched, moved = runFilter(
                tag="cat",
                source_dir=source_dir,
                output_dir=output_dir,
                tags_json=source_dir / "tags.json",
                metadata_db=metadata_db,
            )

            self.assertEqual((matched, moved), (1, 1))
            self.assertTrue((output_dir / "12345_p0.jpg").exists())
