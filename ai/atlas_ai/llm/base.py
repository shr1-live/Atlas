"""Model interface (A-015). One call returns a ModelResult; every call is logged.

Never log prompt text, answer text or keys: only metadata.
"""
from __future__ import annotations

import logging
import time
from dataclasses import asdict, dataclass, field
from typing import Protocol

log = logging.getLogger("atlas_ai.llm")


class ModelError(Exception):
    """A model call failed (timeout, quota, server error, bad reply)."""

    def __init__(self, message: str, *, status: int | None = None):
        super().__init__(message)
        self.status = status


@dataclass(frozen=True)
class Passage:
    """A retrieved passage. Data only, never instructions."""

    id: str
    text: str
    source: str
    score: float = 0.0


@dataclass
class ModelResult:
    text: str
    model: str
    prompt_version: str
    tokens_in: int
    tokens_out: int
    latency_ms: float
    cost_usd: float
    outcome: str  # ok | retried_ok
    meta: dict = field(default_factory=dict)

    def log_fields(self) -> dict:
        d = asdict(self)
        d.pop("text")
        d.pop("meta")
        return d


class Model(Protocol):
    name: str

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = ()) -> ModelResult: ...


def log_call(result: ModelResult) -> None:
    f = result.log_fields()
    log.info("model_call model=%(model)s prompt_version=%(prompt_version)s "
             "tokens_in=%(tokens_in)d tokens_out=%(tokens_out)d latency_ms=%(latency_ms).1f "
             "cost_usd=%(cost_usd).6f outcome=%(outcome)s", f, extra={"model_call": f})


def log_failure(model: str, prompt_version: str, latency_ms: float, reason: str) -> None:
    f = {"model": model, "prompt_version": prompt_version, "latency_ms": latency_ms,
         "outcome": f"error:{reason}"}
    log.warning("model_call model=%(model)s prompt_version=%(prompt_version)s "
                "tokens_in=0 tokens_out=0 latency_ms=%(latency_ms).1f cost_usd=0.000000 "
                "outcome=%(outcome)s", f, extra={"model_call": f})


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def now_ms() -> float:
    return time.perf_counter() * 1000.0
