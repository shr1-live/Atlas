"""One question about one picture (POST /v1/ask/image). The picture goes to the cloud model of this service and is not kept.

The answer comes from the picture, not from the documents: the app marks it so, and it carries no sources.
The kind is read from the first bytes, not from the name. The picture is never opened here, so a broken one cannot harm this service.
"""
from __future__ import annotations

import logging
import time

from fastapi import Depends, FastAPI, Request

from fastapi.concurrency import run_in_threadpool

from ..llm import CallTimeout, ModelError, call_with_timeout
from . import general, guard, prompts
from .ask import answer_window_s, spends_daily_cap
from .auth import Caller
from .errors import ApiError
from .intent import keylike

log = logging.getLogger("atlas_ai.service")
VERSION = "image-v1"
MAX_BYTES = 4_000_000          # the web app makes pictures smaller before it sends them
MAX_BODY = MAX_BYTES + 65_536
MAX_QUESTION = 500
MIN_WINDOW_S = 20.0


def media_type(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def answer(model, question: str, image: tuple[str, bytes], window_s: float, default_id: str | None) -> dict:
    out: dict = {"answer": None, "trouble": None, "generation": None}
    t0 = time.monotonic()
    try:
        res = call_with_timeout(lambda: model.generate_more(prompts.fill(VERSION, question=question), prompt_version=VERSION,
                                                            deadline=t0 + window_s, image=image), window_s)
    except CallTimeout:
        return {**out, "trouble": "timeout"}
    except ModelError as e:
        return {**out, "trouble": "key_rejected" if e.status in (401, 403) else "model_error"}
    stop = guard.check_general(res.text, prompts.fill(VERSION, question=""))
    if stop is not None:
        log.warning("picture answer stopped guard=%s model=%s", stop, res.model)
        return {**out, "trouble": "guard_" + stop}
    return {**out, "answer": general.clean(res.text) or None,
            "generation": {"provider": res.meta.get("provider") or default_id, "model": res.model, "tokens_out": res.tokens_out,
                           "tokens_per_s": None, "seconds": round(time.monotonic() - t0, 2)}}


def install(app: FastAPI, svc, *, caller_of, limited, model, default_id: str | None, choose) -> None:
    s = svc.settings

    @app.post("/v1/ask/image")
    async def ask_image(request: Request, c: Caller = Depends(caller_of)):
        limited(c, "ask", s.ask_per_minute)
        form = await request.form(max_files=1, max_fields=2)
        try:
            up, question = form.get("file"), str(form.get("question") or "").strip()
            wanted = str(form.get("provider") or "")
            eyes, eyes_id = choose(wanted) if wanted else (model, default_id)      # the one the person chose, or an error: never another one
            if up is None or not hasattr(up, "read"):
                raise ApiError(422, "validation_error", "A picture is required.")
            data = await up.read(MAX_BYTES + 1)
        finally:
            await form.close()
        if len(data) > MAX_BYTES:
            raise ApiError(413, "file_too_large", f"The picture is larger than {MAX_BYTES // 1_000_000} MB.")
        kind = media_type(data)
        if kind is None:
            raise ApiError(415, "unsupported_type", "Only PNG, JPEG and WebP pictures are accepted.")
        if not 2 <= len(question) <= MAX_QUESTION:
            raise ApiError(422, "validation_error", f"Write a question of 2 to {MAX_QUESTION} characters.")

        def work() -> dict:
            if keylike(question):
                trouble = "secret"
            elif not hasattr(eyes, "generate_more"):           # no model, or a local one that reads text only
                trouble = "no_picture_model"
            elif spends_daily_cap(eyes) and not svc.daily.try_take(c.user_id, s.daily_model_answers):
                trouble = "quota"
            else:
                return answer(eyes, question, (kind, data), max(MIN_WINDOW_S, answer_window_s(eyes, s)), eyes_id)
            return {"answer": None, "trouble": trouble, "generation": None}
        out = await run_in_threadpool(work)
        request.state.log.update(outcome="answered" if out["answer"] else "refused", generator="image", fallback_reason=out["trouble"], question_chars=len(question))
        return out
