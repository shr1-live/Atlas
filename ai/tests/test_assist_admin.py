"""Admin API for apps (P5-2): auth, validation, the private key is shown once and never stored or logged."""
import logging

import pytest
from assist_util import ORIGIN_A, bearer, new_env, register, sign
from test_service_support import ISS, AUD, ORIGIN, Settings


def test_non_admin_and_anonymous_cannot_use_admin_apps():
    env = new_env()
    assert env.client.get("/v1/admin/apps", headers=env.h("u-eng")).status_code == 403
    assert env.client.post("/v1/admin/apps", headers=env.h("u-mgr"), json={"name": "X app"}).status_code == 403
    assert env.client.get("/v1/admin/apps").status_code == 401
    # an app token is not a Supabase sign-in
    tid, key, _ = register(env)
    assert env.client.get("/v1/admin/apps", headers=bearer(sign(key, tid))).status_code == 401


def test_create_returns_key_once_and_stores_only_public_key(caplog):
    env = new_env()
    caplog.set_level(logging.DEBUG)
    r = env.client.post("/v1/admin/apps", headers=env.h("u-admin"), json={"name": "Talent Pool", "origins": [ORIGIN_A]})
    assert r.status_code == 201
    j = r.json()
    assert j["private_key_pem"].startswith("-----BEGIN PRIVATE KEY-----")
    app = j["app"]
    assert app["id"] == "talent-pool" and app["enabled"] is True
    assert app["daily_questions"] == 200 and app["max_documents"] == 500
    assert app["key_fingerprint"].startswith("SHA256:") and app["documents"] == 0 and app["questions_today"] == 0
    assert "<atlas-assist" in j["snippet"]["widget_html"] and "api-url=" in j["snippet"]["widget_html"]
    assert "ATLAS_ASSIST_PRIVATE_KEY" in j["snippet"]["env_names"]
    body = j["private_key_pem"].replace("\n", "")
    marker = body[40:100]
    # not in the stored tenant, the list, the single get, the audit rows, nor any log line
    stored = env.svc.tenants.inner.get("talent-pool")
    assert "PUBLIC KEY" in stored.public_key_pem and "PRIVATE" not in stored.public_key_pem
    for text in (env.client.get("/v1/admin/apps", headers=env.h("u-admin")).text,
                 env.client.get("/v1/admin/apps/talent-pool", headers=env.h("u-admin")).text,
                 str(env.svc.audit.rows), caplog.text, str(env.svc.request_log.rows)):
        assert "PRIVATE KEY" not in text and marker not in text
    assert any(r["action"] == "app.create" for r in env.svc.audit.rows)


def test_snippet_uses_public_url_setting():
    env = new_env(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, public_url="https://atlas.example.org"))
    _, _, j = register(env)
    assert 'api-url="https://atlas.example.org"' in j["snippet"]["widget_html"]
    assert 'src="https://atlas.example.org/widget/atlas-assist.js"' in j["snippet"]["widget_html"]


def test_snippet_escapes_the_name():
    env = new_env()
    _, _, j = register(env, name='A "quoted" <b>app')
    assert '<b>' not in j["snippet"]["widget_html"]


def test_duplicate_is_409_reserved_is_400():
    env = new_env()
    register(env, name="Talent Pool")
    assert env.client.post("/v1/admin/apps", headers=env.h("u-admin"), json={"name": "Talent Pool"}).status_code == 409
    for bad in ("single-org", "atlas", "atlas-two"):
        r = env.client.post("/v1/admin/apps", headers=env.h("u-admin"), json={"name": "Whatever", "id": bad})
        assert r.status_code == 400 and r.json()["error"]["code"] == "reserved_id", bad
    # the service's own org id is reserved too
    env2 = new_env(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, org_id="acme-co"))
    assert env2.client.post("/v1/admin/apps", headers=env2.h("u-admin"), json={"name": "Acme Co"}).status_code == 400


@pytest.mark.parametrize("body", [
    {"name": ""}, {"name": "x" * 81}, {"name": "ok app", "id": "A"}, {"name": "ok app", "id": "bad id!"},
    {"name": "ok app", "origins": ["http://example.com"]}, {"name": "ok app", "origins": ["https://x.example.com/path"]},
    {"name": "ok app", "origins": ["https://*.example.com"]}, {"name": "ok app", "origins": ["javascript:alert(1)"]},
    {"name": "ok app", "origins": [f"https://h{i}.example.com" for i in range(11)]},
    {"name": "ok app", "daily_questions": 0}, {"name": "ok app", "daily_questions": 1_000_000},
    {"name": "ok app", "max_documents": 0}, {"name": "ok app", "max_bytes": 10}, {"name": "ok app", "extra": 1},
    {"name": "!!!"},
])
def test_create_validation(body):
    env = new_env()
    r = env.client.post("/v1/admin/apps", headers=env.h("u-admin"), json=body)
    assert r.status_code in (400, 422), (body, r.status_code)


def test_localhost_http_origin_is_allowed():
    env = new_env()
    _, _, j = register(env, origins=["http://localhost:4200/", "HTTPS://Talent.Example.com"])
    assert j["app"]["origins"] == ["http://localhost:4200", "https://talent.example.com"]


def test_list_get_patch_delete():
    env = new_env()
    register(env, name="Alpha App")
    register(env, name="Beta App", origins=[])
    rows = env.client.get("/v1/admin/apps", headers=env.h("u-admin")).json()
    assert [r["id"] for r in rows] == ["alpha-app", "beta-app"]
    assert set(rows[0]) == {"id", "name", "origins", "daily_questions", "max_documents", "max_bytes", "enabled", "ai_model",
                            "created_at", "key_fingerprint", "documents", "questions_today"}
    r = env.client.patch("/v1/admin/apps/alpha-app", headers=env.h("u-admin"),
                         json={"enabled": False, "daily_questions": 5, "name": "Alpha 2", "origins": [ORIGIN_A]})
    assert r.status_code == 200 and r.json()["enabled"] is False and r.json()["daily_questions"] == 5
    assert env.client.patch("/v1/admin/apps/alpha-app", headers=env.h("u-admin"), json={"daily_questions": 0}).status_code == 422
    assert env.client.patch("/v1/admin/apps/alpha-app", headers=env.h("u-admin"), json={"id": "zzz"}).status_code == 422
    assert env.client.patch("/v1/admin/apps/nope-app", headers=env.h("u-admin"), json={"enabled": True}).status_code == 404
    assert env.client.delete("/v1/admin/apps/alpha-app", headers=env.h("u-admin")).status_code == 204
    assert env.client.get("/v1/admin/apps/alpha-app", headers=env.h("u-admin")).status_code == 404
    assert env.client.delete("/v1/admin/apps/alpha-app", headers=env.h("u-admin")).status_code == 404


def test_rotate_key_stops_the_old_key_at_once():
    env = new_env()
    tid, old, j = register(env)
    old_fp = j["app"]["key_fingerprint"]
    assert env.client.post("/v1/assist/ask", json={"question": "hello there"}, headers=bearer(sign(old, tid))).status_code == 200
    r = env.client.post(f"/v1/admin/apps/{tid}/rotate-key", headers=env.h("u-admin"))
    assert r.status_code == 200
    new = r.json()["private_key_pem"]
    assert new != old and r.json()["key_fingerprint"] != old_fp
    assert env.client.post("/v1/assist/ask", json={"question": "hello there"}, headers=bearer(sign(old, tid))).status_code == 401
    assert env.client.post("/v1/assist/ask", json={"question": "hello there"}, headers=bearer(sign(new, tid))).status_code == 200
    assert env.client.post(f"/v1/admin/apps/{tid}/rotate-key", headers=env.h("u-eng")).status_code == 403
    assert "PRIVATE KEY" not in str(env.svc.audit.rows)


def test_admin_documents_routes_do_not_see_an_apps_documents():
    from assist_util import FACT_A, put_doc
    env = new_env()
    tid, key, _ = register(env)
    doc = put_doc(env, tid, key, "d1", FACT_A).json()
    assert env.client.get("/v1/documents", headers=env.h("u-admin")).json() == []
    for call in (lambda: env.client.get(f"/v1/documents/{doc['id']}", headers=env.h("u-admin")),
                 lambda: env.client.delete(f"/v1/documents/{doc['id']}", headers=env.h("u-admin")),
                 lambda: env.client.patch(f"/v1/documents/{doc['id']}", headers=env.h("u-admin"), json={"action": "flag"})):
        assert call().status_code == 404
    assert env.client.get("/v1/admin/stats", headers=env.h("u-admin")).json()["documents"]["total"] == 0
    assert env.client.get("/v1/admin/apps", headers=env.h("u-admin")).json()[0]["documents"] == 1


@pytest.mark.parametrize("value", ["http://atlas.example.org", "ftp://x.example.org", "https://atlas.example.org/path", "javascript:alert(1)", "https://user@atlas.example.org"])
def test_public_url_setting_rejects_unsafe_values(monkeypatch, value):
    monkeypatch.setenv("ATLAS_PUBLIC_URL", value)
    with pytest.raises(RuntimeError):
        Settings.from_env()


def test_public_url_setting_accepts_https_and_localhost(monkeypatch):
    monkeypatch.setenv("ATLAS_PUBLIC_URL", "https://atlas.example.org/")
    assert Settings.from_env().public_url == "https://atlas.example.org"
    monkeypatch.setenv("ATLAS_PUBLIC_URL", "http://localhost:8000")
    assert Settings.from_env().public_url == "http://localhost:8000"
    monkeypatch.delenv("ATLAS_PUBLIC_URL")
    assert Settings.from_env().public_url == ""


def test_stale_read_cannot_refill_the_cache_after_a_disable():
    from atlas_ai.service.tenants import CachedTenants, InMemoryTenantStore, Tenant
    inner = InMemoryTenantStore()
    inner.create(Tenant("app-x", "X", "PEM", "fp"))
    cache = CachedTenants(inner)
    real_get = inner.get

    def racing_get(tid):
        out = real_get(tid)                       # the reader has the old (enabled) row in hand ...
        cache.update(tid, enabled=False)          # ... when the admin disables the app
        return out
    inner.get = racing_get
    assert cache.get("app-x").enabled is True     # this one caller saw the old row
    inner.get = real_get
    assert cache.get("app-x").enabled is False    # but it was not cached
