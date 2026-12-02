#!/usr/bin/env python3
"""Claude Code PreToolUse hook: block writes that contain a secret.

Ticket A-101, decisions D-075 and D-098 in docs/plan/00-master-plan.md.

Input: the hook JSON on stdin (tool_name, tool_input, cwd, ...).
Output: exit 0 = no objection. Exit 2 = block; the reason on stderr is shown to Claude.
Fails CLOSED (exit 2) on bad input for the tools it guards. Other tools: exit 0.
Python 3.12, standard library only.
"""
from __future__ import annotations

import json
import os
import re
import sys

GUARDED_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}

# Config-style files where an unquoted "password = value" line is a literal value.
CONFIG_EXTS = {
    "", ".env", ".ini", ".cfg", ".conf", ".config", ".properties", ".yml", ".yaml",
    ".toml", ".example", ".sample", ".template",
}

# (name, regex). A match blocks unless the matched text is a known fixture.
KEY_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("a private key", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----")),
    ("an AWS access key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("a Google API key (AIza...)", re.compile(r"AIza[0-9A-Za-z_\-]{35}")),
    ("an OpenCode key (oc_sk_...)", re.compile(r"oc_sk_[A-Za-z0-9_\-]{16,}")),
    ("an 'sk-' style API key", re.compile(r"(?<![A-Za-z0-9_\-])sk-[A-Za-z0-9_\-]{20,}")),
    ("a Stripe live key", re.compile(r"\b(?:sk|rk)_live_[0-9A-Za-z]{16,}")),
    ("a GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}")),
    ("a GitHub fine-grained token", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{22,}")),
    ("a Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9\-]{10,}")),
    ("a Supabase secret key", re.compile(r"\bsb_secret_[A-Za-z0-9_\-]{16,}")),
    ("a Render deploy hook URL", re.compile(r"api\.render\.com/deploy/srv-[A-Za-z0-9]+\?key=[A-Za-z0-9_\-]+")),
]

# Password-like values. Group "val" is checked against the placeholder list.
PW_QUOTED = re.compile(
    r"(?i)(?:password|passwd|pwd)\w*[\"']?\s*[:=]\s*(?P<q>[\"'])(?P<val>[^\"'\r\n]+)(?P=q)"
)
PW_ADONET = re.compile(r"(?i)(?:password|pwd)\s*=\s*(?P<val>[^;\"'\s]+)\s*;")
PW_CONFIG_LINE = re.compile(
    r"(?im)^\s*(?:export\s+)?[\"']?[\w.\-]*(?:password|passwd|pwd)[\w.\-]*[\"']?\s*[:=]\s*(?P<val>[^\s#\"'][^\s#]*)\s*$"
)
URL_CREDS = re.compile(
    r"(?i)\b[a-z][a-z0-9+.\-]*://(?P<user>[^\s:/@\"'<>]+):(?P<val>[^\s@/\"'<>]+)@[^\s/\"']+"
)

PLACEHOLDER_WORDS = {
    "changeme", "change-me", "change_me", "placeholder", "example", "password", "secret",
    "redacted", "dummy", "none", "null", "todo", "tbd", "your-password", "yourpassword",
    "your_password", "notset", "not-set", "unset", "empty", "fake", "test",
}


def is_placeholder(value: str) -> bool:
    v = value.strip().strip("\"'").strip()
    low = v.lower()
    if not v:
        return True
    if v[0] in "$%<{":  # ${VAR}, $VAR, %VAR%, <set-in-host>, {{ var }}
        return True
    if re.fullmatch(r"[x*._\-]+", low):
        return True
    if low in PLACEHOLDER_WORDS:
        return True
    if low.startswith(("your", "example", "replace", "set-in", "set_in", "set-me", "dummy", "fake")):
        return True
    return any(w in low for w in ("placeholder", "changeme", "change-me", "redacted", "example"))


def is_known_fixture(match: str) -> bool:
    # Vendors' documented example values (e.g. AWS "AKIAIOSFODNN7EXAMPLE").
    return "EXAMPLE" in match


def block(reason: str) -> None:
    sys.stderr.write(f"BLOCKED by block-secrets: {reason}\n")
    sys.exit(2)


def env_target_blocked(path: str) -> bool:
    base = os.path.basename(path.replace("\\", "/")).lower()
    if base == ".env.example":
        return False
    return base == ".env" or base.startswith(".env.")


def collect_text(tool: str, ti: dict) -> tuple[str, str]:
    """Return (target path, new text). Raises ValueError on a malformed input."""
    path = ti.get("file_path") or ti.get("notebook_path") or ""
    if not isinstance(path, str):
        raise ValueError("file_path is not a string")
    parts: list[str] = []
    if tool == "Write":
        content = ti.get("content")
        if not isinstance(content, str):
            raise ValueError("Write without string content")
        parts.append(content)
    elif tool == "Edit":
        new = ti.get("new_string")
        if not isinstance(new, str):
            raise ValueError("Edit without string new_string")
        parts.append(new)
    elif tool == "MultiEdit":
        edits = ti.get("edits")
        if not isinstance(edits, list):
            raise ValueError("MultiEdit without an edits list")
        for e in edits:
            if not isinstance(e, dict) or not isinstance(e.get("new_string"), str):
                raise ValueError("MultiEdit edit without string new_string")
            parts.append(e["new_string"])
    elif tool == "NotebookEdit":
        src = ti.get("new_source", "")
        if not isinstance(src, str):
            raise ValueError("NotebookEdit new_source is not a string")
        parts.append(src)
    return path, "\n".join(parts)


def check(path: str, text: str) -> str | None:
    """Return a block reason, or None when the write is fine."""
    if path and env_target_blocked(path):
        return (f"'{os.path.basename(path)}' is a secrets file. Only .env.example (names and "
                "placeholders) may be written. Real values go in host settings, entered by the owner.")
    for name, rx in KEY_RULES:
        for m in rx.finditer(text):
            if not is_known_fixture(m.group(0)):
                return (f"the new content looks like {name}. Never write secrets into files; "
                        "use an environment variable name or a placeholder like <set-in-host>.")
    for m in URL_CREDS.finditer(text):
        if not is_placeholder(m.group("val")):
            return ("the new content has a connection string with a password in it. Use "
                    "${DATABASE_URL} or user:<password>@host instead.")
    for rx in (PW_QUOTED, PW_ADONET):
        for m in rx.finditer(text):
            if not is_placeholder(m.group("val")):
                return ("the new content sets a password to a literal value. Read it from an "
                        "environment variable instead, or use a placeholder.")
    ext = os.path.splitext(os.path.basename(path.replace("\\", "/")))[1].lower()
    base = os.path.basename(path.replace("\\", "/")).lower()
    if ext in CONFIG_EXTS or base.startswith(".env"):
        for m in PW_CONFIG_LINE.finditer(text):
            if not is_placeholder(m.group("val")):
                return ("the new content sets a password to a literal value in a config file. "
                        "Use a placeholder such as <set-in-host>.")
    return None


def main() -> None:
    try:
        raw = sys.stdin.buffer.read().decode("utf-8")
        data = json.loads(raw)
    except Exception:
        block("hook error: could not read the hook input as JSON (failing closed).")
    if not isinstance(data, dict) or not isinstance(data.get("tool_name"), str):
        block("hook error: hook input has no tool_name (failing closed).")
    tool = data["tool_name"]
    if tool not in GUARDED_TOOLS:
        sys.exit(0)
    ti = data.get("tool_input")
    if not isinstance(ti, dict):
        block("hook error: tool_input is missing or not an object (failing closed).")
    try:
        path, text = collect_text(tool, ti)
        reason = check(path, text)
    except Exception as exc:  # malformed input or a bug: fail closed
        block(f"hook error: {type(exc).__name__}: {exc} (failing closed).")
    if reason:
        block(reason)
    sys.exit(0)


if __name__ == "__main__":
    main()
