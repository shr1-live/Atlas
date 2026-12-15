"""FakeModel (scripted, deterministic) and ExtractiveModel (fallback)."""
from __future__ import annotations

import re
from typing import Iterator

from .base import (ModelError, ModelResult, Passage, estimate_tokens, log_call, log_failure,
                   now_ms)


class FakeModel:
    """Returns scripted replies in order. A reply that is an Exception is raised.

    When the script runs out: repeat the last reply if repeat_last, else ModelError.
    """

    name = "fake"

    def __init__(self, script: list, *, repeat_last: bool = False):
        self._script = list(script)
        self._i = 0
        self._repeat_last = repeat_last
        self.calls = 0

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        t0 = now_ms()
        self.calls += 1
        if self._i >= len(self._script):
            if not (self._repeat_last and self._script):
                log_failure(self.name, prompt_version, now_ms() - t0, "script_empty")
                raise ModelError("fake script exhausted")
            item = self._script[-1]
        else:
            item = self._script[self._i]
            self._i += 1
        if isinstance(item, Exception):
            log_failure(self.name, prompt_version, now_ms() - t0, type(item).__name__)
            raise item
        res = ModelResult(item, self.name, prompt_version, estimate_tokens(prompt),
                          estimate_tokens(item), now_ms() - t0, 0.0, "ok")
        log_call(res)
        return res

    def stream(self, prompt: str, *, prompt_version: str,
               passages: tuple[Passage, ...] = (),
               deadline: float | None = None) -> Iterator[str | ModelResult]:
        """The scripted reply in word pieces (like a real token stream), then the ModelResult.
        Goes through generate(), so a subclass that wraps generate() sees streamed calls too."""
        res = self.generate(prompt, prompt_version=prompt_version, passages=passages, deadline=deadline)
        for piece in re.findall(r"\s*\S+", res.text):
            yield piece
        yield res


class ExtractiveModel:
    """Answer = the best retrieved passage with its source. No model, no cost."""

    name = "extractive"

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        t0 = now_ms()
        usable = [p for p in passages if p.text.strip()]
        if not usable:
            log_failure(self.name, prompt_version, now_ms() - t0, "no_passages")
            raise ModelError("no passages to extract from")
        best = max(usable, key=lambda p: p.score)
        text = f"{best.text} [source: {best.source}]"
        res = ModelResult(text, self.name, prompt_version, 0, 0, now_ms() - t0, 0.0, "ok",
                          meta={"passage_id": best.id})
        log_call(res)
        return res
