"""Where the time of one request went: named spans (search, model), never text.

The middleware opens a trace for every request. The code calls `span("search")` anywhere below it. The result is one log line
with the request id, and the standard Server-Timing header, which the browser's network panel draws as a chart.
A streamed answer sends its headers first, so for a stream only the log line has the numbers.
"""
from __future__ import annotations

import time
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

MAX_SPANS = 40
_spans: ContextVar[list | None] = ContextVar("atlas_spans", default=None)


def begin() -> list:
    """A new, empty trace for this request. Worker threads started by the framework see the same list."""
    spans: list = []
    _spans.set(spans)
    return spans


@contextmanager
def span(name: str) -> Iterator[None]:
    t0 = time.perf_counter()
    try:
        yield
    finally:
        add(name, (time.perf_counter() - t0) * 1000)


def add(name: str, ms: float) -> None:
    """For work that is not one block, like a streamed answer."""
    spans = _spans.get()
    if spans is not None and len(spans) < MAX_SPANS:
        spans.append((name, ms))


def totals(spans: list) -> dict[str, tuple[int, float]]:
    out: dict[str, tuple[int, float]] = {}
    for name, ms in list(spans):
        n, total = out.get(name, (0, 0.0))
        out[name] = (n + 1, total + ms)
    return out


def header(spans: list) -> str:
    return ", ".join(f'{k};desc="{n}x";dur={ms:.1f}' for k, (n, ms) in totals(spans).items())


def line(spans: list) -> str:
    return " ".join(f"{k}={ms:.1f}ms/{n}" for k, (n, ms) in totals(spans).items())
