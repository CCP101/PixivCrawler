import os
import random
import sys
import unittest


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
IMAGE_MIX_DIR = os.path.join(ROOT_DIR, "image_mix")
original_utils = sys.modules.get("utils")
path_was_added = IMAGE_MIX_DIR not in sys.path
if path_was_added:
    sys.path.insert(0, IMAGE_MIX_DIR)
try:
    from bvh import BVH
finally:
    if path_was_added:
        sys.path.remove(IMAGE_MIX_DIR)
    if original_utils is None:
        sys.modules.pop("utils", None)
    else:
        sys.modules["utils"] = original_utils


class BVHTest(unittest.TestCase):
    def test_constructor_does_not_reset_global_random_state(self):
        original_state = random.getstate()
        try:
            random.seed(1234)
            expected = random.random()
            random.seed(1234)

            BVH(MAX_TIMES=1)

            self.assertEqual(random.random(), expected)
        finally:
            random.setstate(original_state)


if __name__ == "__main__":
    unittest.main()
