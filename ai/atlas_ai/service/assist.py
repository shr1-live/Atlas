"""Atlas serves many apps (P5): app tokens, the admin API that registers an app, and the /v1/assist routes.

How an app uses Atlas
- An admin registers the app (POST /v1/admin/apps). Atlas makes an RSA key pair, keeps ONLY the public key and shows
  the private key once. The app keeps the private key on its own server.
- The app's server signs a short token (RS256, 10 minutes at most) that says who the user is (`sub`) and which labels the
  user holds. The browser widget sends that token to /v1/assist/ask. The app keeps all permissions; Atlas only filters by
  the labels, INSIDE the database query (same access clause as the Supabase path: org_id = tenant id, label = department).
- The app's server uploads or removes documents with PUT/DELETE /v1/assist/documents/{external_id} (scope `ingest`).

Nothing here logs a key, a token, a question or a document text.
"""
from __future__ import annotations

import hashlib
import html
import re
import threading
import uuid
from typing import Literal
from urllib.parse import urlsplit

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends, FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field

from .auth import Caller
from .chunking import chunk_pages
from .errors import ApiError, error_body
from .injection import scan
from .store import AccessScope, new_record, visible_to
from .tenants import Tenant

AUDIENCE = "atlas-assist"
MAX_TOKEN_AGE_S = 600            # `exp` may be at most 10 minutes ahead ...
CLOCK_SLACK_S = 30               # ... plus this slack for a host clock that runs a little fast
MAX_LABELS = 50
RESERVED_PREFIX = "atlas"
RESERVED_IDS = frozenset({"single-org"})
SCOPES = ("ask", "ingest")
_SLUG = re.compile(r"[a-z0-9][a-z0-9-]{1,38}[a-z0-9]")
_SUB = re.compile(r"[A-Za-z0-9_-]{1,64}")
_LABEL = re.compile(r"[a-z0-9_-]{1,40}")
_EXTERNAL = re.compile(r"[A-Za-z0-9_.:-]{1,128}")
MAX_ORIGINS = 10
QUESTION_KEY = "assist-q:"


# ---------- keys ----------
def generate_keypair() -> tuple[str, str, str]:
    """(private PEM, public PEM, fingerprint). RSA 2048. The caller shows the private PEM once and drops it."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private = key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                serialization.NoEncryption()).decode("ascii")
    der = key.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
    public = key.public_key().public_bytes(serialization.Encoding.PEM,
                                           serialization.PublicFormat.SubjectPublicKeyInfo).decode("ascii")
    return private, public, "SHA256:" + hashlib.sha256(der).hexdigest()[:32]


# ---------- tokens ----------
def _unauth(message: str = "The app token is not valid.") -> ApiError:
    return ApiError(401, "unauthorized", message, headers={"WWW-Authenticate": "Bearer"})


def verify_assist_token(authorization: str | None, tenants, need: str, *, now: float | None = None) -> tuple[Caller, Tenant]:
    """Check an app token and return the caller it describes. 401 for anything wrong with the token, 403 for a
    valid token that lacks the scope or whose app is switched off."""
    if need not in SCOPES:
        raise ValueError("scope")
    if not authorization or not authorization.lower().startswith("bearer "):
        raise _unauth("A bearer token is required.")
    token = authorization[7:].strip()
    if not token or len(token) > 4096:
        raise _unauth()
    try:
        header = jwt.get_unverified_header(token)
        if header.get("alg") != "RS256":                       # none, HS256, ES256 ... all refused before any key is touched
            raise _unauth()
        peek = jwt.decode(token, options={"verify_signature": False})
        iss = peek.get("iss")
        if not isinstance(iss, str) or not _SLUG.fullmatch(iss):
            raise _unauth()
    except ApiError:
        raise
    except Exception:  # noqa: BLE001
        raise _unauth() from None
    tenant = tenants.get(iss)       # outside the try: a registry fault is a 503 (not a bad token, not counted as a failed sign-in)
    if tenant is None:
        raise _unauth()
    try:
        key = serialization.load_pem_public_key(tenant.public_key_pem.encode("ascii"))
        claims = jwt.decode(token, key, algorithms=["RS256"], audience=AUDIENCE, issuer=tenant.id, leeway=10,
                            options={"require": ["exp", "iat", "iss", "aud", "sub"]})
    except ApiError:
        raise
    except Exception:  # noqa: BLE001  bad signature, expired, wrong audience, broken key ...
        raise _unauth() from None
    import time as _time
    t_now = _time.time() if now is None else now
    exp = claims["exp"]
    if isinstance(exp, bool) or not isinstance(exp, (int, float)) or exp - t_now > MAX_TOKEN_AGE_S + CLOCK_SLACK_S:
        raise _unauth("The app token lasts too long.")
    sub = claims["sub"]
    if not isinstance(sub, str) or not _SUB.fullmatch(sub):
        raise _unauth()
    labels = claims.get("labels", [])
    if (not isinstance(labels, list) or len(labels) > MAX_LABELS
            or not all(isinstance(x, str) and _LABEL.fullmatch(x) for x in labels)):
        raise _unauth("The labels in the app token are not valid.")
    scope = claims.get("scope")
    if scope not in SCOPES:
        raise _unauth("The app token has no valid scope.")
    if not tenant.enabled:
        raise ApiError(403, "app_disabled", "This app is switched off in Atlas.")
    if scope != need:
        raise ApiError(403, "forbidden", "This token cannot do that.")
    caller = Caller(f"{tenant.id}:{sub}", "employee", tuple(dict.fromkeys(labels)), org_id=tenant.id)
    return caller, tenant


# ---------- validation of admin input ----------
def slugify(name: str) -> str:
    return re.sub(r"-{2,}", "-", re.sub(r"[^a-z0-9]+", "-", name.lower())).strip("-")[:40].strip("-")


def check_app_id(app_id: str, own_org_id: str) -> str:
    if not _SLUG.fullmatch(app_id):
        raise ApiError(422, "validation_error", "The app id must be 3 to 40 characters: a to z, 0 to 9 and hyphens.")
    if app_id in RESERVED_IDS or app_id == own_org_id or app_id.startswith(RESERVED_PREFIX):
        raise ApiError(400, "reserved_id", "That app id is reserved. Choose another.")
    return app_id


def normalise_origin(raw: str) -> str:
    """An origin only: https, or http on localhost. No path, no wildcard."""
    o = raw.strip().rstrip("/").lower()
    u = urlsplit(o)
    local = u.hostname in ("localhost", "127.0.0.1")
    bad = (len(o) > 200 or "*" in o or not u.hostname or u.path or u.query or u.fragment or u.username
           or not (u.scheme == "https" or (u.scheme == "http" and local)))
    try:
        u.port  # noqa: B018  raises on a bad port
    except ValueError:
        bad = True
    if bad:
        raise ApiError(422, "validation_error", "Each origin must be an https address (http only for localhost), without a path.")
    return o


def normalise_origins(raw: list[str]) -> tuple[str, ...]:
    if len(raw) > MAX_ORIGINS:
        raise ApiError(422, "validation_error", f"At most {MAX_ORIGINS} origins.")
    return tuple(dict.fromkeys(normalise_origin(o) for o in raw))


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AppCreate(_Body):
    name: str = Field(min_length=1, max_length=80)
    id: str | None = Field(default=None, max_length=60)
    origins: list[str] = Field(default_factory=list, max_length=MAX_ORIGINS)
    daily_questions: int = Field(default=200, ge=1, le=100_000)
    max_documents: int = Field(default=500, ge=1, le=5_000)
    max_bytes: int = Field(default=200_000, ge=1_000, le=2_000_000)
    ai_model: bool = False


class AppPatch(_Body):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    enabled: bool | None = None
    ai_model: bool | None = None
    origins: list[str] | None = Field(default=None, max_length=MAX_ORIGINS)
    daily_questions: int | None = Field(default=None, ge=1, le=100_000)
    max_documents: int | None = Field(default=None, ge=1, le=5_000)
    max_bytes: int | None = Field(default=None, ge=1_000, le=2_000_000)


class AssistAsk(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    document_id: str | None = Field(default=None, max_length=64)


class AssistDoc(_Body):
    title: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=1)
    visibility: Literal["tenant", "label"] = "tenant"
    label: str | None = Field(default=None, max_length=40)


# ---------- CORS per tenant ----------
class AssistCors:
    """CORS for /v1/assist/*: an origin is allowed only when an enabled app lists it. A preflight carries no token, so it is
    answered from the union of those origins; the route itself then checks the origin against the token's own app."""

    ALLOW_HEADERS = "Authorization, Content-Type, X-Request-Id"

    def __init__(self, app, tenants):
        self.app, self.tenants = app, tenants

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith("/v1/assist/"):
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        origin = headers.get("origin")
        if not origin:
            await self.app(scope, receive, send)
            return
        try:
            allowed = origin in await run_in_threadpool(self.tenants.enabled_origins)
        except Exception:  # noqa: BLE001  registry down: no origin is allowed
            allowed = False
        if scope["method"] == "OPTIONS" and "access-control-request-method" in headers:
            if not allowed:
                await JSONResponse(error_body("origin_not_allowed", "This origin is not allowed.", "preflight"),
                                   status_code=403)(scope, receive, send)
                return
            await Response(status_code=204, headers={
                "Access-Control-Allow-Origin": origin, "Vary": "Origin",
                "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE",
                "Access-Control-Allow-Headers": self.ALLOW_HEADERS, "Access-Control-Max-Age": "600"})(scope, receive, send)
            return

        async def send_cors(msg):
            if msg["type"] == "http.response.start" and allowed:
                hs = list(msg.get("headers", []))
                hs += [(b"access-control-allow-origin", origin.encode("latin-1")), (b"vary", b"Origin"),
                       (b"access-control-expose-headers", b"X-Request-Id, Retry-After")]
                msg = {**msg, "headers": hs}
            await send(msg)

        await self.app(scope, receive, send_cors)


# ---------- the routes ----------
def install(app: FastAPI, svc, *, admin_of, caller_ip, failures, limited, pipeline, choice, log_answer, ingest_gate) -> None:
    """Register /v1/admin/apps and /v1/assist/*. The helpers come from create_app, so limits, the failed-sign-in counter
    and the answer pipeline are the same ones the Supabase path uses."""
    s = svc.settings
    tenants = svc.tenants
    stripes = [threading.Lock() for _ in range(16)]       # one upsert per app at a time (find, count, then write)
    default_model, default_id = choice

    def audit(c: Caller, action: str, app_id: str, request: Request) -> None:
        # ids and action names only: never a key, a token, a question or a document text
        svc.audit.write(actor=c.user_id, action=action, document_id=f"app:{app_id}", request_id=request.state.request_id)

    def public(t: Tenant, counts: dict[str, int] | None = None) -> dict:
        used = getattr(svc.daily, "used", None)
        counts = svc.store.org_counts() if counts is None else counts
        return {"id": t.id, "name": t.name, "origins": list(t.origins), "daily_questions": t.daily_questions,
                "max_documents": t.max_documents, "max_bytes": t.max_bytes, "enabled": t.enabled,
                "ai_model": t.ai_model,
                "created_at": t.created_at, "key_fingerprint": t.key_fingerprint,
                "documents": counts.get(t.id, 0),
                "questions_today": used(QUESTION_KEY + t.id) if used else 0}

    def base_url(request: Request) -> str:
        return s.public_url or str(request.base_url).rstrip("/")

    def snippet(t: Tenant, request: Request) -> dict:
        base = html.escape(base_url(request), quote=True)
        title = html.escape(f"Ask {t.name}", quote=True)
        return {"widget_html": (f'<script type="module" src="{base}/widget/atlas-assist.js"></script>\n'
                                f'<atlas-assist api-url="{base}" token-url="/atlas/token" title="{title}"></atlas-assist>'),
                "env_names": ["ATLAS_ASSIST_APP_ID", "ATLAS_ASSIST_PRIVATE_KEY", "ATLAS_ASSIST_URL"]}

    def must_get(app_id: str) -> Tenant:
        t = tenants.inner.get(app_id) if _SLUG.fullmatch(app_id) else None   # the admin sees the truth, not the cache
        if t is None:
            raise ApiError(404, "not_found", "App not found.")
        return t

    # ---- admin: register and manage apps (Supabase admin only) ----
    @app.get("/v1/admin/apps")
    def apps_list(c: Caller = Depends(admin_of)):
        limited(c, "admin_apps", s.documents_per_minute)
        counts = svc.store.org_counts()
        return [public(t, counts) for t in tenants.list()]

    @app.get("/v1/admin/apps/{app_id}")
    def apps_get(app_id: str, c: Caller = Depends(admin_of)):
        limited(c, "admin_apps", s.documents_per_minute)
        return public(must_get(app_id))

    @app.post("/v1/admin/apps", status_code=201)
    def apps_create(body: AppCreate, request: Request, c: Caller = Depends(admin_of)):
        limited(c, "admin_apps", s.documents_per_minute)
        name = body.name.strip()
        if not name:
            raise ApiError(422, "validation_error", "A name is required.")
        app_id = check_app_id(body.id.strip().lower() if body.id else slugify(name), s.org_id)
        origins = normalise_origins(body.origins)
        private_pem, public_pem, fingerprint = generate_keypair()
        t = Tenant(app_id, name, public_pem, fingerprint, origins, body.daily_questions, body.max_documents,
                   body.max_bytes, True, "", c.user_id, body.ai_model)
        if svc.store.org_counts().get(app_id, 0) > 0:          # leftovers of an old app with this id: a new key must start empty
            raise ApiError(409, "duplicate_app", "Documents with this id still exist. Choose another id.")
        if not tenants.create(t):
            raise ApiError(409, "duplicate_app", "An app with this id already exists.")
        audit(c, "app.create", app_id, request)
        created = must_get(app_id)
        # The private key is in THIS response only. It is not stored, logged or audited.
        return {"app": public(created), "private_key_pem": private_pem, "snippet": snippet(created, request)}

    @app.post("/v1/admin/apps/{app_id}/rotate-key")
    def apps_rotate(app_id: str, request: Request, c: Caller = Depends(admin_of)):
        limited(c, "admin_apps", s.documents_per_minute)
        must_get(app_id)
        private_pem, public_pem, fingerprint = generate_keypair()
        tenants.update(app_id, public_key_pem=public_pem, key_fingerprint=fingerprint)   # the old key stops working now
        audit(c, "app.rotate_key", app_id, request)
        return {"private_key_pem": private_pem, "key_fingerprint": fingerprint}

    @app.patch("/v1/admin/apps/{app_id}")
    def apps_patch(app_id: str, body: AppPatch, request: Request, c: Caller = Depends(admin_of)):
        limited(c, "admin_apps", s.documents_per_minute)
        must_get(app_id)
        fields = body.model_dump(exclude_none=True)
        if "name" in fields:
            fields["name"] = fields["name"].strip()
            if not fields["name"]:
                raise ApiError(422, "validation_error", "A name is required.")
        if "origins" in fields:
            fields["origins"] = normalise_origins(fields["origins"])
        t = tenants.update(app_id, **fields) if fields else must_get(app_id)
        if t is None:
            raise ApiError(404, "not_found", "App not found.")
        audit(c, "app.update", app_id, request)
        return public(t)

    @app.delete("/v1/admin/apps/{app_id}", status_code=204)
    def apps_delete(app_id: str, request: Request, c: Caller = Depends(admin_of)):
        limited(c, "admin_apps", s.documents_per_minute)
        must_get(app_id)
        tenants.delete(app_id)                 # the app is locked out first ...
        svc.store.delete_org(app_id)           # ... then its documents and chunks go
        audit(c, "app.delete", app_id, request)
        return Response(status_code=204)

    # ---- assist: what an app and its users call ----
    def authenticate(request: Request, need: str) -> tuple[Caller, Tenant]:
        ip = caller_ip(request)
        wait = failures.blocked(ip)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many failed sign-ins. Try again soon.",
                           headers={"Retry-After": str(int(wait) + 1)})
        try:
            c, t = verify_assist_token(request.headers.get("authorization"), tenants, need)
        except ApiError as exc:
            if exc.status == 401:
                failures.record(ip)
            raise
        origin = request.headers.get("origin")
        if origin and origin.strip().lower() not in t.origins:      # a browser from an origin the app did not list
            raise ApiError(403, "origin_not_allowed", "This origin is not allowed for this app.")
        request.state.log["user_id"] = c.user_id
        return c, t

    def ask_auth(request: Request) -> tuple[Caller, Tenant]:
        return authenticate(request, "ask")

    def ingest_auth(request: Request) -> tuple[Caller, Tenant]:
        return authenticate(request, "ingest")

    @app.get("/v1/assist/health")
    def assist_health():
        return {"ok": True}

    @app.post("/v1/assist/ask")
    def assist_ask(body: AssistAsk, request: Request, auth: tuple[Caller, Tenant] = Depends(ask_auth)):
        c, t = auth
        question = body.question.strip()
        if len(question) < 2:
            raise ApiError(422, "validation_error", "The question is too short.")
        wait = svc.limiter.hit(f"ask:{c.user_id}", s.ask_per_minute, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many questions. Try again soon.", headers={"Retry-After": str(int(wait) + 1)})
        document = None
        if body.document_id is not None:
            try:
                did = str(uuid.UUID(body.document_id))
            except ValueError:
                raise ApiError(404, "not_found", "Document not found.") from None
            document = svc.store.get(did)
            # "missing", "another app's", "flagged" and "not for your labels" are one and the same 404
            if document is None or not visible_to(document, AccessScope(c.departments, t.id)):
                raise ApiError(404, "not_found", "Document not found.")
        if not svc.daily.try_take(QUESTION_KEY + t.id, t.daily_questions):
            raise ApiError(429, "quota_exceeded", "This app has used its questions for today. Try again tomorrow.",
                           headers={"Retry-After": "3600"})
        # Off (the default): this app's passages never leave Atlas for a model provider; answers quote the documents.
        model, provider = (default_model, default_id) if t.ai_model else (None, None)
        out = pipeline.run(question, c, document, model=model, provider=provider)
        log_answer(request, question, out)
        return out.body(request.state.request_id)

    def external_of(raw: str) -> str:
        if not _EXTERNAL.fullmatch(raw):
            raise ApiError(422, "validation_error", "The document id must be 1 to 128 characters: letters, digits and . _ : -")
        return raw

    @app.put("/v1/assist/documents/{external_id}")
    def assist_put(external_id: str, body: AssistDoc, request: Request,
                   auth: tuple[Caller, Tenant] = Depends(ingest_auth)):
        c, t = auth
        ext = external_of(external_id)
        wait = svc.limiter.hit(f"assist-ingest:{t.id}", 120, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many requests. Try again soon.", headers={"Retry-After": str(int(wait) + 1)})
        title = body.title.strip()
        text = body.text.replace("\x00", "").strip()
        if not title or not text:
            raise ApiError(422, "validation_error", "A title and a text are required.")
        if body.visibility == "label":
            if not body.label or not _LABEL.fullmatch(body.label):
                raise ApiError(422, "validation_error", "A label (a to z, 0 to 9, - and _) is required for label visibility.")
            department, visibility = body.label, "department"
        else:
            department, visibility = "all", "org"            # tenant-wide: the whole tenant (org_id) may read it
        data = text.encode("utf-8")
        if len(data) > t.max_bytes:
            raise ApiError(413, "file_too_large", f"The text is larger than this app's limit of {t.max_bytes} bytes.")
        if not ingest_gate.acquire(blocking=False):
            raise ApiError(429, "busy", "Atlas is indexing other documents. Try again in a minute.", headers={"Retry-After": "30"})
        try:
            with stripes[hash(t.id) % len(stripes)]:
                existing = svc.store.find_external(t.id, ext)
                if (existing is not None and existing.sha256 == hashlib.sha256(data).hexdigest() and existing.status == "ready"
                        and existing.title == title and existing.visibility == visibility and existing.department == department):
                    return {"id": existing.id, "external_id": ext, "status": existing.status, "chunks": existing.chunk_count}
                if existing is None and svc.store.count_docs(t.id)[0] >= t.max_documents:
                    raise ApiError(413, "too_many_documents", f"This app can keep up to {t.max_documents} documents. Remove one first.")
                reasons = scan(title + "\n" + text)           # injection-like text is stored but flagged: never served
                chunks = chunk_pages([(None, text)], s.max_chunk_chars, s.chunk_overlap)
                if len(chunks) > s.max_chunks:
                    raise ApiError(413, "too_many_chunks", "This text is too long to index. Split it into smaller documents.")
                rec = new_record(title, department, visibility, [x for x, _ in chunks],
                                 sha256=hashlib.sha256(data).hexdigest(), filename=f"{ext}.txt"[:120], mime="text/plain",
                                 uploaded_by=c.user_id, status="flagged" if reasons else "ready", reasons=reasons,
                                 org_id=t.id, external_id=ext)
                if existing is not None:
                    rec.id = existing.id                       # same document, new content: its chunks are replaced
                try:
                    svc.store.add(rec)
                except Exception as exc:  # noqa: BLE001  another service copy inserted the same external id first
                    if type(exc).__name__ != "UniqueViolation":
                        raise
                    won = svc.store.find_external(t.id, ext)
                    if won is None:
                        raise
                    rec.id = won.id
                    svc.store.add(rec)
        finally:
            ingest_gate.release()
        svc.audit.write(actor=c.user_id, action="assist.document.put", document_id=rec.id,
                        request_id=request.state.request_id, detail=",".join(reasons) or None)
        request.state.log["outcome"] = "flagged" if reasons else "created"
        return {"id": rec.id, "external_id": ext, "status": rec.status, "chunks": rec.chunk_count}

    @app.delete("/v1/assist/documents/{external_id}", status_code=204)
    def assist_delete(external_id: str, request: Request, auth: tuple[Caller, Tenant] = Depends(ingest_auth)):
        c, t = auth
        ext = external_of(external_id)
        wait = svc.limiter.hit(f"assist-ingest:{t.id}", 120, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many requests. Try again soon.", headers={"Retry-After": str(int(wait) + 1)})
        doc = svc.store.find_external(t.id, ext)
        if doc is not None and doc.org_id == t.id:
            svc.store.delete(doc.id)
            svc.audit.write(actor=c.user_id, action="assist.document.delete", document_id=doc.id,
                            request_id=request.state.request_id)
        return Response(status_code=204)                       # silent when it is not there


def widget_bytes() -> bytes | None:
    """The widget file shipped with the service (a copy of widget/atlas-assist.js; a test keeps them equal)."""
    from pathlib import Path
    p = Path(__file__).with_name("static") / "atlas-assist.js"
    return p.read_bytes() if p.is_file() else None


__all__ = ["install", "AssistCors", "generate_keypair", "verify_assist_token", "widget_bytes"]
