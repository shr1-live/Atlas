"""Embedders for the Postgres store (D-051): local bge-small-en-v1.5 through fastembed (ONNX, CPU).

An embedder has `model_name`, `dimensions`, `embed_documents(texts)` and `embed_query(text)`.
The model name is stored on every chunk row, and a search only compares vectors of the same
model. Same model and query prefix as ai/vector_lab/app/engine.py (BgeEmbeddings).
"""
from __future__ import annotations

from typing import Protocol

MODEL = "BAAI/bge-small-en-v1.5"
DIMENSIONS = 384
QUERY_PREFIX = "Represent this sentence for searching relevant passages: "  # bge: queries get it, passages do not


class Embedder(Protocol):
    model_name: str
    dimensions: int

    def embed_documents(self, texts: list[str]) -> list[list[float]]: ...
    def embed_query(self, text: str) -> list[float]: ...


class BgeEmbedder:
    model_name = MODEL
    dimensions = DIMENSIONS

    def __init__(self, model: str = MODEL):
        from fastembed import TextEmbedding   # lazy: the in-memory default needs no model
        self._m = TextEmbedding(model_name=model)

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [v.tolist() for v in self._m.embed(texts, batch_size=32)] if texts else []

    def embed_query(self, text: str) -> list[float]:
        return next(iter(self._m.embed([QUERY_PREFIX + text]))).tolist()
