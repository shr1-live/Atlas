"""Small local replacements for the three LangChain pieces vector-lab used (ticket A-005: no langchain in Atlas).

* Document: text plus metadata.
* Embeddings: the interface (embed_documents, embed_query) the engine expects.
* RecursiveCharacterTextSplitter: same algorithm as langchain-text-splitters with keep_separator=start (its default):
  split on the first separator found ("\n\n", "\n", " ", ""), merge small pieces up to chunk_size with chunk_overlap, recurse into long pieces.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass
class Document:
    page_content: str
    metadata: dict = field(default_factory=dict)


class Embeddings:
    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        raise NotImplementedError

    def embed_query(self, text: str) -> list[float]:
        raise NotImplementedError


def _split_keep_start(text: str, sep: str) -> list[str]:
    if not sep:
        return list(text)
    parts = re.split(f"({re.escape(sep)})", text)
    out = [parts[i] + parts[i + 1] for i in range(1, len(parts), 2)]
    out = [parts[0], *out] if len(parts) % 2 == 1 else out
    return [s for s in out if s != ""]


class RecursiveCharacterTextSplitter:
    def __init__(self, chunk_size: int = 400, chunk_overlap: int = 50, separators: list[str] | None = None):
        if chunk_overlap > chunk_size:
            raise ValueError("overlap is larger than chunk size")
        self.chunk_size, self.chunk_overlap = chunk_size, chunk_overlap
        self.separators = separators or ["\n\n", "\n", " ", ""]

    def split_text(self, text: str) -> list[str]:
        return self._split(text, self.separators)

    def _split(self, text: str, separators: list[str]) -> list[str]:
        sep, rest = separators[-1], []
        for i, s in enumerate(separators):
            if s == "" or s in text:
                sep, rest = s, separators[i + 1:]
                break
        splits = _split_keep_start(text, sep)
        final: list[str] = []
        good: list[str] = []
        for s in splits:
            if len(s) < self.chunk_size:
                good.append(s)
                continue
            if good:
                final.extend(self._merge(good))
                good = []
            if not rest:
                final.append(s)
            else:
                final.extend(self._split(s, rest))
        if good:
            final.extend(self._merge(good))
        return final

    def _merge(self, splits: list[str]) -> list[str]:
        docs: list[str] = []
        cur: list[str] = []
        total = 0
        for s in splits:
            n = len(s)
            if total + n > self.chunk_size and cur:
                doc = "".join(cur).strip()
                if doc:
                    docs.append(doc)
                while total > self.chunk_overlap or (total + n > self.chunk_size and total > 0):
                    total -= len(cur[0])
                    cur = cur[1:]
            cur.append(s)
            total += n
        doc = "".join(cur).strip()
        if doc:
            docs.append(doc)
        return docs
