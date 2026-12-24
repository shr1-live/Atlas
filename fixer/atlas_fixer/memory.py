"""What Atlas remembers about you and your projects, over all sessions. One file on this computer: memory.json.

You see every line in Atlas, and can add, change and delete it. It comes from three places: what you wrote yourself, your own review
comments when they sound like a rule ("always", "never", "we use"), and what happened (a pull request you merged or closed, the command
that runs the tests). The lines go to the AI with each task of that project. A line that looks like a password or a key is refused.
"""
from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path

from .security import redact

FILE = "memory.json"
MAX, MAX_TEXT, MAX_WORDS = 300, 300, 3500
ALL = "all"
KINDS = ("rule", "fact", "decision")
_RULE = re.compile(r"\b(?:always|never|prefer|please use|we use|we do not|we don'?t|do not use|don'?t use|instead of|in this project|from now on|our style)\b", re.IGNORECASE)


class MemoryError_(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class Memory:
    def __init__(self, home: Path) -> None:
        self.file = home / FILE
        self._lock = threading.RLock()

    def all(self) -> list[dict]:
        try:
            rows = json.loads(self.file.read_text("utf-8-sig"))
        except FileNotFoundError:
            return []
        except (OSError, ValueError):
            raise MemoryError_(500, "memory_broken", "memory.json could not be read.") from None
        return [r for r in rows if isinstance(r, dict) and all(isinstance(r.get(k), str) for k in ("id", "scope", "kind", "text", "from"))] if isinstance(rows, list) else []

    def _write(self, rows: list[dict]) -> None:
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".new")
        tmp.write_text(json.dumps(rows, ensure_ascii=False, indent=1), "utf-8")
        os.replace(tmp, self.file)

    @staticmethod
    def _clean(text) -> str:
        text = " ".join(str(text).split()) if isinstance(text, str) else ""
        if not 3 <= len(text) <= MAX_TEXT:
            raise MemoryError_(400, "bad_text", f"Write one sentence, up to {MAX_TEXT} letters.")
        if redact(text) != text:
            raise MemoryError_(400, "secret", "That looks like a password or a key. I do not keep that.")
        return text

    def add(self, text, scope=ALL, kind: str = "rule", by: str = "you") -> dict:
        text = self._clean(text)
        if not isinstance(scope, str) or not (scope == ALL or re.fullmatch(r"\w[\w.-]*/\w[\w.-]*", scope)):
            raise MemoryError_(400, "bad_scope", "Choose all projects, or one project.")
        with self._lock:
            rows = self.all()
            old = next((r for r in rows if r["scope"].lower() == scope.lower() and r["text"].casefold() == text.casefold()), None)
            if old:
                return old
            if len(rows) >= MAX:
                drop = next((r for r in rows if r["from"] != "you"), None)            # what you wrote yourself is never dropped
                if drop is None:
                    raise MemoryError_(409, "full", f"The memory is full ({MAX} lines). Delete some first.")
                rows.remove(drop)
            row = {"id": uuid.uuid4().hex[:12], "scope": scope, "kind": kind if kind in KINDS else "rule", "text": text, "from": by, "at": time.time()}
            self._write([*rows, row])
            return row

    def change(self, id, text) -> None:
        text = self._clean(text)
        with self._lock:
            rows = self.all()
            row = next((r for r in rows if r["id"] == id), None)
            if row is None:
                raise MemoryError_(404, "not_there", "That line is not there any more.")
            row.update({"text": text, "from": "you", "at": time.time()})
            self._write(rows)

    def remove(self, id) -> None:
        with self._lock:
            rows = self.all()
            left = [r for r in rows if r["id"] != id]
            if len(left) == len(rows):
                raise MemoryError_(404, "not_there", "That line is not there any more.")
            self._write(left)

    # ---- learning. None of this may ever stop the work it learns from.
    def learn(self, text: str, scope: str, kind: str, by: str, replace: str = "") -> None:
        """`replace`: lines of this project that begin like this are outdated now."""
        try:
            with self._lock:
                if replace:
                    rows = self.all()
                    left = [r for r in rows if not (r["scope"] == scope and r["from"] == by and r["text"].startswith(replace) and r["text"] != text)]
                    if len(left) != len(rows):
                        self._write(left)
                self.add(" ".join(text.split())[:MAX_TEXT], scope, kind, by)
        except (MemoryError_, OSError):
            pass

    def learn_review(self, words: str, scope: str) -> None:
        for s in re.split(r"(?<=[.!?])\s+|\n+", words):
            s = re.sub(r"^[\w./-]+, line \w+:\s*", "", s.strip())
            if _RULE.search(s) and len(s) <= MAX_TEXT:
                self.learn(s, scope, "rule", "your review")

    def words(self, scope: str | None) -> str:
        """The lines for one project, for the AI. Your own rules first, then the newest."""
        try:
            rows = [r for r in self.all() if r["scope"] == ALL or (scope and r["scope"].lower() == scope.lower())]
        except MemoryError_:
            return ""
        rows.sort(key=lambda r: ({"rule": 0, "fact": 1, "decision": 2}.get(r["kind"], 3), r["from"] != "you", -float(r.get("at") or 0)))
        out, size = [], 0
        for r in rows:
            when = f"{datetime.fromtimestamp(float(r.get('at') or 0)):%Y-%m-%d}: " if r["kind"] == "decision" else ""
            line = f"- {when}{r['text']}"
            if size + len(line) > MAX_WORDS:
                break
            out.append(line)
            size += len(line)
        return "What the owner wants, and what is known from earlier work (the task goes first when they do not agree):\n" + "\n".join(out) + "\n\n" if out else ""
