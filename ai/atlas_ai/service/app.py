"""FastAPI app factory. All collaborators are injected so tests use fakes (no DB, no keys).

Routes (master plan 4.3): health, ask, documents (list, upload, open, delete, flag/clear),
feedback, stats, model picker and status.
There is no route that approves, rejects or changes anything on its own: the AI only answers.
"""
from __future__ import annotations

import contextvars
import asyncio
import json
import threading
import hashlib
import hmac
import logging
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, AsyncIterator, Callable

from fastapi import Depends, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.cors import CORSMiddleware

from ..llm import Model
from .ask import AskOutcome, AskPipeline, _provider_of, answer_window_s, spends_daily_cap
from . import assist, chat_apps, commands, compare, fix_jobs, intent, mcp_http, picture, quality, tasks, team
from .auth import Authenticator, Caller
from .chunking import chunk_pages
from .config import Settings
from .errors import ApiError, error_body
from .extract import ALLOWED, extract_document, file_kind, join_pages
from .gaps import GapStore, MemoryGapStore
from . import trace
from .people import FakePeople, People
from .rows import MemoryRows, Rows
from .workflow import MemoryRunStore, RunStore, TopicCheck
from .workflow import body as run_body
from .injection import scan
from .limits import (DailyCounter, FailureLimiter, InMemoryDailyCounter, InMemoryRateLimiter,
                     RateLimiter)
from .logs import AuditLog, FeedbackStore, RequestLog, short_address
from .security import MAX_BLOCK_HOURS, SecurityWatch, blockable, clean_ip
from .stats import MemoryStatsLog, StatsLog, kind_of
from .tenants import CachedTenants, InMemoryTenantStore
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
    # The apps that use Atlas as their assistant (P5). The fake in memory by default; Postgres (ai.tenants) in production.
    tenants: CachedTenants = field(default_factory=lambda: CachedTenants(InMemoryTenantStore()))
    security: SecurityWatch = field(default_factory=SecurityWatch)   # refused and changed things, counted; blocked addresses
    gaps: GapStore = field(default_factory=MemoryGapStore)   # questions people asked to have covered
    runs: RunStore = field(default_factory=MemoryRunStore)   # checkpoints of the topic workflow
    tasks: tasks.TaskStore = field(default_factory=tasks.MemoryTaskStore)   # each person's own to-do list
    rows: Rows = field(default_factory=MemoryRows)           # Team tasks and Quality (sql/012)
    people: People = field(default_factory=FakePeople)       # the colleagues of a caller: Core in production


def ip_of(headers, connection_host: str | None, s: Settings) -> str:
    """The connection address, unless a trusted proxy (ATLAS_TRUSTED_PROXY=1) sets X-Forwarded-For; then the entry
    ATLAS_PROXY_HOPS from the end is used (1 or not set: the last one, which the nearest proxy appended). Entries further left can
    be written by the client, so the number must be the real number of proxies."""
    if s.trusted_proxy:
        parts = [p.strip() for p in (headers.get("x-forwarded-for") or "").split(",") if p.strip()]
        if parts:
            return parts[-min(max(1, s.proxy_hops), len(parts))][:64]
    return connection_host or "unknown"


_SECURITY_CODES = {401: "token_refused", 403: "forbidden", 429: "limited"}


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
        # An app uploads a document as JSON text: it may be as large as a file (the tenant's own cap is checked in the route).
        app_doc = scope["method"] == "PUT" and scope["path"].startswith("/v1/assist/documents/")
        # the large limit only for a request that carries a bearer header of sane size (the body is read before the token is checked)
        authed = headers.get("authorization", "").lower().startswith("bearer ") and len(headers.get("authorization", "")) <= 4200
        larger = {"/v1/compare": compare.MAX_BODY, "/v1/compare/read": s.max_file_bytes + 65_536, "/v1/ask/image": picture.MAX_BODY}
        limit = s.max_body_bytes if upload else s.max_file_bytes + 65_536 if app_doc and authed else (
            larger.get(scope["path"], s.max_json_body_bytes) if authed and scope["method"] == "POST" else s.max_json_body_bytes)
        # The owner's computer sends whole reviews and answers: larger only with the right key.
        if s.fixer_key and scope["path"].startswith("/v1/fixer/") and hmac.compare_digest(headers.get("x-atlas-fixer-key", "").encode("utf-8", "replace"), s.fixer_key.encode()):
            limit = max(limit, quality.MAX_BODY)
        info = {"status": 0, "started": False}
        spans = trace.begin()
        watch = self.svc.security
        ip = ip_of(headers, (scope.get("client") or (None,))[0], s)
        blocked = not scope["path"].startswith("/health/") and watch.is_blocked(clean_ip(ip) or ip)

        async def send_wrapped(msg):
            if msg["type"] == "http.response.start":
                info["status"], info["started"] = msg["status"], True
                hs = [(k, v) for k, v in msg.get("headers", [])
                      if k.lower() not in {h.encode() for h in SECURITY_HEADERS}
                      and k.lower() not in (b"x-request-id", b"x-client-request-id")]
                hs += [(k.encode(), v.encode()) for k, v in SECURITY_HEADERS.items()]
                if scope["path"] == "/widget/atlas-assist.js":
                    # a public static script: a short cache is fine, and any page may load it
                    hs = [(k, v) for k, v in hs if k != b"cache-control"] + [
                        (b"cache-control", b"public, max-age=300"), (b"cross-origin-resource-policy", b"cross-origin"),
                        (b"access-control-allow-origin", b"*")]   # a module script is fetched in CORS mode; no credentials are sent
                if any(k.lower() == b"content-type" and v.startswith(b"text/event-stream")
                       for k, v in msg.get("headers", [])):
                    # An answer stream: still never stored, and proxies must not hold it back.
                    hs = [(k, v) for k, v in hs if k != b"cache-control"] + [(b"cache-control", b"no-cache, no-store")]
                hs.append((b"x-request-id", rid.encode()))
                if spans:
                    hs.append((b"server-timing", trace.header(spans).encode()))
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
            if blocked:      # an admin blocked this address on the Security page
                await reply(403, "address_blocked", "Access from this address is blocked. Ask your admin.")
            elif cl is not None and (not cl.isdigit() or int(cl) > limit):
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
            if spans:
                log.info("trace request_id=%s route=%s total=%.1fms %s", rid, _route_of(scope), (time.perf_counter() - t0) * 1000, trace.line(spans))
            await self._stats(scope, state, info["status"], rid, t0)
            await self._watch(scope, state, info["status"], ip, blocked)

    async def _watch(self, scope, state, status, ip, blocked):
        """Count refused requests for the security watch: which kind, from where, by whom. Never raises, never holds text."""
        try:
            watch, extra = self.svc.security, state.get("log", {})
            kind = "blocked" if blocked else _SECURITY_CODES.get(status)
            if kind == "token_refused" and scope["path"].startswith("/v1/chat/"):
                kind = "chat_signature"
            if kind:
                watch.record(kind, ip=clean_ip(ip) or ip, user_id=str(extra.get("user_id") or ""), detail=_route_of(scope))
            watch.kick()
        except Exception as exc:  # noqa: BLE001
            log.error("security count failed type=%s", type(exc).__name__)

    async def _stats(self, scope, state, status, rid, t0):
        """One ai.request_log row for the four counted routes. Never raises, never holds text."""
        try:
            kind = kind_of(scope["method"], scope["path"])
            if kind is None or not state.get("log", {}).get("user_id"):
                return   # only a signed-in caller is a real use; anonymous 400/401/413/429 would be cheap to flood
            extra = state.get("log", {})
            if scope["path"] == "/mcp" and not extra.get("outcome"):
                return   # connecting and listing tools is not a question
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
    # Optional: the person's question before this one in the same chat, so "and for part-time staff?" is understood.
    # Text only: it is searched with the caller's own access, and Atlas stores no chat here.
    previous: str | None = Field(default=None, max_length=1100)
    # "Regenerate": do not use an answer that was kept from before.
    fresh: bool = False
    # The web app sends true: when the documents hold no answer, the model may answer from general knowledge, marked as such
    # (generator "general"). Left out, Atlas answers from documents only.
    general: bool = False
    # The last general answer of this chat, so "make it shorter" is understood. Used only for a general answer.
    previous_answer: str | None = Field(default=None, max_length=6000)


class ContextBody(BaseModel):
    """POST /v1/ask/context: the same question fields as /v1/ask, without a provider (the laptop is the engine)."""
    question: str = Field(min_length=2, max_length=500)
    document_id: str | None = Field(default=None, max_length=64)
    previous: str | None = Field(default=None, max_length=1100)


CONTEXT_MAX_CHARS = 4000        # longest laptop answer the browser accepts (about 512 tokens plus margin)
CONTEXT_GENERATOR = "ollama-local"


class FeedbackBody(BaseModel):
    model_config = ConfigDict(extra="forbid")  # no free text
    request_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")
    helpful: bool


class PatchBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: str = Field(pattern=r"^(flag|clear)$")


class ReviewBody(BaseModel):
    """An admin says who keeps a document right, until when it holds, and (confirm) that it is right today."""
    model_config = ConfigDict(extra="forbid")
    owner: str | None = Field(default=None, max_length=80)
    review_by: date | None = None
    confirm: bool = False


class GapBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=2, max_length=500)


class GapDecision(BaseModel):
    covered: bool = Field(strict=True)


class GapPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    done: bool


BRIEFING_DAYS = 7
class BlockBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ip: str = Field(min_length=2, max_length=64)
    hours: int = Field(default=24, ge=1, le=MAX_BLOCK_HOURS)


class SeenBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(pattern=r"^[0-9a-f]{16}-[0-9a-f]{6}$")
    last_at: AwareDatetime           # of the alert the admin saw: anything newer is a new alert


class CommandBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=2, max_length=200)
    pages: list[str] = Field(default_factory=list, max_length=20)


class UnderstandBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=2, max_length=intent.MAX_SAID)
    pages: list[str] = Field(default_factory=list, max_length=20)
    # Titles of the apps this person has built. They live on the person's computer, so the web app sends them.
    apps: list[Annotated[str, Field(max_length=60)]] = Field(default_factory=list, max_length=intent.MAX_APPS)


COMMANDS_PER_DAY = 60          # sentences per admin and day that the model may turn into a command
UNDERSTAND_PER_DAY = 300       # sentences per admin and day whose meaning the model decides
_PAGE = re.compile(r"[A-Za-z][A-Za-z ]{0,39}")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")      # Postgres refuses a NUL in text
_GAP_KEY = re.compile(r"[0-9a-f]{24}")
PROVIDER_IDS = frozenset({"extractive", "gemini", "claude", "ollama", "llamacpp"})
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
           "mine": caller_id is not None and d.uploaded_by == caller_id,
           "owner": d.owner, "review_by": d.review_by, "verified_at": d.verified_at, "review": d.review_state()}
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
        return ip_of(request.headers, request.client.host if request.client else None, s)

    def note_action(action: str, actor: str, detail: str | None) -> None:
        svc.security.record(action, user_id=actor)
        if action in ("document.upload", "assist.document.put") and detail:     # detail = the scanner rules that fired
            svc.security.record("document.flagged", user_id=actor)
    svc.audit.sink = note_action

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
    # svc.model may be the default with a backup behind it. A provider somebody chose (a person, an app, a chat channel) is used alone.
    alone = providers.get(default_id) if default_id else None
    default_model = svc.model if svc.model is not None else alone
    pipeline = AskPipeline(svc.store, s, default_model, svc.daily, provider=default_id, others=providers)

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
        tried_model = not out.reused and (out.generator in ("llm", "general") or out.tokens_in > 0
                       or out.fallback_reason in ("timeout", "model_error", "key_rejected", "unverified")
                       or (out.fallback_reason or "").startswith("guard_"))
        request.state.log.update(
            reason=out.reason, used_model=out.generator in ("llm", "general"), model_calls=(1 if tried_model else 0) + out.extra_model_calls,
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
        out = pipeline.run(question, c, document, model=model, provider=pid, previous=body.previous, fresh=body.fresh,
                           beyond=body.general, before=body.previous_answer)
        log_answer(request, question, out)
        return out.body(request.state.request_id)

    @app.post("/v1/ask/context")
    def ask_context(body: ContextBody, request: Request, c: Caller = Depends(caller_of)):
        """Laptop answers: the same retrieval and refusal rules as /v1/ask, but no model runs here and
        no daily unit is taken. The reply is the prompt the user's own agent gives its local model; the
        browser then checks the answer against `passages`."""
        question, document, _ = ask_prelude(AskBody(question=body.question, document_id=body.document_id), c)
        ctx = pipeline.context(question, c, document, previous=body.previous)
        joined = {"standalone_question": ctx["standalone_question"]} if ctx["standalone_question"] else {}
        rid = request.state.request_id
        out = ctx.get("outcome")
        if ctx["refused"]:
            log_answer(request, question, out)
            request.state.log["generator"] = CONTEXT_GENERATOR
            return {"request_id": rid, "refused": True, "reason": out.reason, "answer": None,
                    "sources": [], "generator": None, "cited": 0, "fallback_reason": None, **joined}
        request.state.log.update(
            outcome="answered", generator=CONTEXT_GENERATOR, hits=ctx["hits"], best_similarity=ctx["best"],
            question_chars=len(question), cited_document_ids=sorted({x["document_id"] for x in ctx["sources"]}))
        return {"request_id": rid, "refused": False, "system": ctx["system"], "prompt": ctx["prompt"],
                "sources": ctx["sources"], "passages": ctx["passages"], "max_chars": CONTEXT_MAX_CHARS, **joined}

    @app.post("/v1/ask/stream")
    async def ask_stream(body: AskBody, request: Request, c: Caller = Depends(caller_of)):
        """The same answer as /v1/ask as server-sent events (docs/API-CONTRACT.md): status, delta,
        reset, then done with the full /v1/ask body; error for a failure after the stream started.
        Auth, validation, the rate limit and the document check run first (JSON errors)."""
        question, document, choice = await run_in_threadpool(ask_prelude, body, c)   # the store may block
        rid = request.state.request_id
        return StreamingResponse(_ask_events(request, question, document, c, rid, choice, body.previous, body.fresh, body.general, body.previous_answer),
                                 media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    async def _ask_events(request: Request, question: str, document: DocRecord | None, c: Caller,
                          rid: str, choice: tuple, previous: str | None = None, fresh: bool = False,
                          beyond: bool = False, before: str | None = None) -> AsyncIterator[str]:
        loop = asyncio.get_running_loop()
        queue: asyncio.Queue = asyncio.Queue()
        cancel = threading.Event()

        def work() -> None:
            # The pipeline is blocking (store, model), so it runs in a worker thread and hands each
            # event to the event loop. It checks `cancel` between steps and model pieces.
            try:
                for ev in pipeline.events(question, c, document, stream=True, cancel=cancel,
                                         model=choice[0], provider=choice[1], previous=previous, fresh=fresh, beyond=beyond, before=before):
                    loop.call_soon_threadsafe(queue.put_nowait, ev)
                    if cancel.is_set():
                        break
            except BaseException as exc:  # noqa: BLE001 reported as an error event below
                loop.call_soon_threadsafe(queue.put_nowait, exc)
            finally:
                loop.call_soon_threadsafe(queue.put_nowait, None)

        worker = loop.run_in_executor(None, contextvars.copy_context().run, work)   # with the trace of this request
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
        for pid in ("gemini", "claude", "ollama", "llamacpp"):
            m = providers.get(pid)
            if m is None and pid == "llamacpp":
                continue           # listed only when set up: older clients do not know it
            if m is None:
                out.append({"id": pid, "available": False, "model": None, "reason": "not_configured"})
                continue
            entry = {"id": pid, "available": True, "model": getattr(m, "name", None) or None, "reason": None}
            if pid in ("ollama", "llamacpp"):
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
                if c.is_admin and getattr(m, "refused_why", ""):
                    entry["why"] = m.refused_why                         # Google's reason code, so an admin knows what to change
            elif getattr(m, "circuit_open", False):
                entry.update(available=False, reason="temporarily_failing")
            out.append(entry)
        return {"providers": out, "default": default_id or "extractive", "backup": list(getattr(default_model, "backups", ()))}

    # ---------- documents ----------
    @app.get("/v1/documents")
    def list_documents(c: Caller = Depends(caller_of)):
        limited(c, "documents", s.documents_per_minute)
        scope = AccessScope(c.departments, s.org_id)
        docs = svc.store.list_all(s.org_id)          # an app's documents (another org_id) are never listed here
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
            if await run_in_threadpool(svc.store.find_sha, sha, s.org_id) is not None:   # a database call: keep it off the event loop
                raise ApiError(409, "duplicate_document", "This file is already uploaded.")
        else:
            scope = AccessScope(c.departments, s.org_id)

            def check_own():
                docs = svc.store.list_all(s.org_id)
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
            pages, scanned, unread = extract_document(filename, data, s)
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
            return rec, reasons, status, (scanned, unread)

        def result_of(rec, reasons, status, pictures=(0, 0)) -> dict:
            return {**({"scanned_pages": pictures[0]} if pictures[0] else {}), **({"unread_pages": pictures[1]} if pictures[1] else {}),
                    "id": rec.id, "title": rec.title, "chunks": rec.chunk_count, "status": status,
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
                    rec, reasons, status, pictures = _index()
                    job["result"] = result_of(rec, reasons, status, pictures)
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

        rec, reasons, status, pictures = await run_in_threadpool(work)
        svc.audit.write(actor=c.user_id, action="document.upload", document_id=rec.id,
                        request_id=request.state.request_id,
                        detail=",".join(reasons) or None)
        request.state.log["outcome"] = "flagged" if reasons else "created"
        return result_of(rec, reasons, status, pictures)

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
        if d is None or d.org_id != s.org_id or (not c.is_admin and not visible_to(d, AccessScope(c.departments, s.org_id))):
            raise ApiError(404, "not_found", "Document not found.")
        out = _public(d, c.is_admin, c.user_id)
        out["passages"] = [{"n": i, "text": t} for i, t in enumerate(d.passages, start=1)]
        return out

    @app.delete("/v1/documents/{doc_id}", status_code=204)
    def delete_document(doc_id: str, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "documents", s.documents_per_minute)
        did = _doc_id(doc_id)
        d = svc.store.get(did)
        if d is not None and d.org_id != s.org_id:    # an app's document: only its own app can remove it
            raise ApiError(404, "not_found", "Document not found.")
        if not c.is_admin:
            # A non-admin may remove only what they uploaded; anything else looks like it does not exist.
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
        if d is None or d.org_id != s.org_id:
            raise ApiError(404, "not_found", "Document not found.")
        if body.action == "flag":
            svc.store.set_status(did, "flagged", sorted({*d.flag_reasons, "manual"}))
        else:
            svc.store.set_status(did, "ready", [])
        svc.audit.write(actor=c.user_id, action=f"document.{body.action}", document_id=did,
                        request_id=request.state.request_id)
        return _public(svc.store.get(did), True)

    @app.put("/v1/documents/{doc_id}/review")
    def review_document(doc_id: str, body: ReviewBody, request: Request, c: Caller = Depends(admin_of)):
        """Set the owner and the review day. `confirm: true` marks the content as checked today; without it the old mark stays.
        A document is never changed or hidden by this: answers only carry a note."""
        limited(c, "documents", s.documents_per_minute)
        did = _doc_id(doc_id)
        d = svc.store.get(did)
        if d is None or d.org_id != s.org_id:
            raise ApiError(404, "not_found", "Document not found.")
        owner = " ".join(_CONTROL.sub(" ", body.owner or "").split()) or None
        now = datetime.now(timezone.utc)
        if body.confirm and body.review_by is not None and body.review_by < now.date() - timedelta(days=1):   # a day of slack: it may still be yesterday where the admin is
            raise ApiError(422, "validation_error", "The next review day must not be in the past.")
        svc.store.set_review(did, owner, body.review_by.isoformat() if body.review_by else None,
                             now.isoformat() if body.confirm else d.verified_at)
        svc.audit.write(actor=c.user_id, action="document.review", document_id=did, request_id=request.state.request_id,
                        detail="confirmed" if body.confirm else None)
        return _public(svc.store.get(did), True, c.user_id)

    # ---------- security watch (admins only) ----------
    can_block = not s.trusted_proxy or s.proxy_hops > 0

    @app.get("/v1/admin/security")
    def security_report(request: Request, hours: int = 24, c: Caller = Depends(admin_of)):
        if not 1 <= hours <= 720:
            raise ApiError(422, "validation_error", "hours must be from 1 to 720.")
        limited(c, "security", s.documents_per_minute)
        # The admin compares `your_address` with the real one: that shows whether the addresses here can be trusted.
        return {**svc.security.report(hours), "your_address": clean_ip(client_ip(request)) or client_ip(request), "can_block": can_block}

    @app.get("/v1/admin/actions")
    def admin_actions(limit: int = 50, c: Caller = Depends(admin_of)):
        """What admins (and chat orders) changed on this service, newest first: ids and action names, no text."""
        if not 1 <= limit <= 200:
            raise ApiError(422, "validation_error", "limit must be from 1 to 200.")
        limited(c, "security", s.documents_per_minute)
        return {"source": svc.audit.source, "items": svc.audit.latest(limit)}

    @app.post("/v1/admin/security/block", status_code=204)
    def block_address(body: BlockBody, request: Request, c: Caller = Depends(admin_of)):
        """Refuse every request from one address for some hours. Only an admin's own click calls this."""
        limited(c, "security", s.documents_per_minute)
        if not can_block:
            raise ApiError(409, "address_unchecked", "Blocking is off until ATLAS_PROXY_HOPS is set. Else it could block the wrong people. "
                           "See docs/SECURITY-WATCH.md.")
        ip = clean_ip(body.ip)
        if ip is None or not blockable(body.ip):
            raise ApiError(422, "validation_error", "That is not a public internet address.")
        if ip == clean_ip(client_ip(request)):       # also catches a proxy that hides everybody behind one address
            raise ApiError(409, "own_address", "You are using this address yourself. Blocking it would lock you out.")
        svc.security.block(ip, body.hours, c.user_id)
        svc.audit.write(actor=c.user_id, action="security.block", document_id=f"ip:{short_address(ip)}", request_id=request.state.request_id)
        return Response(status_code=204)

    @app.delete("/v1/admin/security/block/{ip:path}", status_code=204)
    def unblock_address(ip: str, request: Request, c: Caller = Depends(admin_of)):
        limited(c, "security", s.documents_per_minute)
        good = clean_ip(ip)
        if good is None or not svc.security.unblock(good):
            raise ApiError(404, "not_found", "Not found.")
        svc.audit.write(actor=c.user_id, action="security.unblock", document_id=f"ip:{short_address(good)}", request_id=request.state.request_id)
        return Response(status_code=204)

    @app.post("/v1/admin/security/seen", status_code=204)
    def alert_seen(body: SeenBody, c: Caller = Depends(admin_of)):
        limited(c, "security", s.documents_per_minute)
        svc.security.seen(body.id, c.user_id, body.last_at)
        return Response(status_code=204)

    # ---------- free speech for "Talk with Atlas" (admins only) ----------
    @app.post("/v1/assistant/command")
    def assistant_command(body: CommandBody, c: Caller = Depends(admin_of)):
        """The model picks one name from a fixed list, or none. Nothing is run here."""
        limited(c, "command", 20)
        pages = [p[:40] for p in body.pages if re.fullmatch(r"[A-Za-z][A-Za-z ]{0,39}", p)]
        if default_model is None or intent.keylike(body.text) or (spends_daily_cap(default_model)
                                     and not svc.daily.try_take(f"command:{c.user_id}", COMMANDS_PER_DAY)):
            return {"command": None, "text": None}
        return commands.understand(default_model, _CONTROL.sub(" ", body.text), pages, min(10.0, answer_window_s(default_model, s)))

    @app.post("/v1/assistant/understand")
    def assistant_understand(body: UnderstandBody, request: Request, c: Caller = Depends(admin_of)):
        """What the person wants: a question, a command, a new app, a change, code work, or one question back. Nothing is run here.
        `do: null` with a `reason` when no model could decide."""
        limited(c, "understand", 30)
        said = _CONTROL.sub(" ", body.text)
        if intent.keylike(said):
            out = intent.nothing("secret")
        elif default_model is None:
            out = intent.nothing("no_model")
        elif spends_daily_cap(default_model) and not svc.daily.try_take(f"understand:{c.user_id}", UNDERSTAND_PER_DAY):
            out = intent.nothing("quota")
        else:
            pages = [p for p in body.pages if _PAGE.fullmatch(p)]
            out = intent.understand(default_model, said, pages, [_CONTROL.sub(" ", a) for a in body.apps], min(12.0, answer_window_s(default_model, s)))
        request.state.log.update(outcome=f"understood_{out['do'] or 'nothing'}", fallback_reason=out.get("reason"), question_chars=len(said))   # never the words
        return out

    # ---------- briefing: plain facts, counted by code (no AI writes them) ----------
    @app.get("/v1/briefing")
    def briefing(c: Caller = Depends(admin_of)):
        """What needs an admin's attention. Admins only (owner's decision, 2026-12-23)."""
        limited(c, "briefing", 20)
        docs = svc.store.list_all(s.org_id)
        ready = [d for d in docs if d.status == "ready"]
        since = (datetime.now(timezone.utc) - timedelta(days=BRIEFING_DAYS)).isoformat()

        def some(items):
            return {"count": len(items), "titles": [d.title for d in items[:3]]}
        out = {"days": BRIEFING_DAYS, "documents": len(ready),
               "new_documents": some(sorted((d for d in ready if d.created_at >= since), key=lambda d: d.created_at, reverse=True)),
               "overdue": some(sorted((d for d in ready if d.review_state() == "overdue"), key=lambda d: d.review_by or "")),
               "flagged": some([d for d in docs if d.status == "flagged"])}
        try:
            open_gaps = [g for g in svc.gaps.list(s.org_id) if not g.done]
            out["missing_topics"] = {"count": len(open_gaps), "titles": [g.question for g in open_gaps[:3]]}
        except ApiError:
            pass                           # sql/005 has not been run: the rest of the briefing still works
        return out

    # ---------- knowledge gaps: stored only when a person presses "Ask for this to be added" ----------
    @app.post("/v1/gaps", status_code=204)
    def add_gap(body: GapBody, c: Caller = Depends(caller_of)):
        limited(c, "gaps", 10)
        q = " ".join(_CONTROL.sub(" ", body.question).split())
        if len(q) < 2:
            raise ApiError(422, "validation_error", "The question is too short.")
        svc.gaps.add(s.org_id, q, c.user_id)
        return Response(status_code=204)

    @app.get("/v1/admin/gaps")
    def list_gaps(c: Caller = Depends(admin_of)):
        limited(c, "admin_gaps", s.documents_per_minute)
        return [g.body() for g in svc.gaps.list(s.org_id)]

    def _gap_key(raw: str) -> str:
        if not _GAP_KEY.fullmatch(raw):
            raise ApiError(404, "not_found", "Not found.")
        return raw

    def _forget_checks(key: str) -> None:
        """The topic is over by hand: a check that waits or failed still holds the question and maybe the answer."""
        try:
            svc.runs.forget(s.org_id, key)
        except ApiError:
            pass                                  # sql/010 has not run: there are no checks

    @app.patch("/v1/admin/gaps/{key}", status_code=204)
    def patch_gap(key: str, body: GapPatch, c: Caller = Depends(admin_of)):
        limited(c, "admin_gaps", s.documents_per_minute)
        if not svc.gaps.set_done(s.org_id, _gap_key(key), body.done):
            raise ApiError(404, "not_found", "Not found.")
        if body.done:
            _forget_checks(key)
        return Response(status_code=204)

    @app.delete("/v1/admin/gaps/{key}", status_code=204)
    def delete_gap(key: str, c: Caller = Depends(admin_of)):
        limited(c, "admin_gaps", s.documents_per_minute)
        if not svc.gaps.delete(s.org_id, _gap_key(key)):
            raise ApiError(404, "not_found", "Not found.")
        _forget_checks(key)
        return Response(status_code=204)

    # A person starts the check and a person decides. Asking counts against the admin's own limits, like every question.
    @app.post("/v1/admin/gaps/{key}/check")
    def check_gap(key: str, c: Caller = Depends(admin_of)):
        limited(c, "ask", s.ask_per_minute)
        return run_body(TopicCheck(svc.gaps, svc.runs, lambda q: pipeline.run(q, c), s.org_id).check(_gap_key(key), c.user_id))

    @app.post("/v1/admin/gaps/checks/{run_id}/decision")
    def decide_gap(run_id: uuid.UUID, body: GapDecision, c: Caller = Depends(admin_of)):
        limited(c, "admin_gaps", s.documents_per_minute)
        flow = TopicCheck(svc.gaps, svc.runs, lambda q: pipeline.run(q, c), s.org_id)
        return run_body(flow.decide(str(run_id), body.covered, c.user_id))

    # ---------- admin stats (counts and timings only, never text) ----------
    @app.get("/v1/admin/stats")
    def admin_stats(days: int = 7, c: Caller = Depends(admin_of)):
        if not 1 <= days <= 30:
            raise ApiError(422, "validation_error", "days must be from 1 to 30.")
        limited(c, "admin_stats", s.documents_per_minute)
        out = svc.stats_log.summary(days)
        total, flagged = svc.store.count_docs(s.org_id)   # two numbers from SQL, not every document and chunk
        out["documents"] = {"total": total, "flagged": flagged}
        votes = svc.feedback.votes(days)
        if votes is not None:
            out["votes"] = votes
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

    # ---------- apps that use Atlas (P5): /v1/admin/apps, /v1/assist/*, /widget ----------
    assist.install(app, svc, admin_of=admin_of, caller_ip=client_ip, failures=failures, limited=limited,
                   pipeline=pipeline, choice=(alone, default_id), log_answer=log_answer, ingest_gate=ingest_gate)

    @app.get("/widget/atlas-assist.js")
    def widget_script():
        data = assist.widget_bytes()
        if data is None:
            raise ApiError(404, "not_found", "Not found.")
        return Response(data, media_type="text/javascript; charset=utf-8")

    # ---------- a person's own tasks, Compare, a question about a picture ----------
    tasks.install(app, svc, caller_of=caller_of, limited=limited, model=default_model)
    compare.install(app, svc, caller_of=caller_of, limited=limited, model=default_model, default_id=default_id)
    picture.install(app, svc, caller_of=caller_of, limited=limited, model=default_model, default_id=default_id, choose=choose_provider)

    # ---------- other ways in, each off unless its setting is there ----------
    if s.mcp_http:
        mcp_http.install(app, svc, caller_of=caller_of, limited=limited, pipeline=pipeline, log_answer=log_answer)
    fixes = fix_jobs.install(app, svc, caller_ip=client_ip, failures=failures, admin_of=admin_of)
    chat_apps.install(app, svc, caller_ip=client_ip, failures=failures, pipeline=pipeline, choice=(alone, default_id),
                      log_answer=log_answer, fixes=fixes)

    # ---------- shared tasks, and the review of merged pull requests ----------
    team.install(app, svc, caller_of=caller_of, limited=limited)
    app.state.quality = quality.install(app, svc, caller_of=caller_of, limited=limited, check=fixes.check)

    # ---------- middleware (last added = outermost) ----------
    app.add_middleware(_Middleware, svc=svc)
    app.add_middleware(
        CORSMiddleware, allow_origins=[s.web_origin], allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "X-Request-Id"],
        expose_headers=["X-Request-Id", "X-Client-Request-Id", "Retry-After"], max_age=600)
    app.add_middleware(assist.AssistCors, tenants=svc.tenants)   # outermost: /v1/assist/* answers per tenant origin
    return app
