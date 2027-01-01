"""Local entry point: uvicorn --factory atlas_ai.service.main:create_app_from_env

The model (build_models): ATLAS_LLM=claude|gemini|ollama|llamacpp|none chooses (Ollama, a local model, only with
ATLAS_LLM=ollama or OLLAMA_MODEL set; OLLAMA_URL default http://127.0.0.1:11434, loopback only unless
OLLAMA_ALLOW_REMOTE=1; OLLAMA_TIMEOUT_S, OLLAMA_MAX_OUTPUT_TOKENS, OLLAMA_RETRIES); when it is unset, Claude if
ANTHROPIC_API_KEY is set (ClaudeModel: ANTHROPIC_MODEL, default claude-haiku-5-5, ANTHROPIC_MAX_OUTPUT_TOKENS,
ANTHROPIC_TIMEOUT_S, ANTHROPIC_RETRIES, ANTHROPIC_BREAKER_FAILURES, ANTHROPIC_EFFORT), else Gemini if
GEMINI_API_KEY is set (GEMINI_MODEL, GEMINI_MAX_OUTPUT_TOKENS, GEMINI_TIMEOUT_S, GEMINI_RETRIES,
GEMINI_BREAKER_FAILURES), else no model: the extractive answer path. Keys are never logged.
With ATLAS_BACKUP=1 and both Claude and Gemini set up, the other one answers while the default cannot (llm/backup.py).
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
import logging
import os

from .logs import AuditLog, FeedbackStore, PgAuditLog, PgFeedbackStore
from . import monitoring
from .app import Services, create_app
from .auth import AccessRecord, Authenticator, FakeUserAccess, JwksKeyFetcher, UserAccess
from .config import Settings
from .core_access import CoreUserAccess
from .security import PgBackend, SecurityWatch
from .seed import load_seed
from ..llm import ClaudeModel, GeminiModel, LlamaCppModel, Model, OllamaModel, with_backup
from .gaps import MemoryGapStore
from .limits import DailyCounter, InMemoryDailyCounter
from .stats import MemoryStatsLog, PgStatsLog
from .store import InMemoryStore, KnowledgeStore
from .tenants import CachedTenants, InMemoryTenantStore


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


def build_models(env=None) -> tuple[dict[str, Model], str | None]:
    """Every configured provider (id -> model) and the default id (None = extractive).
    ATLAS_LLM (claude, gemini, ollama or none) picks the default; unset means Claude when ANTHROPIC_API_KEY
    is set, else Gemini when GEMINI_API_KEY is set, else none. Ollama is never picked silently: only with
    ATLAS_LLM=ollama or OLLAMA_MODEL set (then it is available per request). ATLAS_LLM=none turns every
    model off. A provider named in ATLAS_LLM that is not configured stops start-up (fail closed)."""
    env = os.environ if env is None else env
    choice = env.get("ATLAS_LLM", "").strip().lower()
    if choice not in ("", "claude", "gemini", "ollama", "llamacpp", "none"):
        raise RuntimeError("ATLAS_LLM must be claude, gemini, ollama, llamacpp or none.")
    if choice == "none":
        return {}, None
    # A malformed variable only stops start-up when it belongs to the chosen provider (ATLAS_LLM), or when
    # nothing is chosen (every provider is then a candidate for the default). Others are skipped, with a warning.
    found: dict[str, Model | None] = {}
    for pid, make in (("claude", ClaudeModel.from_env), ("gemini", GeminiModel.from_env), ("ollama", OllamaModel.from_env),
                      ("llamacpp", LlamaCppModel.from_env)):
        try:
            found[pid] = make(env)
        except Exception as e:   # noqa: BLE001 ModelError, ValueError, RuntimeError from from_env
            if choice and choice != pid:
                logging.getLogger("atlas_ai.service").warning("provider %s ignored: its settings are not valid", pid)
                found[pid] = None
            elif pid in ("ollama", "llamacpp"):
                raise RuntimeError(f"{'Ollama' if pid == 'ollama' else 'llama.cpp'} setting rejected: {e}") from None
            else:
                raise
    models: dict[str, Model] = {k: v for k, v in found.items() if v is not None}
    if choice:
        if choice not in models:
            need = {"claude": "ANTHROPIC_API_KEY", "gemini": "GEMINI_API_KEY", "ollama": "OLLAMA_MODEL", "llamacpp": "LLAMACPP_MODEL"}[choice]
            raise RuntimeError(f"ATLAS_LLM={choice} needs {need}.")
        return models, choice
    default = "claude" if "claude" in models else "gemini" if "gemini" in models else None
    return models, default


def build_model(env=None) -> Model | None:
    """The default answer model from env (see build_models)."""
    models, default = build_models(env)
    return models.get(default) if default else None


def build_store(s: Settings) -> tuple[KnowledgeStore, DailyCounter]:
    """In-memory fake (default) or Postgres + pgvector (ATLAS_STORE=pg, URL from ATLAS_DB_URL)."""
    if s.store_backend == "pg":
        from .store_pg import PgDailyCounter, PgStore   # lazy: the default needs no database driver
        reranker = None
        if s.rerank:
            from .store_embed import CrossReranker
            reranker = CrossReranker()
        store = PgStore(s.db_url, batch_size=s.embed_batch, reranker=reranker)
        return store, PgDailyCounter(pool=store.pool)
    return InMemoryStore(), InMemoryDailyCounter()


def build_stats_log(s: Settings, store):
    """ai.request_log in Postgres when the store is Postgres, else the in-memory log (resets on restart)."""
    if s.store_backend == "pg":
        return PgStatsLog(store.pool)   # shares the store's connection pool
    return MemoryStatsLog()


def build_runs(s: Settings, store):
    """Checkpoints of the topic workflow: ai.workflow_runs (sql/010) in Postgres, else in memory."""
    from .workflow import MemoryRunStore, PgRunStore
    return PgRunStore(store.pool) if s.store_backend == "pg" else MemoryRunStore()


def build_tasks(s: Settings, store):
    """Each person's own to-do list: ai.tasks (sql/011) in Postgres, else in memory."""
    from .tasks import MemoryTaskStore, PgTaskStore
    return PgTaskStore(store.pool) if s.store_backend == "pg" else MemoryTaskStore()


def build_rows(s: Settings, store):
    """Team tasks and Quality: the tables of sql/012 in Postgres, else in memory."""
    from .rows import MemoryRows, PgRows
    return PgRows(store.pool) if s.store_backend == "pg" else MemoryRows()


def build_people(s: Settings, dev_users_path: str | None):
    """The colleagues of a person: from Core, or the same dev file as build_access ("name" and "manager" are optional there)."""
    from .people import CorePeople, FakePeople
    if s.access_source == "core":
        return CorePeople(s.core_url)
    if not dev_users_path:
        return FakePeople()
    with open(dev_users_path, encoding="utf-8") as f:
        return FakePeople({u["user_id"]: (u.get("name", u["user_id"]), u.get("active", True), u.get("manager")) for u in json.load(f)})


def build_gaps(s: Settings, store):
    """Questions people asked to have covered: ai.knowledge_gaps (sql/005) in Postgres, else in memory."""
    if s.store_backend == "pg":
        from .gaps import PgGapStore
        return PgGapStore(store.pool)
    return MemoryGapStore()


def build_security(s: Settings, store) -> SecurityWatch:
    """Security counts and blocked addresses: Postgres (sql/006), else in memory (a restart loses them)."""
    if s.store_backend == "pg":
        if PgBackend.ready(store.pool):
            watch = SecurityWatch(PgBackend(store.pool))
            watch.refresh()                  # the blocks are known before the first request
            return watch
        logging.getLogger("atlas_ai.service").warning("sql/006_security.sql has not been run: security events are kept in memory only")
    return SecurityWatch()


def build_audit(s: Settings, store) -> tuple[AuditLog, FeedbackStore]:
    """Admin actions and answer votes: Postgres (sql/007), else in memory (a restart loses them)."""
    if s.store_backend == "pg":
        if PgAuditLog.ready(store.pool):
            return PgAuditLog(store.pool), PgFeedbackStore(store.pool)
        logging.getLogger("atlas_ai.service").warning("sql/007_audit.sql has not been run: admin actions and votes are kept in memory only")
    return AuditLog(), FeedbackStore()


def build_tenants(s: Settings, store) -> CachedTenants:
    """The registry of apps that use Atlas: ai.tenants in Postgres (sql/003), else the in-memory fake (resets on restart)."""
    if s.store_backend == "pg":
        from .tenants import PgTenantStore
        return CachedTenants(PgTenantStore(store.pool))
    return CachedTenants(InMemoryTenantStore())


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
    models, default_provider = build_models()
    audit, feedback = build_audit(s, store)
    svc = Services(settings=s, audit=audit, feedback=feedback, auth=Authenticator(JwksKeyFetcher(s.jwks_url), access,
                                                  s.jwt_issuer, s.jwt_audience), store=store, daily=daily, stats_log=build_stats_log(s, store), tenants=build_tenants(s, store), gaps=build_gaps(s, store), runs=build_runs(s, store), security=build_security(s, store),
                   # None: extractive. Without ATLAS_BACKUP=1 the default model stays alone, so no text goes to a second provider
                   model=with_backup(models, default_provider) if os.environ.get("ATLAS_BACKUP", "").strip() == "1" else models.get(default_provider or ""),
                   tasks=build_tasks(s, store), rows=build_rows(s, store), people=build_people(s, os.environ.get("ATLAS_DEV_USERS")),
                   providers=models, default_provider=default_provider,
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
