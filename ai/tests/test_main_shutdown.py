"""Review finding 9: the database pools are closed when the service stops (no database needed: the store is a stand-in)."""
from fastapi.testclient import TestClient

from atlas_ai.service import main
from atlas_ai.service.limits import InMemoryDailyCounter
from atlas_ai.service.store import InMemoryStore


class _ClosingStore(InMemoryStore):
    closed = 0

    def close(self):
        type(self).closed += 1


class _ClosingCounter(InMemoryDailyCounter):
    closed = 0

    def close(self):
        type(self).closed += 1


def test_shutdown_closes_the_store_and_the_counter(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWKS_URL", "https://example.invalid/jwks.json")
    monkeypatch.setenv("ATLAS_ACCESS_SOURCE", "dev")
    monkeypatch.delenv("ATLAS_CORE_URL", raising=False)
    monkeypatch.setattr(main, "build_store", lambda s: (_ClosingStore(), _ClosingCounter()))
    app = main.create_app_from_env()
    assert (_ClosingStore.closed, _ClosingCounter.closed) == (0, 0)
    with TestClient(app):
        assert (_ClosingStore.closed, _ClosingCounter.closed) == (0, 0)
    assert (_ClosingStore.closed, _ClosingCounter.closed) == (1, 1)


def _env(monkeypatch):
    monkeypatch.setenv("SUPABASE_JWKS_URL", "https://example.invalid/jwks.json")
    monkeypatch.setenv("ATLAS_ACCESS_SOURCE", "dev")
    monkeypatch.delenv("ATLAS_CORE_URL", raising=False)


def _model_of(monkeypatch):
    seen = []
    real = main.create_app
    monkeypatch.setattr(main, "create_app", lambda svc: (seen.append(svc), real(svc))[1])
    main.create_app_from_env()
    return seen[-1].model


def test_no_key_builds_no_model_and_key_builds_gemini(monkeypatch):
    from atlas_ai.llm import GeminiModel
    _env(monkeypatch)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert _model_of(monkeypatch) is None
    monkeypatch.setenv("GEMINI_API_KEY", "test-key-not-real")
    m = _model_of(monkeypatch)
    assert isinstance(m, GeminiModel) and m.name
