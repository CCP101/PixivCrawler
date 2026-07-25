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

import tag_collector  # noqa: E402
from tag_collector import (  # noqa: E402
    TagRequestLimiter,
    _collectTag,
    collectTagsForDirectory,
    findIllustIdsInDirectory,
)


class TagCollectorTest(unittest.TestCase):
    def test_request_limiter_spaces_request_starts_across_workers(self):
        current_time = [10.0]
        limiter = TagRequestLimiter(1.5, max_consecutive_429=3)

        def advance(delay):
            current_time[0] += delay
            return False

        with mock.patch(
                "tag_collector.time.monotonic",
                side_effect=lambda: current_time[0]), mock.patch.object(
                    limiter._stop_event,
                    "wait",
                    side_effect=advance) as wait:
            self.assertTrue(limiter.waitForRequest())
            self.assertTrue(limiter.waitForRequest())

        wait.assert_called_once_with(1.5)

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

            def fake_collect(args, limiter):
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
                                    "translation": {
                                        "en": f"translated-{illust_id}",
                                    },
                                }
                            ]
                        }
                    }
                }
                response = mock.Mock()
                response.url = url
                response.json.return_value = tag_data
                return selector(response)

            with mock.patch(
                    "tag_collector._collectTag",
                    side_effect=fake_collect) as collect_tag:
                found_count, saved_count = collectTagsForDirectory(
                    source_dir=source,
                    tags_json=tags_json,
                )

            self.assertEqual((found_count, saved_count), (2, 2))
            self.assertEqual(collect_tag.call_count, 2)
            self.assertEqual(
                json.loads(tags_json.read_text(encoding="utf-8")),
                {
                    "999": ["existing"],
                    "144431180": ["tag-144431180", "translated-144431180"],
                    "145045333": ["tag-145045333", "translated-145045333"],
                },
            )

    def test_collect_tags_skips_existing_ids_and_checkpoints_each_batch(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            source = Path(tmp_dir)
            for illust_id in ("100", "200", "300"):
                (source / f"{illust_id}_p0.png").write_bytes(b"image")
            tags_json = source / "tags.json"
            tags_json.write_text(
                json.dumps({"100": ["existing"]}),
                encoding="utf-8",
            )

            def fake_collect(args, limiter):
                illust_id = args[0].split("/ajax/illust/")[1].split("?")[0]
                return [f"tag-{illust_id}"]

            with mock.patch(
                    "tag_collector._collectTag",
                    side_effect=fake_collect) as collect_tag, mock.patch(
                        "tag_collector.mergeJsonMap",
                        wraps=tag_collector.mergeJsonMap) as merge_tags, \
                    mock.patch("tag_collector.time.sleep") as sleep:
                result = collectTagsForDirectory(
                    source_dir=source,
                    tags_json=tags_json,
                    n_thread=1,
                    batch_size=1,
                    batch_delay=7,
                    request_interval=0,
                )

            self.assertEqual(result, (3, 3))
            self.assertEqual(collect_tag.call_count, 2)
            self.assertEqual(merge_tags.call_count, 2)
            self.assertEqual(sleep.call_args_list, [mock.call(7)])
            self.assertEqual(
                json.loads(tags_json.read_text(encoding="utf-8")),
                {
                    "100": ["existing"],
                    "200": ["tag-200"],
                    "300": ["tag-300"],
                },
            )

    def test_reuses_central_metadata_after_image_moves_to_new_directory(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            root = Path(tmp_dir)
            source = root / "source"
            destination = root / "destination"
            source.mkdir()
            destination.mkdir()
            image = source / "100_p0.png"
            image.write_bytes(b"image")
            (source / "tags.json").write_text(
                json.dumps({"100": ["cat"]}),
                encoding="utf-8",
            )
            metadata_db = root / "metadata.sqlite3"

            with mock.patch("tag_collector._collectTag") as collect_tag:
                self.assertEqual(
                    collectTagsForDirectory(
                        source,
                        source / "tags.json",
                        metadata_db=metadata_db,
                    ),
                    (1, 1),
                )
                collect_tag.assert_not_called()

            image.replace(destination / image.name)
            with mock.patch("tag_collector._collectTag") as collect_tag:
                self.assertEqual(
                    collectTagsForDirectory(
                        destination,
                        destination / "tags.json",
                        metadata_db=metadata_db,
                    ),
                    (1, 1),
                )
                collect_tag.assert_not_called()

            self.assertEqual(
                json.loads(
                    (destination / "tags.json").read_text(encoding="utf-8")
                ),
                {"100": ["cat"]},
            )

    def test_collect_tag_stops_immediately_on_auth_failure(self):
        response = mock.Mock(status_code=403, headers={})
        limiter = TagRequestLimiter(0, max_consecutive_429=3)

        with mock.patch(
                "tag_collector.requests.get",
                return_value=response) as request:
            result = _collectTag(
                ("https://example.test/1", mock.Mock(), {}),
                limiter,
            )

        self.assertIsNone(result)
        self.assertEqual(request.call_count, 1)
        self.assertIn("403", limiter.abort_reason)

    def test_collect_tags_checkpoints_successes_before_fatal_stop(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            source = Path(tmp_dir)
            (source / "100_p0.png").write_bytes(b"image")
            (source / "200_p0.png").write_bytes(b"image")
            tags_json = source / "tags.json"

            def fake_collect(args, limiter):
                if "/100?" in args[0]:
                    return ["saved-before-stop"]
                limiter.abort("stop test")
                return None

            with mock.patch(
                    "tag_collector._collectTag",
                    side_effect=fake_collect), self.assertRaisesRegex(
                        RuntimeError,
                        "stop test"):
                collectTagsForDirectory(
                    source_dir=source,
                    tags_json=tags_json,
                    request_interval=0,
                )

            self.assertEqual(
                json.loads(tags_json.read_text(encoding="utf-8")),
                {"100": ["saved-before-stop"]},
            )

    def test_collect_tag_stops_after_repeated_rate_limits(self):
        response = mock.Mock(status_code=429, headers={})
        limiter = TagRequestLimiter(0, max_consecutive_429=3)

        with mock.patch.dict(
                "tag_collector.TAG_COLLECT_CONFIG",
                {"N_TIMES": 3, "FAIL_DELAY": 0, "MAX_BACKOFF": 0},
                clear=False), mock.patch(
                    "tag_collector.requests.get",
                    return_value=response) as request, mock.patch(
                        "tag_collector.writeFailLog"):
            result = _collectTag(
                ("https://example.test/1", mock.Mock(), {}),
                limiter,
            )

        self.assertIsNone(result)
        self.assertEqual(request.call_count, 3)
        self.assertIn("repeated 429", limiter.abort_reason)


if __name__ == "__main__":
    unittest.main()
