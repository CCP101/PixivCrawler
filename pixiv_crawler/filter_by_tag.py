import argparse
import json
import shutil
from pathlib import Path
from typing import Dict, Iterable, List, Set


IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".gif", ".webp"}


def loadTags(tags_json: Path) -> Dict[str, List[str]]:
    with open(tags_json, encoding="utf-8") as f:
        return json.load(f)


def normalizeTag(tag: str, case_sensitive: bool) -> str:
    return tag if case_sensitive else tag.casefold()


def tagMatches(candidate: str, keyword: str, case_sensitive: bool,
               partial: bool) -> bool:
    candidate = normalizeTag(candidate, case_sensitive)
    keyword = normalizeTag(keyword, case_sensitive)
    if partial:
        return keyword in candidate
    return candidate == keyword


def findIllustIds(tags: Dict[str, List[str]], keyword: str,
                  case_sensitive: bool = False,
                  partial: bool = False) -> Set[str]:
    illust_ids: Set[str] = set()
    for illust_id, tag_group in tags.items():
        if any(tagMatches(tag, keyword, case_sensitive, partial)
               for tag in tag_group):
            illust_ids.add(illust_id)
    return illust_ids


def iterImages(source_dir: Path, illust_ids: Iterable[str]):
    prefixes = tuple(f"{illust_id}_" for illust_id in illust_ids)
    if not prefixes:
        return

    for image_path in source_dir.iterdir():
        if not image_path.is_file():
            continue
        if image_path.suffix.lower() not in IMAGE_EXTENSIONS:
            continue
        if image_path.name.startswith(prefixes):
            yield image_path


def moveImages(image_paths: Iterable[Path], output_dir: Path,
               dry_run: bool = False) -> int:
    if not dry_run:
        output_dir.mkdir(parents=True, exist_ok=True)
    moved = 0
    for image_path in image_paths:
        moved += 1
        target_path = output_dir / image_path.name
        print(f"{image_path} -> {target_path}")
        if not dry_run:
            shutil.move(image_path, target_path)
    return moved


def runFilter(tag: str, source_dir: Path, output_dir: Path, tags_json: Path,
              case_sensitive: bool = False, partial: bool = False,
              dry_run: bool = False):
    tags = loadTags(tags_json)
    illust_ids = findIllustIds(tags, tag, case_sensitive, partial)
    image_paths = list(iterImages(source_dir, illust_ids))
    moved = moveImages(image_paths, output_dir, dry_run)
    print(
        f"matched {len(illust_ids)} artworks and moved {moved} images "
        f"for tag: {tag}")
    return len(illust_ids), moved


def buildParser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Move downloaded Pixiv images matching a tag in tags.json.")
    parser.add_argument("tag", help="tag to match, for example cat or 猫")
    parser.add_argument(
        "-s", "--source-dir", default="images",
        help="directory containing downloaded images, default: images")
    parser.add_argument(
        "-o", "--output-dir", required=True,
        help="directory to move matched images into")
    parser.add_argument(
        "-j", "--tags-json",
        help="path to tags.json, default: <source-dir>/tags.json")
    parser.add_argument(
        "--partial", action="store_true",
        help="match when the input tag is contained in a saved tag")
    parser.add_argument(
        "--case-sensitive", action="store_true",
        help="use case-sensitive tag matching")
    parser.add_argument(
        "--dry-run", action="store_true",
        help="print matched moves without writing files")
    return parser


def main() -> int:
    args = buildParser().parse_args()
    source_dir = Path(args.source_dir)
    output_dir = Path(args.output_dir)
    tags_json = Path(args.tags_json) if args.tags_json else source_dir / "tags.json"
    runFilter(
        args.tag, source_dir, output_dir, tags_json,
        args.case_sensitive, args.partial, args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
