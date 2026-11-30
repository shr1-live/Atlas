"""Checkpoint stores for the leave workflow. A run is saved after every node and every Core call."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Protocol


class CheckpointStore(Protocol):
    def load(self, key: str) -> dict | None: ...

    def save(self, key: str, state: dict) -> None: ...


class MemoryStore:
    def __init__(self) -> None:
        self._d: dict[str, str] = {}

    def load(self, key: str) -> dict | None:
        raw = self._d.get(key)
        return json.loads(raw) if raw is not None else None

    def save(self, key: str, state: dict) -> None:
        self._d[key] = json.dumps(state)  # a copy, like a real store


class JsonFileStore:
    """One JSON file per key (the key is hashed to a safe name). Atomic replace."""

    def __init__(self, folder: str | Path) -> None:
        self._dir = Path(folder)
        self._dir.mkdir(parents=True, exist_ok=True)

    def _path(self, key: str) -> Path:
        return self._dir / (hashlib.sha256(key.encode()).hexdigest()[:32] + ".json")

    def load(self, key: str) -> dict | None:
        p = self._path(key)
        if not p.exists():
            return None
        return json.loads(p.read_text(encoding="utf-8"))

    def save(self, key: str, state: dict) -> None:
        p = self._path(key)
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(state), encoding="utf-8")
        os.replace(tmp, p)
