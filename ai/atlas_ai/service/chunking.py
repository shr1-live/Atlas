"""Small chunker: pack sentences into chunks of at most max_chars. Clean text only."""
from __future__ import annotations

import re

_SENT = re.compile(r"(?<=[.!?])\s+|\n+")


def chunk_text(text: str, max_chars: int = 400) -> list[str]:
    parts = [p.strip() for p in _SENT.split(text) if p.strip()]
    chunks: list[str] = []
    cur = ""
    for p in parts:
        while len(p) > max_chars:  # one very long sentence: cut it
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.append(p[:max_chars])
            p = p[max_chars:]
        if cur and len(cur) + 1 + len(p) > max_chars:
            chunks.append(cur)
            cur = p
        else:
            cur = f"{cur} {p}".strip()
    if cur:
        chunks.append(cur)
    return chunks
