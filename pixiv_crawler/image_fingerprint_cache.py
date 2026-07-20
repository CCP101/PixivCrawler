from dataclasses import dataclass
import os
from pathlib import Path
import sqlite3
import sys
from typing import Dict, Iterable, Optional, Set


CACHE_FILENAME = ".pixivcrawler-image-fingerprints.sqlite3"
CACHE_COMMIT_INTERVAL = 100


@dataclass(frozen=True)
class CachedFingerprint:
    hash_value: int
    width: int
    height: int
    image_format: str
    size_bytes: int


@dataclass(frozen=True)
class _CacheEntry:
    algorithm_version: str
    size_bytes: int
    modified_ns: int
    hash_hex: str
    width: int
    height: int
    image_format: str


class ImageFingerprintCache:
    def __init__(self, source_dir: Path, algorithm_version: str) -> None:
        self.source_dir = source_dir.resolve()
        self.path = self.source_dir / CACHE_FILENAME
        self.algorithm_version = algorithm_version
        self._connection: Optional[sqlite3.Connection] = sqlite3.connect(
            self.path,
            timeout=30,
        )
        try:
            self._connection.execute("PRAGMA busy_timeout = 30000")
            self._connection.execute(
                """
                CREATE TABLE IF NOT EXISTS image_fingerprints (
                    relative_path TEXT PRIMARY KEY,
                    algorithm_version TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    modified_ns INTEGER NOT NULL,
                    hash_hex TEXT NOT NULL,
                    width INTEGER NOT NULL,
                    height INTEGER NOT NULL,
                    image_format TEXT NOT NULL
                )
                """
            )
            self._connection.commit()
            self._entries = self._loadEntries()
        except Exception:
            self._connection.close()
            self._connection = None
            raise
        self._pending_writes = 0

    def _loadEntries(self) -> Dict[str, _CacheEntry]:
        assert self._connection is not None
        rows = self._connection.execute(
            """
            SELECT relative_path, algorithm_version, size_bytes, modified_ns,
                   hash_hex, width, height, image_format
            FROM image_fingerprints
            """
        )
        return {
            row[0]: _CacheEntry(
                algorithm_version=row[1],
                size_bytes=row[2],
                modified_ns=row[3],
                hash_hex=row[4],
                width=row[5],
                height=row[6],
                image_format=row[7],
            )
            for row in rows
        }

    def keyForPath(self, path: Path) -> str:
        relative_path = path.relative_to(self.source_dir).as_posix()
        if os.name == "nt":
            return relative_path.casefold()
        return relative_path

    def get(self, path: Path, size_bytes: int,
            modified_ns: int) -> Optional[CachedFingerprint]:
        entry = self._entries.get(self.keyForPath(path))
        if (
            entry is None
            or entry.algorithm_version != self.algorithm_version
            or entry.size_bytes != size_bytes
            or entry.modified_ns != modified_ns
        ):
            return None
        try:
            hash_value = int(entry.hash_hex, 16)
            width = int(entry.width)
            height = int(entry.height)
        except (TypeError, ValueError):
            return None
        if (
            hash_value < 0
            or hash_value >= (1 << 64)
            or width <= 0
            or height <= 0
            or not isinstance(entry.image_format, str)
            or not entry.image_format
        ):
            return None
        return CachedFingerprint(
            hash_value=hash_value,
            width=width,
            height=height,
            image_format=entry.image_format,
            size_bytes=entry.size_bytes,
        )

    def put(self, path: Path, size_bytes: int, modified_ns: int,
            hash_value: int, width: int, height: int,
            image_format: str) -> None:
        if self._connection is None:
            return
        key = self.keyForPath(path)
        hash_hex = f"{hash_value:016x}"
        entry = _CacheEntry(
            algorithm_version=self.algorithm_version,
            size_bytes=size_bytes,
            modified_ns=modified_ns,
            hash_hex=hash_hex,
            width=width,
            height=height,
            image_format=image_format,
        )
        try:
            self._connection.execute(
                """
                INSERT INTO image_fingerprints (
                    relative_path, algorithm_version, size_bytes, modified_ns,
                    hash_hex, width, height, image_format
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(relative_path) DO UPDATE SET
                    algorithm_version = excluded.algorithm_version,
                    size_bytes = excluded.size_bytes,
                    modified_ns = excluded.modified_ns,
                    hash_hex = excluded.hash_hex,
                    width = excluded.width,
                    height = excluded.height,
                    image_format = excluded.image_format
                """,
                (
                    key,
                    entry.algorithm_version,
                    entry.size_bytes,
                    entry.modified_ns,
                    entry.hash_hex,
                    entry.width,
                    entry.height,
                    entry.image_format,
                ),
            )
            self._entries[key] = entry
            self._pending_writes += 1
            if self._pending_writes >= CACHE_COMMIT_INTERVAL:
                self._connection.commit()
                self._pending_writes = 0
        except sqlite3.Error as exc:
            self._disable(exc)

    def discard(self, path: Path) -> None:
        if self._connection is None:
            return
        key = self.keyForPath(path)
        if key not in self._entries:
            return
        try:
            self._connection.execute(
                "DELETE FROM image_fingerprints WHERE relative_path = ?",
                (key,),
            )
            self._entries.pop(key, None)
            self._pending_writes += 1
        except sqlite3.Error as exc:
            self._disable(exc)

    def pruneMissing(self, image_paths: Iterable[Path],
                     recursive: bool) -> None:
        if self._connection is None:
            return
        seen_keys: Set[str] = {
            self.keyForPath(path)
            for path in image_paths
        }
        if recursive:
            stale_keys = set(self._entries) - seen_keys
        else:
            stale_keys = {
                key for key in self._entries
                if "/" not in key and key not in seen_keys
            }
        if not stale_keys:
            return
        try:
            self._connection.executemany(
                "DELETE FROM image_fingerprints WHERE relative_path = ?",
                ((key,) for key in stale_keys),
            )
            for key in stale_keys:
                self._entries.pop(key, None)
            self._pending_writes += len(stale_keys)
        except sqlite3.Error as exc:
            self._disable(exc)

    def close(self) -> None:
        connection = self._connection
        self._connection = None
        if connection is None:
            return
        try:
            connection.commit()
        except sqlite3.Error as exc:
            print(
                f"image fingerprint cache commit failed at {self.path}: {exc}",
                file=sys.stderr,
            )
        finally:
            connection.close()

    def _disable(self, exc: sqlite3.Error) -> None:
        connection = self._connection
        self._connection = None
        print(
            f"image fingerprint cache disabled at {self.path}: {exc}",
            file=sys.stderr,
        )
        if connection is not None:
            try:
                connection.rollback()
            except sqlite3.Error:
                pass
            connection.close()

    def __enter__(self) -> "ImageFingerprintCache":
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self.close()


def openImageFingerprintCache(
        source_dir: Path,
        algorithm_version: str) -> Optional[ImageFingerprintCache]:
    cache_path = source_dir.resolve() / CACHE_FILENAME
    try:
        return ImageFingerprintCache(source_dir, algorithm_version)
    except (OSError, sqlite3.Error) as exc:
        print(
            f"image fingerprint cache unavailable at {cache_path}: {exc}",
            file=sys.stderr,
        )
        return None
