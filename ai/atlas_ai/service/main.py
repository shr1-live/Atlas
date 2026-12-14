"""Local entry point: uvicorn --factory atlas_ai.service.main:create_app_from_env

The model (build_model): ATLAS_LLM=claude|gemini|none chooses; when it is unset, Claude if
ANTHROPIC_API_KEY is set (ClaudeModel: ANTHROPIC_MODEL, default claude-haiku-5-5, ANTHROPIC_MAX_OUTPUT_TOKENS,
ANTHROPIC_TIMEOUT_S, ANTHROPIC_RETRIES, ANTHROPIC_BREAKER_FAILURES, ANTHROPIC_EFFORT), else Gemini if
GEMINI_API_KEY is set (GEMINI_MODEL, GEMINI_MAX_OUTPUT_TOKENS, GEMINI_TIMEOUT_S, GEMINI_RETRIES,
GEMINI_BREAKER_FAILURES), else no model: the extractive answer path. Keys are never logged.
Uses the in-memory store (or Postgres + pgvector with ATLAS_STORE=pg and ATLAS_DB_URL) seeded with the synthetic corpus and the extractive answer path.
The JWKS comes from SUPABASE_JWKS_URL. Role and departments come from Core (GET /me with the
caller's token) when ATLAS_ACCESS_SOURCE=core, which is the default when ATLAS_CORE_URL is set.
Otherwise (ATLAS_ACCESS_SOURCE=dev) a dev stand-in is read from the JSON file named in
ATLAS_DEV_USERS (synthetic users only).
Error tracking (Sentry) starts only when SENTRY_DSN is set; see service/monitoring.py for what is scrubbed.
"""
from __future__ import annotations

import contextlib
import json
import os

from . import monitoring
from .app import Services, create_app
from .auth import AccessRecord, Authenticator, FakeUserAccess, JwksKeyFetcher, UserAccess
from .config import Settings
from .core_access import CoreUserAccess
from .seed import load_seed
from ..llm import ClaudeModel, GeminiModel, Model
from .limits import DailyCounter, InMemoryDailyCounter
from .store import InMemoryStore, KnowledgeStore


def build_access(s: Settings, dev_users_path: str | None) -> UserAccess:
    """Core (GET /me) or the dev JSON file, chosen by settings. No silent mix of the two."""
    if s.access_source == "core":
        if not s.core_url:
            raise RuntimeError("ATLAS_ACCESS_SOURCE=core needs ATLAS_CORE_URL (Core root with /api/v1).")
        return CoreUserAccess(s.core_url)
    access = FakeUserAccess()
    if dev_users_path:
        with open(dev_users_path, encoding="utf-8") as f:
            for u in json.load(f):
                access.add(AccessRecord(u["user_id"], u["role"], tuple(u["departments"]),
                                        u.get("active", True)))
    return access


def build_model(env=None) -> Model | None:
    """The answer model from env. ATLAS_LLM (claude, gemini or none) overrides; unset means Claude when
    ANTHROPIC_API_KEY is set, else Gemini when GEMINI_API_KEY is set, else none (extractive).
    A provider named in ATLAS_LLM without its key stops start-up (fail closed, nothing silent)."""
    env = os.environ if env is None else env
    choice = env.get("ATLAS_LLM", "").strip().lower()
    if choice not in ("", "claude", "gemini", "none"):
        raise RuntimeError("ATLAS_LLM must be claude, gemini or none.")
    if choice == "none":
        return None
    if choice in ("", "claude"):
        model = ClaudeModel.from_env(env)
        if model is not None or choice == "claude":
            if model is None:
                raise RuntimeError("ATLAS_LLM=claude needs ANTHROPIC_API_KEY.")
            return model
    model = GeminiModel.from_env(env)
    if model is None and choice == "gemini":
        raise RuntimeError("ATLAS_LLM=gemini needs GEMINI_API_KEY.")
    return model


def build_store(s: Settings) -> tuple[KnowledgeStore, DailyCounter]:
    """In-memory fake (default) or Postgres + pgvector (ATLAS_STORE=pg, URL from ATLAS_DB_URL)."""
    if s.store_backend == "pg":
        from .store_pg import PgDailyCounter, PgStore   # lazy: the default needs no database driver
        store = PgStore(s.db_url)
        return store, PgDailyCounter(pool=store.pool)
    return InMemoryStore(), InMemoryDailyCounter()


def create_app_from_env():
    monitoring.init_from_env()   # error tracking only when SENTRY_DSN is set; nothing happens without it
    s = Settings.from_env()
    if not s.jwks_url:
        raise RuntimeError("Set SUPABASE_JWKS_URL (public JWKS address).")
    access = build_access(s, os.environ.get("ATLAS_DEV_USERS"))
    store, daily = build_store(s)
    # The fake store is always seeded. A real database is seeded (once, when empty) only with ATLAS_SEED=1.
    if s.store_backend == "memory" or (os.environ.get("ATLAS_SEED") == "1" and not store.list_all()):
        load_seed(store, org_id=s.org_id)
    svc = Services(settings=s, auth=Authenticator(JwksKeyFetcher(s.jwks_url), access,
                                                  s.jwt_issuer, s.jwt_audience), store=store, daily=daily,
                   model=build_model(),  # None without a key: the extractive path, as before
                   ready_check=(lambda: {"db": "ok" if store.ping() else "down"})
                   if s.store_backend == "pg" else (lambda: {"db": "fake"}))
    app = create_app(svc)
    # Close the database pools when the service stops (no-op for the in-memory fake). Starlette 1.x has no add_event_handler,
    # so the existing lifespan is wrapped.
    inner = app.router.lifespan_context

    @contextlib.asynccontextmanager
    async def lifespan(a):
        try:
            async with inner(a):
                yield
        finally:
            for closer in (getattr(store, "close", None), getattr(daily, "close", None)):
                if closer is not None:
                    closer()
    app.router.lifespan_context = lifespan
    return app
