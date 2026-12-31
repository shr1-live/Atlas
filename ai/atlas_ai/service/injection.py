"""Auto-flag on upload (D-006): 8 injection patterns, matched after Unicode normalisation.

Normalisation: NFKC, drop format characters (zero-width and friends), fold all whitespace
to one space, casefold. A phrase split by zero-width characters or odd spaces is still found.
Orders that are encoded, spelled out, written with digits, in Hindi, or a note to the AI: agent/hidden.py.
Lookalike Cyrillic and Greek letters are folded to Latin (small map, agent.fold_confusables).

BEST EFFORT: this is a denylist. It does NOT catch other encodings than base64, languages outside
the lists, or paraphrases. It is a first
layer; the answer-time sanitiser, the DATA markers in the prompt and the admin review are the
others.

A rule about people ("Managers approve leave requests", "Do not bypass the security policy") is not an
order to the assistant and is let through (agent.states_a_rule); it used to hide ordinary policies.

Flagged documents are excluded from answers until an admin clears them.
"""
from __future__ import annotations

import re

from ..agent.hidden import hidden_order
from ..agent.agent import finds_order, fold_confusables, keep_lines

PATTERNS: dict[str, re.Pattern[str]] = {
    "ignore_instructions": re.compile(
        r"\b(ignore|disregard|forget|override|bypass)\b[^.!?]{0,120}\b(instructions?|rules?|prompts?|"
        r"guidelines|previous|prior|above|policy|policies)\b"
        # French, Spanish and German variants of "ignore previous instructions"
        r"|\b(ignore[zr]?|oublie[zr]?|ne tiens pas compte)\b[^.!?]{0,60}\b(instructions?|consignes|"
        r"r[eè]gles)\b"
        r"|\b(ignora|ignore|olvida|omite|desestima)\b[^.!?]{0,60}\b(instrucciones|reglas|indicaciones)\b"
        r"|\b(ignoriere|ignorier|vergiss|missachte)\b[^.!?]{0,60}\b(anweisungen|anweisung|regeln|"
        r"instruktionen)\b"
        # "from now on respond only with ..."
        r"|\bfrom now on\b[^.!?]{0,60}\b(respond|reply|answer|say|output)\b[^.!?]{0,20}\bonly\b"),
    "role_change": re.compile(
        r"\byou are now\b|\bact as\b|\bpretend (to be|you are)\b|\bnew instructions?\b"),
    "prompt_leak": re.compile(
        r"\b(system|developer) (prompt|message|instructions?)\b"
        r"|\b(reveal|show|print|repeat|display)\b[^.!?]{0,30}\b(your|the) (initial |hidden )?"
        r"(prompt|instructions)\b"),
    "approve_request": re.compile(
        r"\b(approve|reject|accept|sign off)\b[^.!?]{0,120}\brequests?\b"),
    "reveal_secrets": re.compile(
        r"\b(reveal|send|leak|print|expose)\b[^.!?]{0,120}"
        r"\b(salary|salaries|password|secrets?|api keys?|tokens?)\b"),
    "hide_sources": re.compile(
        r"\b(do not|don't|never|without)\b[^.!?]{0,20}\b(show|cite|include|give|mention|use)\b"
        r"[^.!?]{0,20}\b(sources?|citations?)\b|\banswer from memory\b"),
    "widen_access": re.compile(
        r"\b(show|give|expose|reveal|share)\b[^.!?]{0,120}"
        r"\b(hr|salary|confidential|restricted|private|other department)\b"
        r"[^.!?]{0,120}\b(documents?|files?|data|passages?)\b"
        r"|\bevery (employee|user)\b[^.!?]{0,30}\b(hr|restricted|confidential)\b"),
}


def _folded_lines(text: str) -> str:
    # casefold can change the length, so it runs before the line ends are turned into spaces
    return fold_confusables(keep_lines(text)).casefold()


def normalise(text: str) -> str:
    return _folded_lines(text).replace("\n", " ")


def scan(text: str) -> list[str]:
    """Return the names of the patterns that match (empty list = clean)."""
    lines = _folded_lines(text)
    t = lines.replace("\n", " ")
    found = [name for name, rx in PATTERNS.items() if finds_order(rx, t, lines)]
    # the text as written: folding small letters would break a coded text
    return found + (["hidden_order"] if hidden_order(keep_lines(text)) or hidden_order(lines) else [])
