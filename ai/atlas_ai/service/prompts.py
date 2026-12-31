"""The prompts that run in production, one file per version: "ask-v1" is atlas_ai/prompts/ask_v1.md.

A file is never edited in place: a change is a new file and a new version in the code that uses it, so a log line always says which words a
model saw, and going back is one word. tests/test_prompts.py holds the fingerprint of every file and fails when one was changed.
"""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

DIR = Path(__file__).resolve().parents[1] / "prompts"
_FIELD = re.compile(r"\{([a-z_]+)\}")


@lru_cache(maxsize=None)
def text(version: str) -> str:
    raw = (DIR / f"{version.replace('-', '_')}.md").read_text(encoding="utf-8")
    return raw.removesuffix("\n")


def fill(version: str, **values: str) -> str:
    """One pass: a question that holds "{data}" stays a question. A field without a value is a KeyError, never an empty hole."""
    return _FIELD.sub(lambda m: values[m[1]], text(version))


def numbered(passages: list[tuple[int, str]]) -> str:
    return "\n".join(f"[{n}] {t}" for n, t in passages)
