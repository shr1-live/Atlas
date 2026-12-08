"""Fewer host settings: one SUPABASE_URL, Render's own RENDER=true and a database address pick the safe defaults."""
import pytest

from atlas_ai.service.config import Settings

KEYS = ("SUPABASE_URL", "SUPABASE_JWT_ISSUER", "SUPABASE_JWKS_URL", "RENDER", "ATLAS_ENV", "ATLAS_TRUSTED_PROXY",
        "ATLAS_STORE", "ATLAS_DB_URL", "ATLAS_CORE_URL", "ATLAS_ACCESS_SOURCE", "ATLAS_WEB_ORIGIN")


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    for k in KEYS:
        monkeypatch.delenv(k, raising=False)


def test_supabase_url_gives_issuer_and_keys(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co/")
    s = Settings.from_env()
    assert s.jwt_issuer == "https://abc.supabase.co/auth/v1"
    assert s.jwks_url == "https://abc.supabase.co/auth/v1/.well-known/jwks.json"


def test_explicit_issuer_wins(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://abc.supabase.co")
    monkeypatch.setenv("SUPABASE_JWT_ISSUER", "https://other/auth/v1")
    assert Settings.from_env().jwt_issuer == "https://other/auth/v1"


def test_render_turns_on_production_and_proxy(monkeypatch):
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("ATLAS_WEB_ORIGIN", "https://web.example.com")
    s = Settings.from_env()
    assert s.env == "production" and s.trusted_proxy is True


def test_not_on_render_stays_safe():
    s = Settings.from_env()
    assert s.env == "development" and s.trusted_proxy is False and s.store_backend == "memory"


def test_db_url_picks_postgres(monkeypatch):
    monkeypatch.setenv("ATLAS_DB_URL", "postgresql://u:p@h/db")
    assert Settings.from_env().store_backend == "pg"
