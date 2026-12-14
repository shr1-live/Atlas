"""Model interface (A-015). One call returns a ModelResult; every call is logged.

Never log prompt text, answer text or keys: only metadata.
"""
from __future__ import annotations

import logging
import time
from contextvars import ContextVar
from concurrent.futures import ThreadPoolExecutor, wait
from dataclasses import asdict, dataclass, field
from typing import Callable, Iterator, Protocol, TypeVar

log = logging.getLogger("atlas_ai.llm")

# The agent sets the step number around each model call so the model_call log line carries it
# (the line can then be joined with the agent_step line and the trace record of that step).
current_step: ContextVar[int | None] = ContextVar("atlas_current_step", default=None)


def _step_suffix(f: dict) -> str:
    step = current_step.get()
    if step is None:
        return ""
    f["step"] = step
    return " step=%(step)d"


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


class CallTimeout(Exception):
    """A call did not finish before its deadline."""


T = TypeVar("T")


def call_with_timeout(fn: Callable[[], T], timeout: float) -> T:
    """Run fn in a worker thread and give up after `timeout` seconds.

    The worker cannot be killed: a call that never returns keeps its thread until it ends
    (we do not wait for it). Exceptions raised by fn are re-raised here.
    """
    if timeout <= 0:
        raise CallTimeout("no time left")
    ex = ThreadPoolExecutor(max_workers=1)
    fut = ex.submit(fn)
    try:
        done, _ = wait([fut], timeout=timeout)
    finally:
        ex.shutdown(wait=False, cancel_futures=True)
    if not done:
        raise CallTimeout("deadline reached")
    return fut.result()


class Model(Protocol):
    name: str

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        """deadline is an absolute time.monotonic() value; never run past it."""
        ...

    def stream(self, prompt: str, *, prompt_version: str,
               passages: tuple[Passage, ...] = (),
               deadline: float | None = None) -> Iterator[str | ModelResult]:
        """Yield text pieces as the model writes them, then ONE ModelResult (the whole text and
        the token counts) as the last item. Raises ModelError like generate(). The consumer may
        stop early with close(); an implementation must then release its connection.

        Default (models that cannot stream): the whole generate() answer in one piece."""
        return default_stream(self, prompt, prompt_version=prompt_version, passages=passages,
                              deadline=deadline)


def default_stream(model, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
                   deadline: float | None = None) -> Iterator[str | ModelResult]:
    res = model.generate(prompt, prompt_version=prompt_version, passages=passages, deadline=deadline)
    if res.text:
        yield res.text
    yield res


def stream_of(model, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
              deadline: float | None = None) -> Iterator[str | ModelResult]:
    """model.stream(...) when the model has one, else the one-piece default. Lets any object with a
    generate() method (test doubles, older models) be used by the streaming path."""
    fn = getattr(model, "stream", None)
    if fn is None:
        return default_stream(model, prompt, prompt_version=prompt_version, passages=passages,
                              deadline=deadline)
    return fn(prompt, prompt_version=prompt_version, passages=passages, deadline=deadline)


def log_call(result: ModelResult) -> None:
    f = result.log_fields()
    suffix = _step_suffix(f)
    log.info("model_call model=%(model)s prompt_version=%(prompt_version)s "
             "tokens_in=%(tokens_in)d tokens_out=%(tokens_out)d latency_ms=%(latency_ms).1f "
             "cost_usd=%(cost_usd).6f outcome=%(outcome)s" + suffix, f, extra={"model_call": f})


def log_failure(model: str, prompt_version: str, latency_ms: float, reason: str) -> None:
    f = {"model": model, "prompt_version": prompt_version, "latency_ms": latency_ms,
         "outcome": f"error:{reason}"}
    suffix = _step_suffix(f)
    log.warning("model_call model=%(model)s prompt_version=%(prompt_version)s "
                "tokens_in=0 tokens_out=0 latency_ms=%(latency_ms).1f cost_usd=0.000000 "
                "outcome=%(outcome)s" + suffix, f, extra={"model_call": f})


def estimate_tokens(text: str) -> int:
    return max(1, len(text) // 4)


def now_ms() -> float:
    return time.perf_counter() * 1000.0
