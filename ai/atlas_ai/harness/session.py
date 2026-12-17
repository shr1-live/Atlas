"""Session transcripts as JSON lines under $ATLAS_HOME/projects/<project>/sessions/<id>.jsonl.

Every message is appended as it happens, so a crash loses nothing and `--continue` / `--resume`
can pick a conversation up again. Text is redacted for secrets before it is saved.
"""
from __future__ import annotations

import json
import re
import secrets
import time
from pathlib import Path

from .safety import redact
from .projects import project_home

_ID = re.compile(r"^[A-Za-z0-9_-]{6,64}$")


def project_dir(workspace: Path, env: dict | None = None) -> Path:
    return project_home(workspace, env)


def new_session_id() -> str:
    return time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)


def _redact_block(b: dict) -> dict:
    b = dict(b)
    if isinstance(b.get("text"), str):
        b["text"] = redact(b["text"])
    if isinstance(b.get("content"), str):
        b["content"] = redact(b["content"])
    return b


class SessionStore:
    def __init__(self, workspace: Path, env: dict | None = None):
        self.root = project_dir(workspace, env)
        self.dir = self.root / "sessions"
        self.checkpoints = self.root / "checkpoints"

    def path(self, session_id: str) -> Path:
        if not _ID.match(session_id):
            raise ValueError("bad session id")
        return self.dir / f"{session_id}.jsonl"

    def append(self, session_id: str, record: dict) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        rec = dict(record)
        if rec.get("type") == "message":
            msg = dict(rec["message"])
            content = msg.get("content")
            if isinstance(content, list):
                msg["content"] = [_redact_block(b) for b in content]
            rec["message"] = msg
        rec.setdefault("ts", round(time.time(), 3))
        with self.path(session_id).open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec, ensure_ascii=False, default=str) + "\n")

    def load(self, session_id: str) -> tuple[list[dict], dict]:
        """Messages (after the last compaction or clear) and the latest meta."""
        p = self.path(session_id)
        if not p.exists():
            raise FileNotFoundError(f"no session {session_id}")
        messages: list[dict] = []
        meta: dict = {}
        for line in p.read_text(encoding="utf-8").splitlines():
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            kind = rec.get("type")
            if kind == "message":
                messages.append(rec["message"])
            elif kind in ("clear",):
                messages = []
            elif kind in ("compact", "rewind"):
                messages = list(rec.get("messages") or [])
            elif kind == "meta":
                meta.update(rec.get("data") or {})
        return messages, meta

    def list(self, limit: int = 30) -> list[dict]:
        if not self.dir.exists():
            return []
        rows = []
        for p in sorted(self.dir.glob("*.jsonl"), key=lambda x: x.stat().st_mtime, reverse=True)[:limit]:
            title = ""
            count = 0
            try:
                for line in p.read_text(encoding="utf-8").splitlines():
                    rec = json.loads(line)
                    if rec.get("type") == "message":
                        count += 1
                        if not title and rec["message"].get("role") == "user":
                            for b in rec["message"].get("content") or []:
                                if b.get("type") == "text":
                                    title = b.get("text", "")[:80]
                                    break
            except (json.JSONDecodeError, OSError):
                continue
            rows.append({"id": p.stem, "title": title or "(empty)", "messages": count,
                         "updated": round(p.stat().st_mtime, 3)})
        return rows

    def latest(self) -> str | None:
        rows = self.list(1)
        return rows[0]["id"] if rows else None
