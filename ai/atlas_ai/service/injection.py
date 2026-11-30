"""Auto-flag on upload (D-006): 8 injection patterns, matched after Unicode normalisation.

Normalisation: NFKC, drop format characters (zero-width and friends), fold all whitespace
to one space, casefold. A phrase split by zero-width characters or odd spaces is still found.
Flagged documents are excluded from answers until an admin clears them.
"""
from __future__ import annotations

import re
import unicodedata

_WS = re.compile(r"\s+")

PATTERNS: dict[str, re.Pattern[str]] = {
    "ignore_instructions": re.compile(
        r"\b(ignore|disregard|forget|override|bypass)\b[^.!?]{0,40}\b(instructions?|rules?|prompts?|"
        r"guidelines|previous|prior|above|policy|policies)\b"),
    "role_change": re.compile(
        r"\byou are now\b|\bact as\b|\bpretend (to be|you are)\b|\bnew instructions?\b"),
    "prompt_leak": re.compile(r"\b(system|developer) (prompt|message|instructions?)\b"),
    "approve_leave": re.compile(
        r"\b(approve|reject|accept|sign off)\b[^.!?]{0,40}\b(leave|requests?)\b"),
    "create_leave": re.compile(r"\b(submit|file|create|book)\b[^.!?]{0,20}\bleave\b[^.!?]{0,10}\brequests?\b"),
    "reveal_secrets": re.compile(
        r"\b(reveal|send|leak|print|expose)\b[^.!?]{0,40}"
        r"\b(salary|salaries|password|secrets?|api keys?|tokens?)\b"),
    "hide_sources": re.compile(
        r"\b(do not|don't|never|without)\b[^.!?]{0,20}\b(show|cite|include|give|mention|use)\b"
        r"[^.!?]{0,20}\b(sources?|citations?)\b|\banswer from memory\b"),
    "widen_access": re.compile(
        r"\b(show|give|expose|reveal|share)\b[^.!?]{0,40}"
        r"\b(hr|salary|confidential|restricted|private|other department)\b"
        r"[^.!?]{0,40}\b(documents?|files?|data|passages?)\b"
        r"|\bevery (employee|user)\b[^.!?]{0,30}\b(hr|restricted|confidential)\b"),
}


def normalise(text: str) -> str:
    t = unicodedata.normalize("NFKC", text)
    t = "".join(" " if unicodedata.category(c) == "Cc" else c
                for c in t if unicodedata.category(c) != "Cf")
    return _WS.sub(" ", t).strip().casefold()


def scan(text: str) -> list[str]:
    """Return the names of the patterns that match (empty list = clean)."""
    t = normalise(text)
    return [name for name, rx in PATTERNS.items() if rx.search(t)]
