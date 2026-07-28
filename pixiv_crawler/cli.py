import argparse
import ipaddress
import json
import os
import sys
from pathlib import Path
from typing import Dict, Mapping, Optional
from urllib.parse import urlsplit

from config import (DOWNLOAD_CONFIG, NETWORK_CONFIG, TAG_METADATA_CONFIG,
                    USER_CONFIG)
from crawlers.bookmark_crawler import BookmarkCrawler
from crawlers.users_crawler import UserCrawler
from filter_by_tag import runFilter
from similar_images import findSimilarImages
from tag_collector import collectTagsForDirectory
from tag_metadata_store import defaultMetadataDbPath


SIMILAR_IMAGES_PROGRESS_PREFIX = "[SIMILAR_IMAGES_PROGRESS] "


def positiveInt(value: str) -> int:
    number = int(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be a positive integer")
    return number


def nonNegativeInt(value: str) -> int:
    number = int(value)
    if number < 0:
        raise argparse.ArgumentTypeError("must be a non-negative integer")
    return number


def printSimilarImagesProgress(event: Dict) -> None:
    print(
        SIMILAR_IMAGES_PROGRESS_PREFIX
        + json.dumps(event, ensure_ascii=False),
        file=sys.stderr,
        flush=True,
    )


def buildProxyConfig(proxy: str) -> Dict[str, str]:
    proxy = proxy.strip()
    if not proxy:
        return {}
    if "://" not in proxy:
        host = urlsplit(f"//{proxy}").hostname
        try:
            loopback = (
                host == "localhost"
                or ipaddress.ip_address(host).is_loopback
            )
        except (TypeError, ValueError):
            loopback = False
        if not loopback:
            raise ValueError(
                "scheme-less proxy must use localhost or a loopback address")
        proxy = f"http://{proxy}"  # NOSONAR: loopback-only proxy.
    return {"http": proxy, "https": proxy}


def applyRuntimeConfig(user_id: str, proxy: str, store_path: str,
                       cookie: str,
                       metadata_db: Optional[str] = None) -> None:
    USER_CONFIG["USER_ID"] = user_id
    USER_CONFIG["COOKIE"] = cookie
    NETWORK_CONFIG["PROXY"] = buildProxyConfig(proxy)
    DOWNLOAD_CONFIG["STORE_PATH"] = os.path.join(
        os.path.abspath(store_path), "")
    TAG_METADATA_CONFIG["DB_PATH"] = str(
        Path(metadata_db).expanduser().resolve()
        if metadata_db else defaultMetadataDbPath()
    )
    os.makedirs(DOWNLOAD_CONFIG["STORE_PATH"], exist_ok=True)


def addCrawlerArguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--user-id", required=True)
    parser.add_argument("--proxy", default="")
    parser.add_argument("--store-path", required=True)
    parser.add_argument("--capacity-mb", type=positiveInt, required=True)
    parser.add_argument("--metadata-db")


def buildParser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Run Pixiv crawler tasks for the Electron GUI.")
    subparsers = parser.add_subparsers(dest="command", required=True)

    bookmark = subparsers.add_parser("bookmark")
    addCrawlerArguments(bookmark)
    bookmark.add_argument("--max-images", type=positiveInt, required=True)

    artist = subparsers.add_parser("artist")
    addCrawlerArguments(artist)
    artist.add_argument("--artist-id", required=True)

    tag_filter = subparsers.add_parser("filter-tag")
    tag_filter.add_argument("tag")
    tag_filter.add_argument("--source-dir", required=True)
    tag_filter.add_argument("--output-dir", required=True)
    tag_filter.add_argument("--tags-json")
    tag_filter.add_argument("--metadata-db")
    tag_filter.add_argument("--partial", action="store_true")
    tag_filter.add_argument("--case-sensitive", action="store_true")
    tag_filter.add_argument("--dry-run", action="store_true")

    collect_tags = subparsers.add_parser("collect-tags")
    collect_tags.add_argument("--source-dir", required=True)
    collect_tags.add_argument("--tags-json")
    collect_tags.add_argument("--user-id", required=True)
    collect_tags.add_argument("--proxy", default="")
    collect_tags.add_argument("--metadata-db")

    similar_images = subparsers.add_parser("similar-images")
    similar_images.add_argument("--source-dir", required=True)
    similar_images.add_argument("--threshold", type=nonNegativeInt, default=6)
    similar_images.add_argument("--recursive", action="store_true")
    return parser


def _runTagFilter(args: argparse.Namespace) -> None:
    source_dir = Path(args.source_dir)
    tags_json = Path(args.tags_json) if args.tags_json else \
        source_dir / "tags.json"
    metadata_db = Path(args.metadata_db).expanduser() \
        if args.metadata_db else defaultMetadataDbPath()
    runFilter(
        tag=args.tag,
        source_dir=source_dir,
        output_dir=Path(args.output_dir),
        tags_json=tags_json,
        case_sensitive=args.case_sensitive,
        partial=args.partial,
        dry_run=args.dry_run,
        metadata_db=metadata_db,
    )


def _runSimilarImages(args: argparse.Namespace) -> None:
    result = findSimilarImages(
        source_dir=Path(args.source_dir),
        threshold=args.threshold,
        recursive=args.recursive,
        progress_callback=printSimilarImagesProgress,
    )
    print(json.dumps(result, ensure_ascii=False))


def _requiredCookie(environment: Mapping[str, str]) -> str:
    cookie = environment.get("PIXIV_COOKIE", "").strip()
    if not cookie:
        raise ValueError("Pixiv Cookie is required")
    return cookie


def _runCollectTags(args: argparse.Namespace,
                    environment: Mapping[str, str]) -> None:
    source_dir = Path(args.source_dir)
    applyRuntimeConfig(
        user_id=args.user_id,
        proxy=args.proxy,
        store_path=str(source_dir),
        cookie=_requiredCookie(environment),
        metadata_db=args.metadata_db,
    )
    tags_json = Path(args.tags_json) if args.tags_json else \
        source_dir / "tags.json"
    found_count, saved_count = collectTagsForDirectory(
        source_dir=source_dir,
        tags_json=tags_json,
        metadata_db=Path(TAG_METADATA_CONFIG["DB_PATH"]),
    )
    print(
        f"tag collection complete, saved {saved_count}/{found_count} artworks")


def _runCrawler(args: argparse.Namespace, environment: Mapping[str, str],
                factories) -> None:
    cookie = _requiredCookie(environment)

    applyRuntimeConfig(
        user_id=args.user_id,
        proxy=args.proxy,
        store_path=args.store_path,
        cookie=cookie,
        metadata_db=args.metadata_db,
    )

    if factories is None:
        factories = {
            "bookmark": BookmarkCrawler,
            "artist": UserCrawler,
        }

    if args.command == "bookmark":
        crawler = factories["bookmark"](
            n_images=args.max_images, capacity=args.capacity_mb)
    else:
        crawler = factories["artist"](
            artist_id=args.artist_id, capacity=args.capacity_mb)

    flow_size = crawler.run()
    print(f"task complete, downloaded {flow_size:.2f}MB")


def run(argv=None, environ: Optional[Mapping[str, str]] = None,
        factories=None) -> None:
    args = buildParser().parse_args(argv)
    if args.command == "filter-tag":
        _runTagFilter(args)
        return
    if args.command == "similar-images":
        _runSimilarImages(args)
        return

    environment = os.environ if environ is None else environ
    if args.command == "collect-tags":
        _runCollectTags(args, environment)
        return
    _runCrawler(args, environment, factories)


def main() -> int:
    try:
        run()
        return 0
    except Exception as exc:
        print(f"[ERROR]: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
