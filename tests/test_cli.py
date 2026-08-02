import os
import sys
import tempfile
import unittest
import json
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest import mock


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKAGE_DIR = os.path.join(ROOT_DIR, "pixiv_crawler")
if PACKAGE_DIR not in sys.path:
    sys.path.insert(0, PACKAGE_DIR)

from cli import applyRuntimeConfig, buildProxyConfig, run
from config import (DOWNLOAD_CONFIG, NETWORK_CONFIG, TAG_METADATA_CONFIG,
                    USER_CONFIG)


class DummyCrawler:
    def __init__(self, result=12.5):
        self.result = result
        self.ran = False

    def run(self):
        self.ran = True
        return self.result


class CliTest(unittest.TestCase):
    def setUp(self):
        self.original_user = USER_CONFIG.copy()
        self.original_network = NETWORK_CONFIG.copy()
        self.original_network["PROXY"] = NETWORK_CONFIG["PROXY"].copy()
        self.original_download = DOWNLOAD_CONFIG.copy()
        self.original_metadata = TAG_METADATA_CONFIG.copy()
        self.tmp = tempfile.TemporaryDirectory()
        TAG_METADATA_CONFIG["DB_PATH"] = str(
            Path(self.tmp.name) / "metadata.sqlite3"
        )

    def tearDown(self):
        USER_CONFIG.clear()
        USER_CONFIG.update(self.original_user)
        NETWORK_CONFIG.clear()
        NETWORK_CONFIG.update(self.original_network)
        DOWNLOAD_CONFIG.clear()
        DOWNLOAD_CONFIG.update(self.original_download)
        TAG_METADATA_CONFIG.clear()
        TAG_METADATA_CONFIG.update(self.original_metadata)
        self.tmp.cleanup()

    def test_build_proxy_config_normalizes_proxy_for_both_protocols(self):
        self.assertEqual(buildProxyConfig(""), {})
        self.assertEqual(
            buildProxyConfig("127.0.0.1:1080"),
            {
                "http": "http://127.0.0.1:1080",
                "https": "http://127.0.0.1:1080",
            },
        )
        self.assertEqual(
            buildProxyConfig("https://proxy.example:8443"),
            {
                "http": "https://proxy.example:8443",
                "https": "https://proxy.example:8443",
            },
        )
        with self.assertRaisesRegex(ValueError, "loopback"):
            buildProxyConfig("proxy.example:8080")

    def test_apply_runtime_config_sets_gui_values(self):
        applyRuntimeConfig(
            user_id="42",
            proxy="http://127.0.0.1:1080",
            store_path=self.tmp.name,
            cookie="secret",
            metadata_db=str(Path(self.tmp.name) / "metadata.sqlite3"),
        )

        self.assertEqual(USER_CONFIG["USER_ID"], "42")
        self.assertEqual(USER_CONFIG["COOKIE"], "secret")
        self.assertEqual(
            NETWORK_CONFIG["PROXY"],
            {
                "http": "http://127.0.0.1:1080",
                "https": "http://127.0.0.1:1080",
            },
        )
        self.assertEqual(
            DOWNLOAD_CONFIG["STORE_PATH"],
            os.path.join(os.path.abspath(self.tmp.name), ""),
        )

    def test_run_rejects_crawler_without_cookie(self):
        with self.assertRaisesRegex(ValueError, "Cookie"):
            run(
                [
                    "bookmark",
                    "--user-id",
                    "42",
                    "--max-images",
                    "5",
                    "--capacity-mb",
                    "100",
                    "--store-path",
                    self.tmp.name,
                ],
                environ={},
            )

    def test_run_dispatches_bookmark_and_artist_crawlers(self):
        bookmark = DummyCrawler()
        artist = DummyCrawler()
        factories = {
            "bookmark": mock.Mock(return_value=bookmark),
            "artist": mock.Mock(return_value=artist),
        }
        common = [
            "--user-id",
            "42",
            "--capacity-mb",
            "100",
            "--store-path",
            self.tmp.name,
        ]

        self.assertIsNone(
            run(["bookmark", "--max-images", "5", *common],
                environ={"PIXIV_COOKIE": "secret"}, factories=factories),
        )
        self.assertIsNone(
            run(["artist", "--artist-id", "32548944", *common],
                environ={"PIXIV_COOKIE": "secret"}, factories=factories),
        )

        factories["bookmark"].assert_called_once_with(n_images=5, capacity=100)
        factories["artist"].assert_called_once_with(
            artist_id="32548944", capacity=100)
        self.assertTrue(bookmark.ran)
        self.assertTrue(artist.ran)

    def test_run_dispatches_tag_filter(self):
        source = Path(self.tmp.name) / "images"
        output = Path(self.tmp.name) / "selected"
        source.mkdir()

        with mock.patch("cli.runFilter", return_value=(2, 3)) as filter_run:
            result = run([
                "filter-tag",
                "cat",
                "--source-dir",
                str(source),
                "--output-dir",
                str(output),
                "--partial",
                "--dry-run",
                "--metadata-db",
                str(Path(self.tmp.name) / "metadata.sqlite3"),
            ])

        self.assertIsNone(result)
        filter_run.assert_called_once_with(
            tag="cat",
            source_dir=source,
            output_dir=output,
            tags_json=source / "tags.json",
            case_sensitive=False,
            partial=True,
            dry_run=True,
            metadata_db=Path(self.tmp.name) / "metadata.sqlite3",
        )

    def test_run_dispatches_collect_tags(self):
        source = Path(self.tmp.name) / "images"
        tags_json = Path(self.tmp.name) / "tags.json"
        source.mkdir()

        with mock.patch("cli.collectTagsForDirectory",
                        return_value=(2, 2)) as collect_tags:
            result = run([
                "collect-tags",
                "--source-dir",
                str(source),
                "--tags-json",
                str(tags_json),
                "--user-id",
                "42",
                "--proxy",
                "127.0.0.1:1080",
                "--metadata-db",
                str(Path(self.tmp.name) / "metadata.sqlite3"),
            ], environ={"PIXIV_COOKIE": "secret"})

        self.assertIsNone(result)
        collect_tags.assert_called_once_with(
            source_dir=source,
            tags_json=tags_json,
            metadata_db=Path(self.tmp.name) / "metadata.sqlite3",
        )

    def test_run_dispatches_similar_images_as_json(self):
        source = Path(self.tmp.name) / "images"
        source.mkdir()
        output = StringIO()
        scan_result = {
            "sourceDir": str(source),
            "imageCount": 2,
            "groupCount": 1,
            "groups": [],
        }

        with redirect_stdout(output), mock.patch(
            "cli.findSimilarImages",
            return_value=scan_result,
        ) as find_similar:
            result = run([
                "similar-images",
                "--source-dir",
                str(source),
                "--threshold",
                "5",
                "--recursive",
            ])

        self.assertIsNone(result)
        self.assertEqual(json.loads(output.getvalue()), scan_result)
        find_similar.assert_called_once_with(
            source_dir=source,
            threshold=5,
            recursive=True,
            progress_callback=mock.ANY,
        )


if __name__ == "__main__":
    unittest.main()
