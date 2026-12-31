"""Settings. Defaults follow the master plan (D-030, D-037, D-053)."""
from __future__ import annotations

import math
import os
from dataclasses import dataclass, field
from urllib.parse import urlsplit


def _number(name: str, raw, kind, low, high):
    """Parse a numeric setting. Fail closed: nan, inf, wrong type or out of range stops start-up.

    A nan ATLAS_MIN_SCORE would make `best < min_score` always false and switch the evidence gate off.
    The value itself is never put in the message.
    """
    try:
        value = kind(raw)
    except (TypeError, ValueError):
        raise RuntimeError(f"{name} must be a number.") from None
    if (kind is float and not math.isfinite(value)) or not (low <= value <= high):
        raise RuntimeError(f"{name} must be a number from {low} to {high}.")
    return value


def _long_key(name: str, raw: str) -> str:
    key = raw.strip()
    if key and len(key) < 32:
        raise RuntimeError(f"{name} must have 32 characters or more.")
    return key


def _teams_url(name: str, raw: str) -> str:
    """Only Microsoft's own addresses, so a wrong value cannot send messages somewhere else."""
    url = raw.strip()
    try:
        u = urlsplit(url)
        ok = not url or (u.scheme == "https" and not u.username and u.port in (None, 443)
                         and (u.hostname or "").endswith((".logic.azure.com", ".api.powerplatform.com", ".webhook.office.com")))
    except ValueError:
        ok = False
    if not ok:
        raise RuntimeError(f"{name} must be the https address that Teams Workflows shows.")
    return url


def _base64_secret(name: str, raw: str) -> str:
    """Checked at start-up: a broken token would otherwise refuse every message with no hint. The value is never shown."""
    import base64
    raw = raw.strip()
    try:
        ok = not raw or len(base64.b64decode(raw, validate=True)) >= 16
    except ValueError:
        ok = False
    if not ok:
        raise RuntimeError(f"{name} is not the token that Teams showed (it must be base64).")
    return raw


def _public_url(raw: str) -> str:
    """The public address for snippets: https, or http on localhost. Anything else stops start-up (it would end up in a page)."""
    raw = raw.strip().rstrip("/")
    if not raw:
        return ""
    from urllib.parse import urlsplit
    u = urlsplit(raw)
    local = (u.hostname or "") in ("localhost", "127.0.0.1")
    if not u.hostname or u.path or u.query or u.fragment or u.username or not (u.scheme == "https" or (u.scheme == "http" and local)):
        raise RuntimeError("ATLAS_PUBLIC_URL must be an https address (or http on localhost) without a path.")
    return raw


@dataclass(frozen=True)
class Settings:
    jwt_issuer: str = "https://example.supabase.co/auth/v1"
    jwt_audience: str = "authenticated"
    jwks_url: str = ""
    web_origin: str = "http://localhost:5173"
    min_score: float = 0.60          # D-053 evidence gate
    soft_min_score: float = 0.50     # ATLAS_SOFT_MIN_SCORE: between this and min_score only a checked MODEL answer may be shown
    deeper_search: bool = False      # ATLAS_DEEPER_SEARCH: when the first search finds too little, the model words it again (on from env)
    keep_answers: bool = False       # ATLAS_KEEP_ANSWERS: the same question over the same passages is not paid twice (on from env; in memory only)
    second_check: bool = False       # ATLAS_SECOND_CHECK: when two answer engines are set, the other one checks each answer (on from env)
    rerank: bool = False             # ATLAS_RERANK=1: a second small model orders the passages (about 105 MB more memory)
    ocr: bool = False                # ATLAS_OCR=1: read scanned PDF pages with tesseract (both programs must be installed)
    ocr_max_pages: int = 10          # ATLAS_OCR_MAX_PAGES
    ocr_timeout_s: float = 180.0     # for all pages of one file together
    mcp_http: bool = False           # ATLAS_MCP=1: POST /mcp for signed-in people (read only)
    slack_signing_secret: str = field(default="", repr=False)   # ATLAS_SLACK_SIGNING_SECRET; empty = the route does not exist
    teams_token: str = field(default="", repr=False)            # ATLAS_TEAMS_TOKEN (base64, shown by Teams once); empty = no route
    fixer_key: str = field(default="", repr=False)              # ATLAS_FIXER_KEY (32+ characters); empty = no fixes from chat
    fix_users: frozenset[str] = frozenset()                     # ATLAS_FIX_USERS: chat ids like teams-... or slack-..., comma list
    teams_post_url: str = field(default="", repr=False)         # ATLAS_TEAMS_POST_URL: the channel's Workflows address, for "done" messages
    chat_daily_questions: int = 200  # ATLAS_CHAT_DAILY_QUESTIONS: Slack and Teams together, per day
    top_k: int = 3                   # D-053 (max 10)
    ask_per_minute: int = 10         # D-037
    daily_model_answers: int = 50    # per person and day. It was 3: one morning of use ended it, and every later answer was only quoted
    model_timeout_s: float = 8.0     # D-040
    max_file_bytes: int = 2_000_000  # D-030: txt, md and docx
    max_pdf_bytes: int = 10_000_000  # ATLAS_MAX_PDF_BYTES: a pdf may be larger (W5C-2)
    max_body_bytes: int = 11_000_000  # D-030: must stay above max_pdf_bytes (multipart overhead); from_env keeps it so
    max_chars: int = 2_000_000       # ATLAS_MAX_CHARS: clean text per document
    max_parallel_ingests: int = 2    # ATLAS_MAX_PARALLEL_INGESTS: uploads being indexed at the same moment; more get 429 busy
    max_chunks: int = 600            # ATLAS_MAX_CHUNKS: more chunks than this is a 413 (about 80 pages; embedding is slow on a free CPU, see docs/evidence/w5-hardening.md)
    chunk_overlap: int = 60          # ATLAS_CHUNK_OVERLAP: characters repeated at the start of the next chunk
    embed_batch: int = 32            # ATLAS_EMBED_BATCH: texts embedded and inserted per batch (flat memory)
    max_json_body_bytes: int = 16_384
    max_docx_entries: int = 500
    max_docx_unpacked: int = 20_000_000
    max_pdf_pages: int = 300
    extract_timeout_s: float = 20.0
    max_chunk_chars: int = 800
    env: str = "development"         # ATLAS_ENV; "production" makes CORS fail fast
    proxy_hops: int = 0              # ATLAS_PROXY_HOPS: which X-Forwarded-For entry, counted from the end, is the person. 0 = not checked yet: the last one, and blocking is off
    trusted_proxy: bool = False      # ATLAS_TRUSTED_PROXY=1: client IP from X-Forwarded-For
    auth_failures_per_minute: int = 20   # failed sign-ins per client IP, checked before auth
    feedback_per_minute: int = 30
    documents_per_minute: int = 60
    core_url: str = ""               # ATLAS_CORE_URL: Core root incl. /api/v1 (https, or http on localhost)
    access_source: str = "dev"       # ATLAS_ACCESS_SOURCE: "core" (GET /me) or "dev" (ATLAS_DEV_USERS file)
    store_backend: str = "memory"    # ATLAS_STORE: "memory" (fake, default) or "pg" (Postgres + pgvector, B-142)
    db_url: str = field(default="", repr=False)   # ATLAS_DB_URL, from env only; never printed
    org_id: str = "single-org"       # ATLAS_ORG_ID: the one organisation this service serves (Core's /me has no org id yet)
    public_url: str = ""             # ATLAS_PUBLIC_URL: this service's public address, used in the snippet for a new app (https, or http on localhost)

    @staticmethod
    def from_env() -> "Settings":
        e = os.environ
        d = Settings()
        on_render = e.get("RENDER", "") == "true"   # Render sets this itself on every service
        env = e.get("ATLAS_ENV", "production" if on_render else d.env).strip().lower()
        supabase = e.get("SUPABASE_URL", "").strip().rstrip("/")   # one address gives the issuer and the key list
        issuer = e.get("SUPABASE_JWT_ISSUER", f"{supabase}/auth/v1" if supabase else d.jwt_issuer)
        jwks = e.get("SUPABASE_JWKS_URL", f"{supabase}/auth/v1/.well-known/jwks.json" if supabase else d.jwks_url)
        origin = e.get("ATLAS_WEB_ORIGIN", "")
        if not origin and env != "production":
            origin = d.web_origin  # local dev default; production must set it (create_app checks)
        core_url = e.get("ATLAS_CORE_URL", "").strip()
        source = e.get("ATLAS_ACCESS_SOURCE", "").strip().lower() or ("core" if core_url else "dev")
        if source not in ("core", "dev"):
            raise RuntimeError("ATLAS_ACCESS_SOURCE must be core or dev.")
        db_url = e.get("ATLAS_DB_URL", "").strip()
        backend = e.get("ATLAS_STORE", "").strip().lower() or ("pg" if db_url else "memory")
        if backend not in ("memory", "pg"):
            raise RuntimeError("ATLAS_STORE must be memory or pg.")
        if backend == "pg" and not db_url:
            raise RuntimeError("ATLAS_STORE=pg needs ATLAS_DB_URL (Postgres with pgvector).")
        pdf_bytes = _number("ATLAS_MAX_PDF_BYTES", e.get("ATLAS_MAX_PDF_BYTES", d.max_pdf_bytes), int, 1_000, 50_000_000)
        return Settings(
            max_pdf_bytes=pdf_bytes,
            max_body_bytes=max(d.max_body_bytes, pdf_bytes + 1_000_000),   # the body cap always covers the file cap
            max_chars=_number("ATLAS_MAX_CHARS", e.get("ATLAS_MAX_CHARS", d.max_chars), int, 1_000, 20_000_000),
            max_parallel_ingests=_number("ATLAS_MAX_PARALLEL_INGESTS", e.get("ATLAS_MAX_PARALLEL_INGESTS", d.max_parallel_ingests), int, 1, 16),
            max_chunks=_number("ATLAS_MAX_CHUNKS", e.get("ATLAS_MAX_CHUNKS", d.max_chunks), int, 1, 100_000),
            chunk_overlap=_number("ATLAS_CHUNK_OVERLAP", e.get("ATLAS_CHUNK_OVERLAP", d.chunk_overlap), int, 0, 400),
            embed_batch=_number("ATLAS_EMBED_BATCH", e.get("ATLAS_EMBED_BATCH", d.embed_batch), int, 1, 256),
            store_backend=backend,
            db_url=db_url,
            org_id=e.get("ATLAS_ORG_ID", "").strip() or d.org_id,
            public_url=_public_url(e.get("ATLAS_PUBLIC_URL", "")),
            core_url=core_url,
            access_source=source,
            jwt_issuer=issuer,
            jwt_audience=e.get("SUPABASE_JWT_AUDIENCE", d.jwt_audience),
            jwks_url=jwks,
            web_origin=origin,
            env=env,
            proxy_hops=_number("ATLAS_PROXY_HOPS", e.get("ATLAS_PROXY_HOPS", 0), int, 0, 10),
            trusted_proxy=e.get("ATLAS_TRUSTED_PROXY", "1" if on_render else "") == "1",
            min_score=_number("ATLAS_MIN_SCORE", e.get("ATLAS_MIN_SCORE", d.min_score), float, 0.0, 1.0),
            soft_min_score=_number("ATLAS_SOFT_MIN_SCORE", e.get("ATLAS_SOFT_MIN_SCORE", d.soft_min_score), float, 0.0, 1.0),
            deeper_search=e.get("ATLAS_DEEPER_SEARCH", "1").strip() == "1",
            keep_answers=e.get("ATLAS_KEEP_ANSWERS", "1").strip() == "1",
            second_check=e.get("ATLAS_SECOND_CHECK", "1").strip() == "1",
            rerank=e.get("ATLAS_RERANK", "").strip() == "1",
            ocr=e.get("ATLAS_OCR", "").strip() == "1",
            ocr_max_pages=_number("ATLAS_OCR_MAX_PAGES", e.get("ATLAS_OCR_MAX_PAGES", d.ocr_max_pages), int, 1, 100),
            mcp_http=e.get("ATLAS_MCP", "").strip() == "1",
            slack_signing_secret=e.get("ATLAS_SLACK_SIGNING_SECRET", "").strip(),
            teams_token=_base64_secret("ATLAS_TEAMS_TOKEN", e.get("ATLAS_TEAMS_TOKEN", "")),
            fixer_key=_long_key("ATLAS_FIXER_KEY", e.get("ATLAS_FIXER_KEY", "")),
            fix_users=frozenset(x.strip() for x in e.get("ATLAS_FIX_USERS", "").split(",") if x.strip()),
            teams_post_url=_teams_url("ATLAS_TEAMS_POST_URL", e.get("ATLAS_TEAMS_POST_URL", "")),
            chat_daily_questions=_number("ATLAS_CHAT_DAILY_QUESTIONS",
                                         e.get("ATLAS_CHAT_DAILY_QUESTIONS", d.chat_daily_questions), int, 0, 100_000),
            daily_model_answers=_number("ATLAS_DAILY_MODEL_ANSWERS",
                                        e.get("ATLAS_DAILY_MODEL_ANSWERS", d.daily_model_answers), int, 0, 100_000),
            # A local model (Ollama) on a laptop needs more than the 8 s cloud default: ATLAS_MODEL_TIMEOUT_S.
            model_timeout_s=_number("ATLAS_MODEL_TIMEOUT_S",
                                    e.get("ATLAS_MODEL_TIMEOUT_S", d.model_timeout_s), float, 1.0, 600.0),
        )
