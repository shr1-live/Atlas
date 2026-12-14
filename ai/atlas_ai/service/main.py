"""Local entry point: uvicorn --factory atlas_ai.service.main:create_app_from_env

Uses the extractive answer path unless GEMINI_API_KEY is set (then GeminiModel from env: GEMINI_MODEL,
GEMINI_MAX_OUTPUT_TOKENS, GEMINI_TIMEOUT_S, GEMINI_RETRIES, GEMINI_BREAKER_FAILURES; never logged).
Uses the in-memory store (or Postgres + pgvector with ATLAS_STORE=pg and ATLAS_DB_URL) seeded with the synthetic corpus and the extractive answer path.
The JWKS comes from SUPABASE_JWKS_URL. Role and departments come from Core (GET /me with the
caller's token) when ATLAS_ACCESS_SOURCE=core, which is the default when ATLAS_CORE_URL is set.
Otherwise (ATLAS_ACCESS_SOURCE=dev) a dev stand-in is read from the JSON file named in
ATLAS_DEV_USERS (synthetic users only).
"""
from __future__ import annotations

import contextlib
import json
import os

from .app import Services, create_app
from .auth import AccessRecord, Authenticator, FakeUserAccess, JwksKeyFetcher, UserAccess
from .config import Settings
from .core_access import CoreUserAccess
from .seed import load_seed
from ..llm import GeminiModel
from .limits import DailyCounter, InMemoryDailyCounter
from .stats import MemoryStatsLog, PgStatsLog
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


def build_store(s: Settings) -> tuple[KnowledgeStore, DailyCounter]:
    """In-memory fake (default) or Postgres + pgvector (ATLAS_STORE=pg, URL from ATLAS_DB_URL)."""
    if s.store_backend == "pg":
        from .store_pg import PgDailyCounter, PgStore   # lazy: the default needs no database driver
        store = PgStore(s.db_url, batch_size=s.embed_batch)
        return store, PgDailyCounter(pool=store.pool)
    return InMemoryStore(), InMemoryDailyCounter()


def build_stats_log(s: Settings, store):
    """ai.request_log in Postgres when the store is Postgres, else the in-memory log (resets on restart)."""
    if s.store_backend == "pg":
        return PgStatsLog(store.pool)   # shares the store's connection pool
    return MemoryStatsLog()


def create_app_from_env():
    s = Settings.from_env()
    if not s.jwks_url:
        raise RuntimeError("Set SUPABASE_JWKS_URL (public JWKS address).")
    access = build_access(s, os.environ.get("ATLAS_DEV_USERS"))
    store, daily = build_store(s)
    # The fake store is always seeded. A real database is seeded (once, when empty) only with ATLAS_SEED=1.
    if s.store_backend == "memory" or (os.environ.get("ATLAS_SEED") == "1" and not store.list_all()):
        load_seed(store, org_id=s.org_id)
    svc = Services(settings=s, auth=Authenticator(JwksKeyFetcher(s.jwks_url), access,
                                                  s.jwt_issuer, s.jwt_audience), store=store, daily=daily, stats_log=build_stats_log(s, store),
                   model=GeminiModel.from_env(),  # None without GEMINI_API_KEY: behaves as before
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
