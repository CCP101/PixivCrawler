import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple


SCHEMA_VERSION = 1
DATABASE_FILENAME = "pixiv-metadata.sqlite3"


def defaultMetadataDbPath(
        environ: Optional[Mapping[str, str]] = None) -> Path:
    environment = os.environ if environ is None else environ
    configured = environment.get("PIXIVCRAWLER_METADATA_DB", "").strip()
    if configured:
        return Path(configured).expanduser()

    if os.name == "nt":
        base = environment.get("LOCALAPPDATA", "").strip()
        if base:
            return Path(base) / "PixivCrawler" / DATABASE_FILENAME

    data_home = environment.get("XDG_DATA_HOME", "").strip()
    if data_home:
        return Path(data_home) / "PixivCrawler" / DATABASE_FILENAME
    return Path.home() / ".local" / "share" / "PixivCrawler" / \
        DATABASE_FILENAME


def normalizeTagGroup(value) -> List[str]:
    if not isinstance(value, (list, tuple)):
        raise ValueError("artwork TAGs must be an array")
    result: List[str] = []
    seen = set()
    for item in value:
        if isinstance(item, str):
            tag = item.strip()
        elif isinstance(item, dict):
            candidate = item.get("tag", item.get("name", ""))
            tag = candidate.strip() if isinstance(candidate, str) else ""
        else:
            tag = ""
        if tag and tag not in seen:
            result.append(tag)
            seen.add(tag)
    return result


def recordsFromJsonDocument(document) -> Dict[str, List[str]]:
    if not isinstance(document, dict):
        raise ValueError("TAG index must contain a JSON object")
    for key in ("artworks", "items", "entries"):
        wrapped = document.get(key)
        if isinstance(wrapped, dict):
            return recordsFromJsonDocument(wrapped)

    records: Dict[str, List[str]] = {}
    for illust_id, value in document.items():
        if isinstance(value, dict):
            value = value.get("tags", value.get("tagList"))
        records[str(illust_id)] = normalizeTagGroup(value)
    return records


def loadJsonRecords(path: Path) -> Dict[str, List[str]]:
    with open(path, encoding="utf-8") as source:
        return recordsFromJsonDocument(json.load(source))


def _utcNow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _chunks(values: Sequence[str], size: int = 500):
    for start in range(0, len(values), size):
        yield values[start:start + size]


class TagMetadataStore:
    def __init__(self, path: Path):
        self.path = Path(path).expanduser().resolve()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.connection = sqlite3.connect(self.path, timeout=10)
        self.connection.execute("PRAGMA busy_timeout = 10000")
        self.connection.execute("PRAGMA journal_mode = WAL")
        self.connection.execute("PRAGMA synchronous = NORMAL")
        self._initialize()

    def _initialize(self) -> None:
        with self.connection:
            version = self.connection.execute(
                "PRAGMA user_version"
            ).fetchone()[0]
            if version == 0:
                self.connection.execute(
                    f"PRAGMA user_version = {SCHEMA_VERSION}"
                )
            elif version != SCHEMA_VERSION:
                raise ValueError(
                    f"unsupported TAG metadata schema version: {version}"
                )

            self.connection.execute(
                """
                CREATE TABLE IF NOT EXISTS artworks (
                    illust_id TEXT PRIMARY KEY,
                    tags_json TEXT NOT NULL,
                    fetched_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    source TEXT NOT NULL
                )
                """
            )
            self.connection.execute(
                """
                CREATE TABLE IF NOT EXISTS legacy_imports (
                    source_path TEXT PRIMARY KEY,
                    size INTEGER NOT NULL,
                    mtime_ns INTEGER NOT NULL,
                    record_count INTEGER NOT NULL,
                    imported_at TEXT NOT NULL
                )
                """
            )

    def close(self) -> None:
        self.connection.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self.close()

    def loadTags(self, illust_ids: Iterable[str]) -> Dict[str, List[str]]:
        ids = sorted(set(map(str, illust_ids)))
        result: Dict[str, List[str]] = {}
        for group in _chunks(ids):
            placeholders = ",".join("?" for _ in group)
            rows = self.connection.execute(
                f"""
                SELECT illust_id, tags_json
                FROM artworks
                WHERE illust_id IN ({placeholders})
                """,
                group,
            )
            for illust_id, tags_json in rows:
                result[illust_id] = normalizeTagGroup(json.loads(tags_json))
        return result

    def existingIds(self, illust_ids: Iterable[str]) -> Set[str]:
        return set(self.loadTags(illust_ids))

    def upsertTags(self, updates: Mapping[str, Iterable],
                   source: str = "collector") -> int:
        normalized = {}
        for illust_id, tags in updates.items():
            try:
                values = list(tags)
            except TypeError as exc:
                raise ValueError("artwork TAGs must be an array") from exc
            normalized[str(illust_id)] = normalizeTagGroup(values)
        if not normalized:
            return 0

        changed = 0
        now = _utcNow()
        self.connection.execute("BEGIN IMMEDIATE")
        try:
            for illust_id, incoming_tags in normalized.items():
                row = self.connection.execute(
                    """
                    SELECT tags_json, fetched_at
                    FROM artworks
                    WHERE illust_id = ?
                    """,
                    (illust_id,),
                ).fetchone()
                if row is None:
                    merged_tags = incoming_tags
                    fetched_at = now
                else:
                    current_tags = normalizeTagGroup(json.loads(row[0]))
                    merged_tags = current_tags + [
                        tag for tag in incoming_tags
                        if tag not in current_tags
                    ]
                    fetched_at = row[1]
                    if merged_tags == current_tags:
                        continue

                self.connection.execute(
                    """
                    INSERT INTO artworks (
                        illust_id,
                        tags_json,
                        fetched_at,
                        updated_at,
                        source
                    ) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(illust_id) DO UPDATE SET
                        tags_json = excluded.tags_json,
                        updated_at = excluded.updated_at,
                        source = excluded.source
                    """,
                    (
                        illust_id,
                        json.dumps(merged_tags, ensure_ascii=False),
                        fetched_at,
                        now,
                        source,
                    ),
                )
                changed += 1
            self.connection.commit()
        except Exception:
            self.connection.rollback()
            raise
        return changed

    def importJson(self, path: Path) -> Tuple[int, int]:
        source_path = Path(path).resolve()
        stat = source_path.stat()
        imported = self.connection.execute(
            """
            SELECT size, mtime_ns, record_count
            FROM legacy_imports
            WHERE source_path = ?
            """,
            (str(source_path),),
        ).fetchone()
        if imported and imported[:2] == (stat.st_size, stat.st_mtime_ns):
            return imported[2], 0

        records = loadJsonRecords(source_path)
        changed = self.upsertTags(
            records,
            source=f"legacy-json:{source_path}",
        )
        with self.connection:
            self.connection.execute(
                """
                INSERT INTO legacy_imports (
                    source_path,
                    size,
                    mtime_ns,
                    record_count,
                    imported_at
                ) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(source_path) DO UPDATE SET
                    size = excluded.size,
                    mtime_ns = excluded.mtime_ns,
                    record_count = excluded.record_count,
                    imported_at = excluded.imported_at
                """,
                (
                    str(source_path),
                    stat.st_size,
                    stat.st_mtime_ns,
                    len(records),
                    _utcNow(),
                ),
            )
        return len(records), changed
