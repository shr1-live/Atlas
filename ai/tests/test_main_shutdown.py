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
