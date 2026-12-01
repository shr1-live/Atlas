"""Put the ai/ folder on sys.path so `atlas_ai` imports without PYTHONPATH (CI runs from root)."""
import sys
from pathlib import Path

AI_DIR = str(Path(__file__).resolve().parents[1])
if AI_DIR not in sys.path:
    sys.path.insert(0, AI_DIR)


def pytest_configure(config):
    config.addinivalue_line("markers", "threat: named threat-suite test (docs/evidence/threat-suite.md)")
    config.addinivalue_line("markers", "pg: runs against a scratch Postgres (slow, 10+ minutes for the whole suite); off by default, enable with ATLAS_TEST_PG=1 or -m pg")


# ---- B-142: run the service tests against BOTH stores (in-memory fake and Postgres + pgvector) ----
import atexit
import importlib.util
import os
import tempfile

import pytest

_PG_DEPS = ("pgserver", "psycopg", "psycopg_pool", "pgvector", "fastembed", "numpy")
_PG = {"server": None, "store": None, "embedder": None, "error": None}
_PARAM_MODULES = ("test_service_", "test_leave_draft_route")


def pg_available() -> bool:
    return all(importlib.util.find_spec(m) is not None for m in _PG_DEPS)


def pg_embedder():
    """One real bge-small embedder per run (D-051); skip when the model cannot load (offline)."""
    if _PG["embedder"] is None:
        from atlas_ai.service.store_embed import BgeEmbedder
        _PG["embedder"] = BgeEmbedder()
    return _PG["embedder"]


def pg_url() -> str:
    """A scratch Postgres with pgvector started by pgserver (same way as ai/vector_lab/tests)."""
    if _PG["server"] is None:
        import pgserver
        _PG["server"] = pgserver.get_server(tempfile.mkdtemp(prefix="atlas_pg_"), cleanup_mode="stop")
        atexit.register(lambda: _PG["server"].cleanup())
        from atlas_ai.service.store_pg import apply_schema   # the owner step: the service itself runs no DDL
        apply_schema(_PG["server"].get_uri())
    return _PG["server"].get_uri()


def pg_store():
    """The shared PgStore, emptied on every call (each test starts from nothing)."""
    if not pg_available():
        pytest.skip("pgserver, psycopg, pgvector or fastembed not installed")
    if _PG["store"] is None:
        from atlas_ai.service.store_pg import PgStore
        _PG["store"] = PgStore(pg_url(), pg_embedder())
    _PG["store"].__dict__.pop("search", None)   # a test may have patched store.search on this shared object
    _PG["store"].clear()
    return _PG["store"]


def pytest_generate_tests(metafunc):
    if "store_backend" in metafunc.fixturenames and metafunc.module.__name__.startswith(_PARAM_MODULES):
        metafunc.parametrize("store_backend", ["memory", pytest.param("pg", marks=pytest.mark.pg)], indirect=True)


@pytest.fixture(autouse=True)
def store_backend(request, monkeypatch):
    backend = getattr(request, "param", "memory")
    if backend == "pg" and not (os.environ.get("ATLAS_TEST_PG") == "1" or "pg" in (request.config.getoption("-m") or "")):
        pytest.skip("Postgres variants are off by default: set ATLAS_TEST_PG=1 or run with -m pg")
    if backend == "pg" and not pg_available():
        pytest.skip("Postgres test dependencies not installed")
    monkeypatch.setenv("ATLAS_TEST_STORE", backend)
    return backend
