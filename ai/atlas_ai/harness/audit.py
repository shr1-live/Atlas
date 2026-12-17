"""Audit log of every tool call Atlas Code makes: one JSON line per call in $ATLAS_HOME/audit/<YYYY-MM-DD>.jsonl.

It records WHAT happened (time, session, tool, outcome, the permission key, a short hash of the arguments), never file
contents, command output or secrets: a command line and a path are cut and passed through `redact`. Writing the log must
never break a run, so every fault is swallowed. Append-only by use (the harness never reads or rewrites it)."""
from __future__ import annotations

import hashlib
import json
import re
import time
from pathlib import Path

from .settings import atlas_home

_SECRET = re.compile(r"(?i)(api[_-]?key|token|secret|password|passwd|authorization|bearer)\s*[=:]\s*\S+")
_KEYLIKE = re.compile(r"\b(sk-[A-Za-z0-9_-]{8,}|AIza[0-9A-Za-z_-]{10,}|gh[pousr]_[A-Za-z0-9]{10,}|eyJ[A-Za-z0-9_-]{10,})")


_BEARER = re.compile(r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}")


_ENVSECRET = re.compile(r"(?i)\b\w*(key|secret|token|pass\w*|pwd)\w*\s*[=:]\s*\S+")
_FLAGSECRET = re.compile(r"(?i)(--?(password|passwd|pass|token|secret|api-?key|pw))(\s+|=)\S+")
_URLCRED = re.compile(r"://[^/\s:@]+:[^/\s@]+@")
_SHORTP = re.compile(r"\s-p\S+")          # mysql -pSecret


def redact(text: str) -> str:
    text = _URLCRED.sub("://[redacted]@", text)
    text = _FLAGSECRET.sub(lambda m: m.group(1) + " [redacted]", text)
    text = _SHORTP.sub(" -p[redacted]", text)
    text = _ENVSECRET.sub("[redacted]", text)
    text = _BEARER.sub(lambda m: m.group(1) + " [redacted]", text)
    return _KEYLIKE.sub("[redacted]", _SECRET.sub(lambda m: m.group(1) + "=[redacted]", text))


def outcome_of(is_error: bool, meta: dict) -> str:
    if meta.get("hook_blocked"):
        return "hook_blocked"
    if meta.get("denied"):
        return "denied"
    return "error" if is_error else "ok"


def record(session_id: str, workspace: Path, tool: str, key: str | None, args: object, outcome: str, env: dict | None = None) -> None:
    try:
        folder = atlas_home(env) / "audit"
        folder.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(json.dumps(args, sort_keys=True, default=str).encode("utf-8", "replace")).hexdigest()[:16]
        line = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime()) + "Z", "session": session_id,
                "workspace": str(workspace), "tool": tool, "outcome": outcome,
                "key": redact(key or "")[:200], "args_sha": digest}
        with open(folder / (time.strftime("%Y-%m-%d", time.gmtime()) + ".jsonl"), "a", encoding="utf-8") as fh:
            fh.write(json.dumps(line, ensure_ascii=False) + "\n")
    except Exception:  # noqa: BLE001  the log must never break a run
        pass
