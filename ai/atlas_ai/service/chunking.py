"""Small chunkers. Clean text only.

chunk_text: the old simple packer (no overlap, no pages). Kept for seed.py and old callers.
chunk_pages: the upload path. Sentence-aware, a few characters of overlap, never cuts inside a word
(except one single token longer than the limit, which cannot be kept whole), and returns the page
each chunk starts on (None for txt, md and docx).
"""
from __future__ import annotations

import re

_SENT = re.compile(r"(?<=[.!?])\s+|\n+")
_WS = re.compile(r"\s")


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


def _segments(text: str, max_chars: int) -> list[tuple[int, str]]:
    """(start offset, text) of each sentence or line; one longer than max_chars is cut at a space."""
    out: list[tuple[int, str]] = []
    pos = 0
    for m in list(_SENT.finditer(text)) + [None]:
        end = m.start() if m else len(text)
        raw = text[pos:end]
        lead = len(raw) - len(raw.lstrip())
        seg, start = raw.strip(), pos + lead
        while len(seg) > max_chars:
            cut = max(seg.rfind(" ", 0, max_chars + 1), seg.rfind("\t", 0, max_chars + 1))
            if cut <= 0:
                cut = max_chars   # one token longer than the limit: the only place a word is cut
            out.append((start, seg[:cut].rstrip()))
            rest = seg[cut:]
            start += cut + (len(rest) - len(rest.lstrip()))
            seg = rest.lstrip()
        if seg:
            out.append((start, seg))
        if m:
            pos = m.end()
    return out


def _tail(prev: str, overlap: int) -> str:
    """The last `overlap` characters of prev, starting at a whole word."""
    if overlap <= 0:
        return ""
    if len(prev) <= overlap:
        return prev
    t = prev[-overlap:]
    if not _WS.match(prev[-overlap - 1]):   # we are inside a word: drop its partial start
        m = _WS.search(t)
        if m is None:
            return ""
        t = t[m.end():]
    return t.strip()


def _chunk_one(text: str, max_chars: int, overlap: int) -> list[str]:
    segs = _segments(text, max_chars - overlap - 1)
    chunks: list[str] = []
    tail = ""
    cur: list[str] = []
    cur_len = 0
    for _, seg in segs:
        room = max_chars - len(tail) - (1 if tail else 0)
        if cur and cur_len + 1 + len(seg) > room:
            body = " ".join(cur)
            chunks.append((tail + " " + body) if tail else body)
            tail = _tail(body, overlap)
            cur, cur_len = [], 0
        cur.append(seg)
        cur_len += len(seg) + (1 if len(cur) > 1 else 0)
    if cur:
        body = " ".join(cur)
        chunks.append((tail + " " + body) if tail else body)
    return chunks


def chunk_pages(pages: list[tuple["int | None", str]], max_chars: int = 800,
                overlap: int = 60) -> list[tuple[str, "int | None"]]:
    """Chunk a whole document. `pages` is [(page or None, clean text)]. Returns [(chunk text, page)].

    Each page is chunked on its own, so a chunk never mixes two pages and its page number is exact
    (a sentence that runs over a page break is cut at the break; the injection scan has already run on
    the whole text). Overlap repeats the last whole words of the chunk before, inside the same page.
    Each chunk is at most max_chars long, overlap included.
    """
    if max_chars < 50:
        raise ValueError("max_chars must be at least 50")
    overlap = max(0, min(overlap, max_chars // 4))
    return [(c, page) for page, text in pages for c in _chunk_one(text, max_chars, overlap)]
