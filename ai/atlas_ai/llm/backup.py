"""BackupModel: when the main AI cannot answer (key refused, no quota, down, too slow), the next one that is set up answers.

Off unless ATLAS_BACKUP=1: the same text then goes to a second company, and that is for the owner to decide.
Only for the service's own default. A provider that a person or an app chose is never replaced, and local models are never part of it:
they were chosen so that nothing leaves the machine. The result says which one wrote it (`meta["provider"]`).
An AI that declines a request has answered: nobody else is asked then.
When all fail, the FIRST error is raised: "the key was refused" is what an admin has to repair.
"""
from __future__ import annotations

import contextvars
import logging
import time
from concurrent.futures import ThreadPoolExecutor, wait
from typing import Callable, Iterator

from .base import Model, ModelError, ModelResult, Passage, stream_of

log = logging.getLogger("atlas_ai.llm")
MIN_LEFT_S = 2.0               # with less time than this another provider cannot finish
SHARE = 0.5                    # of the time that is left, for every provider that has another one behind it
_END = object()


def _first_piece(inner: Iterator, limit_s: float):
    """The first piece of a stream, or a ModelError after limit_s. The late call cannot be stopped: it closes itself when it ends."""
    ex = ThreadPoolExecutor(max_workers=1)
    fut = ex.submit(contextvars.copy_context().run, next, inner, _END)
    ex.shutdown(wait=False)
    if not wait([fut], timeout=limit_s).done:
        fut.add_done_callback(lambda _: inner.close())
        raise ModelError("no first word in time")
    return fut.result()


class BackupModel:
    def __init__(self, models: dict[str, Model], *, clock: Callable[[], float] = time.monotonic):
        if len(models) < 2:
            raise ValueError("a backup needs two models")
        self._models, self._clock = dict(models), clock
        self.provider_id, *rest = self._models
        self.backups = tuple(rest)

    @property
    def name(self) -> str:
        return self._models[self.provider_id].name

    def _until(self, pid: str, deadline: float | None) -> float | None:
        """A provider that hangs must not use up the time of the next one."""
        if deadline is None or pid == self.backups[-1]:
            return deadline
        now = self._clock()
        return now + (deadline - now) * SHARE

    def _may_go_on(self, pid: str, e: ModelError, deadline: float | None) -> bool:
        if pid == self.backups[-1] or getattr(e, "reason", "") == "refusal" or (deadline is not None and deadline - self._clock() < MIN_LEFT_S):
            return False
        log.warning("model backup used after=%s status=%s", pid, e.status)
        return True

    def _first(self, call: Callable[[Model, float | None], ModelResult], deadline: float | None) -> ModelResult:
        first: ModelError | None = None
        for pid, model in self._models.items():
            try:
                res = call(model, self._until(pid, deadline))
                res.meta["provider"] = pid
                return res
            except ModelError as e:
                first = first or e
                if not self._may_go_on(pid, e, deadline):
                    break
        raise first  # type: ignore[misc]

    def generate(self, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        return self._first(lambda m, until: m.generate(prompt, prompt_version=prompt_version, passages=passages, deadline=until), deadline)

    def generate_text(self, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
                      deadline: float | None = None) -> ModelResult:
        return self._first(lambda m, until: getattr(m, "generate_text", m.generate)(
            prompt, prompt_version=prompt_version, passages=passages, deadline=until), deadline)

    def generate_more(self, prompt: str, *, prompt_version: str, deadline: float | None = None,
                      image: tuple[str, bytes] | None = None) -> ModelResult:
        return self._first(lambda m, until: m.generate_more(prompt, prompt_version=prompt_version, deadline=until, image=image), deadline)  # type: ignore[attr-defined]

    def stream(self, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
               deadline: float | None = None) -> Iterator[str | ModelResult]:
        """The next provider is tried only while nothing was shown: two half answers must never be joined.
        Only the first piece has the shorter time: an answer that has begun may use all of it."""
        first: ModelError | None = None
        for pid, model in self._models.items():
            until = self._until(pid, deadline)
            inner, shown, late = stream_of(model, prompt, prompt_version=prompt_version, passages=passages, deadline=deadline), False, False
            try:
                if until is None or until == deadline:
                    item = next(inner, _END)
                else:
                    late = True                 # until the piece is here, the other thread owns the stream
                    item = _first_piece(inner, until - self._clock())
                    late = False
                while item is not _END:
                    if isinstance(item, ModelResult):
                        item.meta["provider"] = pid
                    shown = True
                    yield item
                    item = next(inner, _END)
                return
            except ModelError as e:
                first = first or e
                if shown or not self._may_go_on(pid, e, deadline):
                    break
            finally:
                if not late:
                    getattr(inner, "close", lambda: None)()      # an early stop reaches the connection at once
        raise first  # type: ignore[misc]


def with_backup(models: dict[str, Model], default: str | None, cloud: tuple[str, ...] = ("claude", "gemini")) -> Model | None:
    """The default model, with the other cloud providers behind it. A local default stays alone."""
    if default is None:
        return None
    rest = {k: m for k, m in models.items() if k in cloud and k != default}
    return BackupModel({default: models[default], **rest}) if default in cloud and rest else models[default]
