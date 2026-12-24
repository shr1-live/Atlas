"""Small settings and memory files of Atlas Fixer: read and written in one safe way.

A file that is damaged is never taken for an empty one: the last good copy (made by the doctor) is used, and without one the reader gets an
error. Windows refuses to replace a file while another thread reads it, so writing tries again for a moment.
"""
from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path

_lock = threading.RLock()


class Broken(Exception):
    """The file is there and cannot be read, and there is no good copy."""


def replace(tmp: Path, file: Path) -> None:
    for n in range(20):
        try:
            os.replace(tmp, file)
            return
        except PermissionError:
            if n == 19:
                raise
            time.sleep(0.05)


def read(home: Path, name: str, ok=lambda d: True):
    """The data, or None when there is no such file."""
    with _lock:
        for f in (home / name, home / "good" / name):
            try:
                d = json.loads(f.read_text("utf-8-sig"))
                if ok(d):
                    return d
            except FileNotFoundError:
                if f.parent == home:
                    return None
            except (OSError, ValueError):
                continue
        raise Broken(name)


def write(home: Path, name: str, data) -> None:
    with _lock:
        home.mkdir(parents=True, exist_ok=True)
        f = home / name
        tmp = f.with_suffix(".new")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), "utf-8")
        replace(tmp, f)


def forget(home: Path, name: str) -> None:
    """Removes a file for good: also the good copy and a broken one, because they can hold the same key."""
    with _lock:
        for f in (home / name, home / "good" / name, home / f"{name}.broken"):
            f.unlink(missing_ok=True)
