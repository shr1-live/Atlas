"""Safety helpers: secret scanning and command guards (best effort, not a sandbox).

The real defences are the permission checks, the protected paths and running the harness only on
your own machine against a folder you chose. These patterns catch common mistakes.
"""
from __future__ import annotations

import re

# Patterns for content that looks like a live secret. Matching content is never written to disk.
SECRET_PATTERNS: tuple[tuple[str, re.Pattern], ...] = (
    ("private key", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}\b")),
    ("Anthropic key", re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{20,}\b")),
    ("OpenAI-style key", re.compile(r"\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b")),
    ("Slack token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b")),
    ("Postgres URL with password", re.compile(r"postgres(?:ql)?://[^:\s/]+:[^@\s]{6,}@")),
)


def find_secret(text: str) -> str | None:
    """Return the kind of secret found in text, or None."""
    for kind, pat in SECRET_PATTERNS:
        if pat.search(text or ""):
            return kind
    return None


def redact(text: str) -> str:
    out = text or ""
    for kind, pat in SECRET_PATTERNS:
        out = pat.sub(f"[redacted {kind}]", out)
    return out


# Commands that destroy far more than a coding task needs.
_DESTRUCTIVE = (
    re.compile(r"\brm\s+-[a-zA-Z]*r[a-zA-Z]*f?\s+(?:/|~|\$HOME)(?:\s|$|/\*)"),
    re.compile(r":\(\)\s*\{\s*:\|:&\s*\};:"),        # fork bomb
    re.compile(r"\bmkfs(?:\.\w+)?\b"),
    re.compile(r"\bdd\s+[^|]*of=/dev/(?:sd|nvme|disk)"),
    re.compile(r"\b(?:shutdown|reboot|halt|poweroff)\b"),
    re.compile(r"\b(?:curl|wget)\b[^|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b"),  # pipe a download into a shell
    re.compile(r"\bformat\s+[a-z]:", re.I),
    re.compile(r"\bRemove-Item\b.*-Recurse.*\b[A-Z]:\\?\s*$", re.I),
)


def command_block_reason(cmd: str, blocked: list[dict] | None = None) -> str | None:
    """Why a shell command is refused outright, or None.

    `blocked` comes from the settings (permissions.blockedCommands): each item has a regex
    `pattern` and a `reason`. Projects use it for actions the agent must never take (for example a
    route that only a person may call). Nothing project-specific is built in here.
    """
    for item in blocked or []:
        try:
            if re.search(item["pattern"], cmd, re.I):
                return item.get("reason") or "a project rule blocks this command"
        except (re.error, KeyError, TypeError):
            continue
    for pat in _DESTRUCTIVE:
        if pat.search(cmd):
            return "this command could destroy data outside the task"
    return None
