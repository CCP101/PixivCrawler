import json
import os
import tempfile
import time
from pathlib import Path
from typing import Dict, List, Union


PathLike = Union[str, Path]


def isProcessRunning(pid: int) -> bool:
    try:
        os.kill(pid, 0)
        return True
    except PermissionError:
        return True
    except OSError:
        return False


class FileLock:
    def __init__(self, target: PathLike, timeout: float = 10.0,
                 poll_interval: float = 0.05):
        self.lock_path = Path(f"{target}.lock")
        self.timeout = timeout
        self.poll_interval = poll_interval
        self.file_descriptor = None

    def __enter__(self):
        deadline = time.monotonic() + self.timeout
        self.lock_path.parent.mkdir(parents=True, exist_ok=True)
        while True:
            try:
                self.file_descriptor = os.open(
                    self.lock_path,
                    os.O_CREAT | os.O_EXCL | os.O_WRONLY,
                )
                os.write(self.file_descriptor, str(os.getpid()).encode("ascii"))
                return self
            except FileExistsError:
                if self.removeDeadProcessLock():
                    continue
                if time.monotonic() >= deadline:
                    raise TimeoutError(
                        f"timed out waiting for lock: {self.lock_path}")
                time.sleep(self.poll_interval)

    def removeDeadProcessLock(self) -> bool:
        try:
            owner_pid = int(self.lock_path.read_text(encoding="ascii"))
        except (FileNotFoundError, ValueError):
            return False
        if isProcessRunning(owner_pid):
            return False
        try:
            self.lock_path.unlink()
            return True
        except FileNotFoundError:
            return True

    def __exit__(self, exc_type, exc_value, traceback):
        if self.file_descriptor is not None:
            os.close(self.file_descriptor)
            self.file_descriptor = None
        try:
            self.lock_path.unlink()
        except FileNotFoundError:
            pass


def atomicWriteBytes(path: PathLike, content: bytes) -> None:
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    file_descriptor, temp_name = tempfile.mkstemp(
        prefix=f".{target.name}.", suffix=".tmp", dir=target.parent)
    try:
        with os.fdopen(file_descriptor, "wb") as temp_file:
            temp_file.write(content)
            temp_file.flush()
            os.fsync(temp_file.fileno())
        os.replace(temp_name, target)
    finally:
        try:
            os.unlink(temp_name)
        except FileNotFoundError:
            pass


def mergeJsonMap(path: PathLike, updates: Dict[str, List[str]]) -> None:
    target = Path(path)
    with FileLock(target):
        existing = {}
        if target.exists():
            with open(target, encoding="utf-8") as source:
                existing = json.load(source)
        existing.update(updates)
        content = json.dumps(
            existing, indent=4, ensure_ascii=False).encode("utf-8")
        atomicWriteBytes(target, content)
