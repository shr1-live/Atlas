"""FastAPI app factory. All collaborators are injected so tests use fakes (no DB, no keys).

Routes (master plan 4.3): health, ask, documents (list, upload, open, delete, flag/clear),
feedback, and one leave DRAFT route (POST /v1/leave/draft: a proposal only, saved is always false).
There is no route that creates, approves or rejects leave; the draft route reaches Core with the
caller's own token on three read-only GET routes and nothing else.
"""
from __future__ import annotations

import asyncio
import json
import threading
import hashlib
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import date
from typing import AsyncIterator, Callable

from fastapi import Depends, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.cors import CORSMiddleware

from ..leave import CoreClient, HttpCoreClient, LeaveConfig, LeaveWorkflow, MemoryStore
from ..leave.rule_model import RuleFormModel
from ..llm import Model
from .ask import AskOutcome, AskPipeline, _provider_of, spends_daily_cap
from .auth import Authenticator, Caller
from .chunking import chunk_pages
from .config import Settings
from .errors import ApiError, error_body
from .extract import ALLOWED, extract_pages, file_kind, join_pages
from .injection import scan
from .limits import (DailyCounter, FailureLimiter, InMemoryDailyCounter, InMemoryRateLimiter,
                     RateLimiter)
from .logs import AuditLog, FeedbackStore, RequestLog
from .stats import MemoryStatsLog, StatsLog, kind_of
from . import monitoring
from .store import AccessScope, DocRecord, KnowledgeStore, new_record, visible_to

log = logging.getLogger("atlas_ai.service")
_RID = re.compile(r"[A-Za-z0-9-]{8,64}")
_DEPT = re.compile(r"[a-z0-9_-]{1,40}")
SECURITY_HEADERS = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
}


@dataclass
class Services:
    settings: Settings
    auth: Authenticator
    store: KnowledgeStore
    model: Model | None = None
    # Every configured provider (id -> model) and the default id. Empty: only `model` (if any) is known.
    providers: dict[str, Model] = field(default_factory=dict)
    default_provider: str | None = None
    limiter: RateLimiter = field(default_factory=InMemoryRateLimiter)
    daily: DailyCounter = field(default_factory=InMemoryDailyCounter)
    request_log: RequestLog = field(default_factory=RequestLog)
    audit: AuditLog = field(default_factory=AuditLog)
    stats_log: StatsLog = field(default_factory=MemoryStatsLog)   # ai.request_log: counts and timings, no text
    feedback: FeedbackStore = field(default_factory=FeedbackStore)
    ready_check: Callable[[], dict] = lambda: {"db": "fake"}
    auth_failures: FailureLimiter | None = None  # built from settings when not given
    # Leave draft: token -> read-only Core client. Built from settings.core_url when not given.
    leave_core: Callable[[str], CoreClient] | None = None
    leave_today: Callable[[], date] = date.today
    leave_config: LeaveConfig = field(default_factory=LeaveConfig)


class _BodyTooLarge(Exception):
    pass


def _route_of(scope) -> str:
    """The route template (for example /v1/documents/{document_id}), never the concrete URL."""
    return getattr(scope.get("route"), "path", None) or "unmatched"


class _Middleware:
    """Request id, body size cap, security headers and the request log row (no text)."""

    def __init__(self, app, svc: Services):
        self.app, self.svc = app, svc

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        t0 = time.perf_counter()
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        # The request id is ALWAYS server generated (the feedback join trusts it). A client
        # X-Request-Id is only echoed back separately as client_request_id.
        rid = uuid.uuid4().hex[:16]
        client_rid = headers.get("x-request-id", "")
        client_rid = client_rid if _RID.fullmatch(client_rid) else None
        state = scope.setdefault("state", {})
        state["request_id"] = rid
        state["log"] = {"client_request_id": client_rid}
        s = self.svc.settings
        upload = scope["method"] == "POST" and scope["path"] == "/v1/documents"
        limit = s.max_body_bytes if upload else s.max_json_body_bytes
        info = {"status": 0, "started": False}

        async def send_wrapped(msg):
            if msg["type"] == "http.response.start":
                info["status"], info["started"] = msg["status"], True
                hs = [(k, v) for k, v in msg.get("headers", [])
                      if k.lower() not in {h.encode() for h in SECURITY_HEADERS}
                      and k.lower() not in (b"x-request-id", b"x-client-request-id")]
                hs += [(k.encode(), v.encode()) for k, v in SECURITY_HEADERS.items()]
                if any(k.lower() == b"content-type" and v.startswith(b"text/event-stream")
                       for k, v in msg.get("headers", [])):
                    # An answer stream: still never stored, and proxies must not hold it back.
                    hs = [(k, v) for k, v in hs if k != b"cache-control"] + [(b"cache-control", b"no-cache, no-store")]
                hs.append((b"x-request-id", rid.encode()))
                if client_rid:
                    hs.append((b"x-client-request-id", client_rid.encode()))
                msg = {**msg, "headers": hs}
            await send(msg)

        seen = {"n": 0}

        async def receive_counted():
            msg = await receive()
            if msg["type"] == "http.request":
                seen["n"] += len(msg.get("body", b""))
                if seen["n"] > limit:
                    raise _BodyTooLarge()
            return msg

        async def reply(status: int, code: str, message: str):
            state["log"]["error_code"] = code
            await JSONResponse(error_body(code, message, rid), status_code=status)(
                scope, receive, send_wrapped)

        try:
            cl = headers.get("content-length")
            if cl is not None and (not cl.isdigit() or int(cl) > limit):
                if cl.isdigit():
                    await reply(413, "payload_too_large", "The request body is too large.")
                else:
                    await reply(400, "bad_request", "Bad Content-Length.")
            else:
                await self.app(scope, receive_counted, send_wrapped)
        except _BodyTooLarge:
            if not info["started"]:
                await reply(413, "payload_too_large", "The request body is too large.")
        except Exception as exc:  # no stack trace and no message text leave the service
            log.error("unhandled error type=%s request_id=%s", type(exc).__name__, rid)
            info["reported"] = True
            monitoring.capture_exception(exc, request_id=rid, route=_route_of(scope))  # no-op without SENTRY_DSN
            if not info["started"]:
                await reply(500, "internal_error", "Something went wrong. Try again later.")
        finally:
            if info["status"] >= 500 and not info.get("reported"):
                monitoring.capture_server_error(info["status"], request_id=rid, route=_route_of(scope))
            self._log(scope, state, info["status"], rid, t0)
            await self._stats(scope, state, info["status"], rid, t0)

    async def _stats(self, scope, state, status, rid, t0):
        """One ai.request_log row for the four counted routes. Never raises, never holds text."""
        try:
            kind = kind_of(scope["method"], scope["path"])
            if kind is None or not state.get("log", {}).get("user_id"):
                return   # only a signed-in caller is a real use; anonymous 400/401/413/429 would be cheap to flood
            extra = state.get("log", {})
            outcome = "error" if status >= 400 or status == 0 else (extra.get("outcome") or "ok")
            reason = extra.get("error_code") if outcome == "error" else extra.get("reason")
            ms = (time.perf_counter() - t0) * 1000
            await run_in_threadpool(
                lambda: self.svc.stats_log.write(
                    kind=kind, outcome=outcome, reason=reason, latency_ms=ms,
                    used_model=bool(extra.get("used_model")), model_calls=extra.get("model_calls") or 0,
                    http_status=status, request_id=rid))
        except Exception as exc:
            log.error("stats row failed type=%s", type(exc).__name__)

    def _log(self, scope, state, status, rid, t0):
        extra = state.get("log", {})
        route = _route_of(scope)
        outcome = extra.get("outcome") or ("ok" if 0 < status < 400 else "error")
        self.svc.request_log.write(
            request_id=rid, client_request_id=extra.get("client_request_id"),
            user_id=extra.get("user_id"), method=scope["method"], route=route,
            status=status, outcome=outcome, error_code=extra.get("error_code"),
            generator=extra.get("generator"), fallback_reason=extra.get("fallback_reason"),
            hits=extra.get("hits"), best_similarity=extra.get("best_similarity"),
            cited_document_ids=extra.get("cited_document_ids"),
            question_chars=extra.get("question_chars"), tokens_in=extra.get("tokens_in"),
            tokens_out=extra.get("tokens_out"),
            latency_ms=round((time.perf_counter() - t0) * 1000, 1))


class AskBody(BaseModel):
    # Unknown fields (for example "departments" or "role") are ignored, never used.
    question: str = Field(min_length=2, max_length=500)
    # Optional: answer from this one document only. The caller must be able to read it (404 otherwise).
    document_id: str | None = Field(default=None, max_length=64)
    # Optional: which answer engine to use for this question (extractive, gemini, claude, ollama).
    # Omitted means the service default. Only an id: it can never name an address.
    provider: str | None = Field(default=None, max_length=32)


class ContextBody(BaseModel):
    """POST /v1/ask/context: the same question fields as /v1/ask, without a provider (the laptop is the engine)."""
    question: str = Field(min_length=2, max_length=500)
    document_id: str | None = Field(default=None, max_length=64)


CONTEXT_MAX_CHARS = 4000        # longest laptop answer the browser accepts (about 512 tokens plus margin)
CONTEXT_GENERATOR = "ollama-local"


class LeaveDraftBody(BaseModel):
    # Unknown fields (a role, a user id, a status) are ignored, never used.
    text: str = Field(min_length=2, max_length=500)
    key: str | None = Field(default=None, pattern=r"^[A-Za-z0-9-]{8,64}$")  # to continue a "needs_input" round


class _BoundedStore(MemoryStore):
    """Checkpoints in memory, oldest dropped past `max_keys` (a local stand-in for a database table)."""

    def __init__(self, max_keys: int = 500) -> None:
        super().__init__()
        self._max = max_keys
        self._lock = threading.Lock()  # request threads save and evict at the same time

    def load(self, key: str) -> dict | None:
        with self._lock:
            return super().load(key)

    def save(self, key: str, state: dict) -> None:
        with self._lock:
            super().save(key, state)
            while len(self._d) > self._max:
                self._d.pop(next(iter(self._d)))


class FeedbackBody(BaseModel):
    model_config = ConfigDict(extra="forbid")  # no free text
    request_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")
    helpful: bool


class PatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: str = Field(pattern=r"^(flag|clear)$")


PROVIDER_IDS = frozenset({"extractive", "gemini", "claude", "ollama"})
STREAM_CHUNK_WORDS = 4          # words per delta when a finished answer is streamed (not a live model)
STREAM_CHUNK_PAUSE_S = 0.015    # pause between those deltas
_WORD_OR_SPACE = re.compile(r"\S+|\s+")


def _sse(event: str, data) -> str:
    """One server-sent event. JSON data is a single line (json.dumps escapes new lines)."""
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False, separators=(',', ':'))}\n\n"


def _word_chunks(text: str, words: int = STREAM_CHUNK_WORDS) -> list[str]:
    """Groups of `words` words with their spacing kept, so the chunks join back to `text` exactly."""
    out, cur, n = [], "", 0
    for tok in _WORD_OR_SPACE.findall(text):
        if not tok.isspace():
            if n == words:
                out.append(cur)
                cur, n = "", 0
            n += 1
        cur += tok
    if cur:
        out.append(cur)
    return out


NON_ADMIN_UPLOADS_PER_MINUTE = 5
NON_ADMIN_MAX_DOCUMENTS = 20


def _public(d: DocRecord, admin: bool, caller_id: str | None = None) -> dict:
    out = {"id": d.id, "title": d.title, "department": d.department, "visibility": d.visibility,
           "status": d.status, "chunk_count": d.chunk_count, "created_at": d.created_at,
           # true when the caller uploaded it (they may remove it); never reveals who else did
           "mine": caller_id is not None and d.uploaded_by == caller_id}
    if admin:
        out["flag_reasons"] = list(d.flag_reasons)
    return out


def _doc_id(raw: str) -> str:
    try:
        return str(uuid.UUID(raw))
    except ValueError:
        raise ApiError(404, "not_found", "Document not found.") from None


def create_app(svc: Services) -> FastAPI:
    app = FastAPI(title="Atlas AI service", docs_url=None, redoc_url=None, openapi_url=None)
    s = svc.settings
    if s.env == "production" and (not s.web_origin or s.web_origin == "*"):
        raise RuntimeError("Set ATLAS_WEB_ORIGIN to the web app origin when ATLAS_ENV=production.")
    failures = svc.auth_failures or FailureLimiter(s.auth_failures_per_minute)

    def client_ip(request: Request) -> str:
        # The connection address, unless a trusted proxy (ATLAS_TRUSTED_PROXY=1) sets
        # X-Forwarded-For; then the LAST entry is used (the one the proxy appended).
        if s.trusted_proxy:
            xff = request.headers.get("x-forwarded-for", "")
            last = xff.rsplit(",", 1)[-1].strip()
            if last:
                return last[:64]
        return request.client.host if request.client else "unknown"

    # At most a few documents are indexed at once: embedding is slow on a free CPU and each one holds a worker thread.
    ingest_gate = threading.BoundedSemaphore(s.max_parallel_ingests)
    upload_jobs: dict[str, dict] = {}

    def _prune_jobs() -> None:
        now = time.time()
        for k in [k for k, j in upload_jobs.items() if now - j.get("finished", j["started"]) > 900]:
            upload_jobs.pop(k, None)
        while len(upload_jobs) > 100:                      # a hard cap: drop the oldest FINISHED job, never a running one
            done = next((k for k, j in upload_jobs.items() if j["status"] != "processing"), None)
            if done is None:
                break
            upload_jobs.pop(done, None)

    def caller_of(request: Request) -> Caller:
        ip = client_ip(request)
        wait = failures.blocked(ip)  # checked BEFORE the token is looked at
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many failed sign-ins. Try again soon.",
                           headers={"Retry-After": str(int(wait) + 1)})
        try:
            c = svc.auth.authenticate(request.headers.get("authorization"))
        except ApiError as exc:
            if exc.status == 401:
                failures.record(ip)
            raise
        request.state.log["user_id"] = c.user_id
        return c

    def limited(c: Caller, name: str, per_minute: int) -> None:
        wait = svc.limiter.hit(f"{name}:{c.user_id}", per_minute, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many requests. Try again soon.",
                           headers={"Retry-After": str(int(wait) + 1)})

    def admin_of(request: Request) -> Caller:
        c = caller_of(request)
        if not c.is_admin:
            raise ApiError(403, "forbidden", "Your role cannot do this.")
        return c

    # ---------- errors ----------
    def _resp(request: Request, status: int, code: str, message: str, details=None, headers=None):
        rid = getattr(request.state, "request_id", "unknown")
        try:
            request.state.log["error_code"] = code
        except Exception:
            pass
        return JSONResponse(error_body(code, message, rid, details), status_code=status,
                            headers=headers)

    @app.exception_handler(ApiError)
    async def _api_error(request: Request, exc: ApiError):
        return _resp(request, exc.status, exc.code, exc.message, exc.details, exc.headers)

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(request: Request, exc: StarletteHTTPException):
        codes = {404: "not_found", 405: "method_not_allowed"}
        msg = "Not found." if exc.status_code == 404 else "Request not allowed."
        return _resp(request, exc.status_code, codes.get(exc.status_code, "http_error"), msg)

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError):
        # loc and type only: never echo the input, it can hold user text
        details = {"fields": [{"loc": [str(x) for x in e.get("loc", ())], "type": e.get("type")}
                              for e in exc.errors()][:10]}
        return _resp(request, 422, "validation_error", "The request is not valid.", details)

    # ---------- health ----------
    @app.get("/health/live")
    async def live():
        return {"status": "ok"}

    @app.get("/health/ready")
    async def ready():
        try:
            info = svc.ready_check()
        except Exception:
            return JSONResponse({"status": "down"}, status_code=503)
        return {"status": "ok", **info}

    # ---------- ask ----------
    providers = dict(svc.providers)
    default_id = svc.default_provider
    if svc.model is not None and default_id is None:
        default_id = _provider_of(svc.model)
    if svc.model is not None:
        providers.setdefault(default_id, svc.model)  # type: ignore[arg-type]
    default_model = providers.get(default_id) if default_id else None
    pipeline = AskPipeline(svc.store, s, default_model, svc.daily, provider=default_id)

    def choose_provider(requested: str | None) -> tuple[Model | None, str | None]:
        """(model, provider id) for this request. Unknown id: 422. Known but not set up here: 409."""
        if requested is None or not requested.strip():
            return default_model, default_id
        pid = requested.strip().lower()
        if pid == "extractive":
            return None, "extractive"
        if pid in providers:
            return providers[pid], pid
        if pid in PROVIDER_IDS:
            raise ApiError(409, "provider_unavailable", "That answer engine is not available on this server.")
        raise ApiError(422, "validation_error", "Unknown provider.")

    def ask_prelude(body: AskBody, c: Caller) -> tuple[str, DocRecord | None, tuple]:
        """Checks shared by /v1/ask and /v1/ask/stream, all BEFORE any answer work starts, so each
        failure is a normal JSON error with its status code (never an event inside a stream)."""
        question = body.question.strip()
        if len(question) < 2:
            raise ApiError(422, "validation_error", "The question is too short.")
        choice = choose_provider(body.provider)
        wait = svc.limiter.hit(f"ask:{c.user_id}", s.ask_per_minute, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many questions. Try again soon.",
                           headers={"Retry-After": str(int(wait) + 1)})
        document = None
        if body.document_id is not None:
            # Same answer for "does not exist", "flagged" and "not yours to read": 404, nothing leaks.
            document = svc.store.get(_doc_id(body.document_id))
            if document is None or not visible_to(document, AccessScope(c.departments, s.org_id)):
                raise ApiError(404, "not_found", "Document not found.")
        return question, document, choice

    def log_answer(request: Request, question: str, out: AskOutcome) -> None:
        tried_model = (out.generator == "llm" or out.tokens_in > 0
                       or out.fallback_reason in ("timeout", "model_error", "key_rejected", "unverified"))
        request.state.log.update(
            reason=out.reason, used_model=out.generator == "llm", model_calls=1 if tried_model else 0,
            outcome="refused" if out.refused else "answered", generator=out.generator,
            fallback_reason=out.fallback_reason, hits=out.hits,
            best_similarity=out.best_similarity, question_chars=len(question),
            tokens_in=out.tokens_in, tokens_out=out.tokens_out,
            cited_document_ids=[x["document_id"] for x in out.sources])

    @app.post("/v1/ask")
    def ask(body: AskBody, request: Request, c: Caller = Depends(caller_of)):
        # Plain def: FastAPI runs it in a worker thread, so a slow model or store cannot stall
        # the event loop (and /health/live).
        question, document, (model, pid) = ask_prelude(body, c)
        out = pipeline.run(question, c, document, model=model, provider=pid)
        log_answer(request, question, out)
        return out.body(request.state.request_id)

    @app.post("/v1/ask/context")
    def ask_context(body: ContextBody, request: Request, c: Caller = Depends(caller_of)):
        """Laptop answers: the same retrieval and refusal rules as /v1/ask, but no model runs here and
        no daily unit is taken. The reply is the prompt the user's own agent gives its local model; the
        browser then checks the answer against `passages`."""
        question, document, _ = ask_prelude(AskBody(question=body.question, document_id=body.document_id), c)
        ctx = pipeline.context(question, c, document)
        rid = request.state.request_id
        out = ctx.get("outcome")
        if ctx["refused"]:
            log_answer(request, question, out)
            request.state.log["generator"] = CONTEXT_GENERATOR
            return {"request_id": rid, "refused": True, "reason": out.reason, "answer": None,
                    "sources": [], "generator": None, "cited": 0, "fallback_reason": None}
        request.state.log.update(
            outcome="answered", generator=CONTEXT_GENERATOR, hits=ctx["hits"], best_similarity=ctx["best"],
            question_chars=len(question), cited_document_ids=sorted({x["document_id"] for x in ctx["sources"]}))
        return {"request_id": rid, "refused": False, "system": ctx["system"], "prompt": ctx["prompt"],
                "sources": ctx["sources"], "passages": ctx["passages"], "max_chars": CONTEXT_MAX_CHARS}

    @app.post("/v1/ask/stream")
    async def ask_stream(body: AskBody, request: Request, c: Caller = Depends(caller_of)):
        """The same answer as /v1/ask as server-sent events (docs/API-CONTRACT.md): status, delta,
        reset, then done with the full /v1/ask body; error for a failure after the stream started.
        Auth, validation, the rate limit and the document check run first (JSON errors)."""
        question, document, choice = await run_in_threadpool(ask_prelude, body, c)   # the store may block
        rid = request.state.request_id
        return StreamingResponse(_ask_events(request, question, document, c, rid, choice),
                                 media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    async def _ask_events(request: Request, question: str, document: DocRecord | None, c: Caller,
                          rid: str, choice: tuple) -> AsyncIterator[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue = asyncio.Queue()
        cancel = threading.Event()

        def work() -> None:
            # The pipeline is blocking (store, model), so it runs in a worker thread and hands each
            # event to the event loop. It checks `cancel` between steps and model pieces.
            try:
                for ev in pipeline.events(question, c, document, stream=True, cancel=cancel,
                                         model=choice[0], provider=choice[1]):
                    loop.call_soon_threadsafe(queue.put_nowait, ev)
                    if cancel.is_set():
                        break
            except BaseException as exc:  # noqa: BLE001 reported as an error event below
                loop.call_soon_threadsafe(queue.put_nowait, exc)
            finally:
                loop.call_soon_threadsafe(queue.put_nowait, None)

        worker = loop.run_in_executor(None, work)
        streamed = ""          # text sent since the last reset
        finished = False
        try:
            while True:
                ev = await queue.get()
                if ev is None:
                    break
                if isinstance(ev, BaseException):
                    log.error("ask stream error type=%s request_id=%s", type(ev).__name__, rid)
                    monitoring.capture_exception(ev, request_id=rid, route="/v1/ask/stream")
                    request.state.log.update(outcome="error", error_code="internal_error")
                    yield _sse("error", {"status": 500, "code": "internal_error",
                                         "message": "Something went wrong. Try again later.",
                                         "request_id": rid})
                    finished = True
                    break
                if ev.kind == "status":
                    yield _sse("status", ev.data)
                elif ev.kind == "stats":
                    yield _sse("stats", ev.data)
                elif ev.kind == "delta":
                    streamed += ev.data
                    yield _sse("delta", {"text": ev.data})
                elif ev.kind == "reset":
                    streamed = ""
                    yield _sse("reset", {})
                elif ev.kind == "done":
                    out: AskOutcome = ev.data
                    answer = out.answer or ""
                    if out.refused or not answer:
                        if streamed:
                            yield _sse("reset", {})
                    elif streamed.strip() != answer.strip():
                        # Not streamed by a model (extractive, fallback or a one-piece model): send
                        # the final text in small word groups so the reader sees it being written.
                        if streamed:
                            yield _sse("reset", {})
                        for i, chunk in enumerate(_word_chunks(answer)):
                            if i:
                                await asyncio.sleep(STREAM_CHUNK_PAUSE_S)
                            if await request.is_disconnected():
                                cancel.set()
                                request.state.log["outcome"] = "cancelled"
                                return
                            yield _sse("delta", {"text": chunk})
                    log_answer(request, question, out)
                    yield _sse("done", out.body(rid))
                    finished = True
            if not finished and not cancel.is_set():
                # The pipeline ended without an answer (should not happen): say so, do not hang.
                request.state.log.update(outcome="error", error_code="internal_error")
                yield _sse("error", {"status": 500, "code": "internal_error",
                                     "message": "Something went wrong. Try again later.", "request_id": rid})
        finally:
            if not finished:
                cancel.set()   # the client went away: the worker stops at its next step
                request.state.log.setdefault("outcome", "cancelled")
            del worker   # not awaited: it ends on its own at its next step

    @app.get("/v1/llm/status")
    def llm_status(c: Caller = Depends(caller_of)):
        """Which answer engines this server can use now. No keys, no addresses. Ollama is probed
        (GET /api/tags, 1 s) so the page can show "not running" instead of a failed answer."""
        wait = svc.limiter.hit(f"llm_status:{c.user_id}", 60, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many requests. Try again soon.",
                           headers={"Retry-After": str(int(wait) + 1)})
        out: list[dict] = [{"id": "extractive", "available": True, "model": None, "reason": None}]
        for pid in ("gemini", "claude", "ollama"):
            m = providers.get(pid)
            if m is None:
                out.append({"id": pid, "available": False, "model": None, "reason": "not_configured"})
                continue
            entry = {"id": pid, "available": True, "model": getattr(m, "name", None) or None, "reason": None}
            if pid == "ollama":
                try:
                    names = m.probe(1.0)  # type: ignore[attr-defined]
                    # only the configured model, and only when installed: no list of what else is on the machine
                    mine = [n for n in names if n == m.name or n == f"{m.name}:latest"]
                    entry["models"] = mine[:1]
                    if not mine:
                        entry.update(available=False, reason="model_not_installed")
                except Exception:   # noqa: BLE001 any probe failure means "not running"
                    entry.update(available=False, reason="not_running", models=[])
            elif getattr(m, "key_rejected", False):
                entry.update(available=False, reason="key_rejected")   # Google refused the key (401 or 403)
            elif getattr(m, "circuit_open", False):
                entry.update(available=False, reason="temporarily_failing")
            out.append(entry)
        return {"providers": out, "default": default_id or "extractive"}

    # ---------- leave draft (a proposal only; nothing is saved, approved or rejected) ----------
    leave_store = _BoundedStore()
    core_factory = svc.leave_core
    if core_factory is None and s.core_url:
        core_factory = lambda token: HttpCoreClient(s.core_url, token)  # noqa: E731

    @app.post("/v1/leave/draft")
    def leave_draft(body: LeaveDraftBody, request: Request, c: Caller = Depends(caller_of)):
        # The caller's own token goes to Core's GET routes only (so Core decides what this person may
        # see). The role and departments here come from Core's /me, never from the body.
        limited(c, "leave_draft", s.leave_draft_per_minute)
        if core_factory is None:
            raise ApiError(503, "core_not_configured", "The leave draft is not available here.")
        token = (request.headers.get("authorization") or "")[7:].strip()
        model = svc.model if svc.model is not None and (not spends_daily_cap(svc.model) or svc.daily.try_take(
            f"leave_draft:{c.user_id}", s.daily_model_answers)) else RuleFormModel()
        request.state.log.update(used_model=model is svc.model and svc.model is not None,
                                 model_calls=1 if model is svc.model and svc.model is not None else 0)
        key = body.key or uuid.uuid4().hex
        wf = LeaveWorkflow(model, core_factory(token), leave_store, config=svc.leave_config,
                           today=svc.leave_today)
        st = wf.run(f"{c.user_id}:{key}", body.text)
        request.state.log["outcome"] = st["status"]
        if st["status"] == "refused":
            request.state.log["reason"] = "leave_refused"
        if st["status"] == "error":
            err = st.get("error") or {}
            status = 503 if err.get("code") in ("core_unavailable", "deadline") else 502
            raise ApiError(status, err.get("code", "core_error"),
                           err.get("message", "Core did not answer. Try again."),
                           details={"key": key})
        proposal = st.get("proposal")
        if proposal is not None:
            proposal = {**proposal, "saved": False}
        return {"status": st["status"], "key": key, "proposal": proposal,
                "question": st.get("question"), "refusal": st.get("refusal"),
                "injection_suspected": bool(st.get("injection_suspected"))}

    # ---------- documents ----------
    @app.get("/v1/documents")
    def list_documents(c: Caller = Depends(caller_of)):
        limited(c, "documents", s.documents_per_minute)
        scope = AccessScope(c.departments, s.org_id)
        docs = svc.store.list_all()
        if not c.is_admin:
            docs = [d for d in docs if visible_to(d, scope)]
        return [_public(d, c.is_admin, c.user_id) for d in docs]

    @app.post("/v1/documents", status_code=201)
    async def upload(request: Request, c: Caller = Depends(caller_of)):
        # Anyone signed in may add a document. A non-admin only to a department they belong to,
        # and only visible to that department; whole-company visibility stays an admin choice.
        limited(c, "documents", s.documents_per_minute)
        form = await request.form(max_files=1, max_fields=8)
        try:
            return await _upload(request, c, form)
        finally:
            await form.close()

    async def _upload(request: Request, c: Caller, form):
        up = form.get("file")
        if up is None or not hasattr(up, "read"):
            raise ApiError(422, "validation_error", "A file is required.")
        filename = (up.filename or "").replace("\\", "/").rsplit("/", 1)[-1][:120]
        kind = file_kind(filename)  # 415 before anything is read
        cap = s.max_pdf_bytes if kind == "pdf" else s.max_file_bytes   # a pdf may be larger (W5C-2)
        too_big = f"The file is larger than {cap // 1_000_000} MB."
        if up.size is not None and up.size > cap:
            raise ApiError(413, "file_too_large", too_big)
        data = await up.read(cap + 1)
        if len(data) > cap:
            raise ApiError(413, "file_too_large", too_big)
        department = str(form.get("department") or "")
        visibility = str(form.get("visibility") or "department")
        title = str(form.get("title") or filename.rsplit(".", 1)[0])[:120].strip()
        if not _DEPT.fullmatch(department) or visibility not in ("department", "org") or not title:
            raise ApiError(422, "validation_error", "Department, visibility or title is not valid.")
        if not c.is_admin:
            if department not in c.departments:
                raise ApiError(403, "forbidden", "You can only add documents to your own department.")
            if visibility != "department":
                raise ApiError(403, "forbidden", "Only an admin can share a document with the whole company.")
            # Free-tier storage: a non-admin gets a small upload rate and a cap on their own documents.
            limited(c, "uploads", NON_ADMIN_UPLOADS_PER_MINUTE)
        sha = hashlib.sha256(data).hexdigest()
        if c.is_admin:
            if await run_in_threadpool(svc.store.find_sha, sha) is not None:   # a database call: keep it off the event loop
                raise ApiError(409, "duplicate_document", "This file is already uploaded.")
        else:
            scope = AccessScope(c.departments, s.org_id)

            def check_own():
                docs = svc.store.list_all()
                # Only ready uploads count: a flagged one is hidden from its uploader and cannot be removed by them.
                owned = sum(1 for d in docs if d.uploaded_by == c.user_id and d.status == "ready")
                # A duplicate is reported only when the copy is one this person can see or uploaded,
                # so a 409 never proves a file exists in a department they cannot read.
                dup = any(d.sha256 == sha and (d.uploaded_by == c.user_id or visible_to(d, scope)) for d in docs)
                return owned, dup

            owned, dup = await run_in_threadpool(check_own)
            if owned >= NON_ADMIN_MAX_DOCUMENTS:
                raise ApiError(413, "too_many_documents",
                               f"You can keep up to {NON_ADMIN_MAX_DOCUMENTS} documents. Remove one first.")
            if dup:
                raise ApiError(409, "duplicate_document", "This file is already uploaded.")

        def work():  # blocking: worker subprocess, regex scan, store write
            if not ingest_gate.acquire(blocking=False):
                raise ApiError(429, "busy", "Atlas is indexing other documents. Try again in a minute.",
                               headers={"Retry-After": "30"})
            try:
                return _index()
            finally:
                ingest_gate.release()

        def _index():
            pages = extract_pages(filename, data, s)
            reasons = scan(title + "\n" + join_pages(pages))   # the whole text, before chunking: a phrase over a page break is seen
            status = "flagged" if reasons else "ready"
            chunks = chunk_pages(pages, s.max_chunk_chars, s.chunk_overlap)
            if len(chunks) > s.max_chunks:
                raise ApiError(413, "too_many_chunks",
                               f"This document is too long to index (more than {s.max_chunks} passages). "
                               "Split it into smaller files and upload them one by one.")
            rec = new_record(title, department, visibility, [t for t, _ in chunks],
                             sha256=sha, filename=filename, mime=ALLOWED[kind],
                             uploaded_by=c.user_id, status=status, reasons=reasons, org_id=s.org_id,
                             pages=[p for _, p in chunks])
            svc.store.add(rec)  # clean text only; the raw file is dropped here
            return rec, reasons, status

        def result_of(rec, reasons, status) -> dict:
            return {"id": rec.id, "title": rec.title, "chunks": rec.chunk_count, "status": status,
                    # which scanner rule fired is for admins only (it would be a guide for rewording around it)
                    "flag_reasons": reasons if c.is_admin else [],
                    "warning": "Flagged for review: excluded from answers until cleared."
                    if reasons else None}

        if str(form.get("async") or "") == "1":
            # Indexing a big file takes up to a minute on the free plan. The caller gets 202 at once and polls
            # GET /v1/documents/jobs/{job_id}. Jobs live in memory (one instance); a restart loses a running one,
            # and the caller then sees "unknown job" and can upload again.
            if not ingest_gate.acquire(blocking=False):
                raise ApiError(429, "busy", "Atlas is indexing other documents. Try again in a minute.",
                               headers={"Retry-After": "30"})
            job_id = uuid.uuid4().hex
            job = {"owner": c.user_id, "status": "processing", "started": time.time()}
            rid = request.state.request_id

            def background():
                try:
                    rec, reasons, status = _index()
                    job["result"] = result_of(rec, reasons, status)
                    job.update(status="done", finished=time.time())
                    try:                                    # the document is stored: a failing audit write must not turn it into "failed"
                        svc.audit.write(actor=c.user_id, action="document.upload", document_id=rec.id,
                                        request_id=rid, detail=",".join(reasons) or None)
                    except Exception:  # noqa: BLE001
                        log.exception("audit write failed after a background upload")
                except ApiError as e:
                    job.update(status="failed", error={"code": e.code, "message": e.message}, finished=time.time())
                except Exception:  # noqa: BLE001  never leave a job "processing" forever
                    log.exception("background indexing failed")
                    job.update(status="failed", finished=time.time(),
                               error={"code": "indexing_failed", "message": "Atlas could not index this file."})
                finally:
                    ingest_gate.release()

            try:
                _prune_jobs()
                upload_jobs[job_id] = job
                threading.Thread(target=background, daemon=True, name=f"ingest-{job_id[:6]}").start()
            except Exception:  # noqa: BLE001  the thread never started: give the slot back
                upload_jobs.pop(job_id, None)
                ingest_gate.release()
                raise ApiError(503, "busy", "Atlas could not start indexing. Try again in a minute.",
                               headers={"Retry-After": "30"})
            request.state.log["outcome"] = "accepted"
            return JSONResponse({"job_id": job_id, "status": "processing"}, status_code=202)

        rec, reasons, status = await run_in_threadpool(work)
        svc.audit.write(actor=c.user_id, action="document.upload", document_id=rec.id,
                        request_id=request.state.request_id,
                        detail=",".join(reasons) or None)
        request.state.log["outcome"] = "flagged" if reasons else "created"
        return result_of(rec, reasons, status)

    @app.get("/v1/documents/jobs/{job_id}")
    def upload_job(job_id: str, c: Caller = Depends(caller_of)):
        limited(c, "document_jobs", 240)                   # its own bucket: polling every 1.5 s must not starve the list
        job = upload_jobs.get(job_id)
        if job is None or job["owner"] != c.user_id:      # someone else's job looks the same as no job
            raise ApiError(404, "not_found", "No such upload.")
        out = {"status": job["status"]}
        if job["status"] == "done":
            out["result"] = job["result"]
        elif job["status"] == "failed":
            out["error"] = job["error"]
        return out

    @app.get("/v1/documents/{doc_id}")
    def open_document(doc_id: str, c: Caller = Depends(caller_of)):
        limited(c, "documents", s.documents_per_minute)
        d = svc.store.get(_doc_id(doc_id))
        if d is None or (not c.is_admin and not visible_to(d, AccessScope(c.departments, s.org_id))):
            raise ApiError(404, "not_found", "Document not found.")
        out = _public(d, c.is_admin, c.user_id)
        out["passages"] = [{"n": i, "text": t} for i, t in enumerate(d.passages, start=1)]
        return out

    @app.delete("/v1/documents/{doc_id}", status_code=204)
    def delete_document(doc_id: str, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "documents", s.documents_per_minute)
        did = _doc_id(doc_id)
        if not c.is_admin:
            # A non-admin may remove only what they uploaded; anything else looks like it does not exist.
            d = svc.store.get(did)
            # a flagged upload stays until an admin has looked at it
            if d is None or d.uploaded_by != c.user_id or d.status != "ready":
                raise ApiError(404, "not_found", "Document not found.")
        if not svc.store.delete(did):
            raise ApiError(404, "not_found", "Document not found.")
        svc.audit.write(actor=c.user_id, action="document.delete", document_id=did,
                        request_id=request.state.request_id)
        return Response(status_code=204)

    @app.patch("/v1/documents/{doc_id}")
    def patch_document(doc_id: str, body: PatchBody, request: Request,
                       c: Caller = Depends(admin_of)):
        limited(c, "documents", s.documents_per_minute)
        did = _doc_id(doc_id)
        d = svc.store.get(did)
        if d is None:
            raise ApiError(404, "not_found", "Document not found.")
        if body.action == "flag":
            svc.store.set_status(did, "flagged", sorted({*d.flag_reasons, "manual"}))
        else:
            svc.store.set_status(did, "ready", [])
        svc.audit.write(actor=c.user_id, action=f"document.{body.action}", document_id=did,
                        request_id=request.state.request_id)
        return _public(svc.store.get(did), True)

    # ---------- admin stats (counts and timings only, never text) ----------
    @app.get("/v1/admin/stats")
    def admin_stats(days: int = 7, c: Caller = Depends(admin_of)):
        if not 1 <= days <= 30:
            raise ApiError(422, "validation_error", "days must be from 1 to 30.")
        limited(c, "admin_stats", s.documents_per_minute)
        out = svc.stats_log.summary(days)
        total, flagged = svc.store.count_docs()   # two numbers from SQL, not every document and chunk
        out["documents"] = {"total": total, "flagged": flagged}
        out["model_use"] = {"calls_today": out.pop("model_calls_today"),
                            "daily_cap_per_user": s.daily_model_answers,
                            "model_enabled": svc.model is not None}
        return out

    # ---------- feedback ----------
    @app.post("/v1/feedback", status_code=204)
    def feedback(body: FeedbackBody, c: Caller = Depends(caller_of)):
        limited(c, "feedback", s.feedback_per_minute)
        if all(svc.request_log.find(body.request_id, c.user_id, r) is None
               for r in ("/v1/ask", "/v1/ask/stream", "/v1/ask/context")):
            raise ApiError(404, "not_found", "Request not found.")
        svc.feedback.put(c.user_id, body.request_id, body.helpful)
        return Response(status_code=204)

    # ---------- middleware (last added = outermost) ----------
    app.add_middleware(_Middleware, svc=svc)
    app.add_middleware(
        CORSMiddleware, allow_origins=[s.web_origin], allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Request-Id"],
        expose_headers=["X-Request-Id", "X-Client-Request-Id", "Retry-After"], max_age=600)
    return app
