import os
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from similar_images import findSimilarImages


def makePatternImage(size=(128, 96), variant=False):
    image = Image.new("RGB", size, "#f8fbff")
    draw = ImageDraw.Draw(image)
    if variant:
        draw.rectangle((8, 8, 58, 72), fill="#364b78")
        draw.ellipse((72, 12, 116, 68), fill="#f0a34a")
        draw.line((6, 88, 120, 16), fill="#2d9c7c", width=5)
    else:
        draw.rectangle((12, 10, 84, 54), fill="#2787e4")
        draw.ellipse((56, 26, 116, 86), fill="#f0a34a")
        draw.line((8, 84, 118, 12), fill="#2d9c7c", width=5)
    return image


class SimilarImagesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_finds_same_content_across_format_and_resolution(self):
        original = makePatternImage()
        original.save(self.root / "crawler.png")
        original.resize((256, 192)).save(self.root / "website.jpg", quality=88)
        makePatternImage(variant=True).save(self.root / "different.png")

        result = findSimilarImages(self.root, threshold=6)

        self.assertEqual(result["imageCount"], 3)
        self.assertEqual(result["groupCount"], 1)
        group_names = {
            Path(image["path"]).name
            for image in result["groups"][0]["images"]
        }
        self.assertEqual(group_names, {"crawler.png", "website.jpg"})

    def test_filters_same_pixiv_artwork_different_pages(self):
        original = makePatternImage()
        original.save(self.root / "106027190_p0.png")
        original.resize((256, 192)).save(self.root / "106027190_p4.jpg")

        result = findSimilarImages(self.root, threshold=6)

        self.assertEqual(result["imageCount"], 2)
        self.assertEqual(result["groupCount"], 0)

    def test_keeps_same_pixiv_page_across_formats(self):
        original = makePatternImage()
        original.save(self.root / "106027190_p0.png")
        original.resize((256, 192)).save(self.root / "106027190_p0.jpg")

        result = findSimilarImages(self.root, threshold=6)

        self.assertEqual(result["imageCount"], 2)
        self.assertEqual(result["groupCount"], 1)
        group_names = {
            Path(image["path"]).name
            for image in result["groups"][0]["images"]
        }
        self.assertEqual(group_names, {"106027190_p0.png", "106027190_p0.jpg"})

    def test_different_pixiv_pages_do_not_hide_same_page_duplicates(self):
        original = makePatternImage()
        original.save(self.root / "106027190_p0.png")
        original.resize((256, 192)).save(self.root / "106027190_p0.jpg")
        original.save(self.root / "106027190_p4.png")

        result = findSimilarImages(self.root, threshold=6)

        self.assertEqual(result["imageCount"], 3)
        self.assertEqual(result["groupCount"], 1)
        group_names = {
            Path(image["path"]).name
            for image in result["groups"][0]["images"]
        }
        self.assertEqual(group_names, {"106027190_p0.png", "106027190_p0.jpg"})

    def test_recursive_flag_controls_nested_directories(self):
        nested = self.root / "nested"
        nested.mkdir()
        original = makePatternImage()
        original.save(self.root / "top.png")
        original.resize((64, 48)).save(nested / "nested.webp")

        shallow = findSimilarImages(self.root, threshold=6, recursive=False)
        recursive = findSimilarImages(self.root, threshold=6, recursive=True)

        self.assertEqual(shallow["imageCount"], 1)
        self.assertEqual(shallow["groupCount"], 0)
        self.assertEqual(recursive["imageCount"], 2)
        self.assertEqual(recursive["groupCount"], 1)

    def test_reports_hashing_and_grouping_progress(self):
        original = makePatternImage()
        original.save(self.root / "a.png")
        original.resize((64, 48)).save(self.root / "b.jpg")
        events = []

        findSimilarImages(
            self.root,
            threshold=6,
            progress_callback=events.append,
        )

        self.assertGreaterEqual(len(events), 4)
        self.assertEqual(events[0]["phase"], "hashing")
        self.assertEqual(events[0]["current"], 0)
        self.assertEqual(events[0]["total"], 2)
        self.assertTrue(
            any(event["phase"] == "grouping" for event in events))
        self.assertIn("label", events[-1])


if __name__ == "__main__":
    unittest.main()
