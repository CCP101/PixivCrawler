import os
import runpy
import unittest
from unittest import mock


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CONFIG_PATH = os.path.join(ROOT_DIR, "pixiv_crawler", "config.py")


class ConfigTest(unittest.TestCase):
    def test_cookie_is_loaded_from_environment(self):
        with mock.patch.dict(
                os.environ, {"PIXIV_COOKIE": "cookie-from-environment"}):
            settings = runpy.run_path(CONFIG_PATH)

        self.assertEqual(
            settings["USER_CONFIG"]["COOKIE"],
            "cookie-from-environment",
        )


if __name__ == "__main__":
    unittest.main()
