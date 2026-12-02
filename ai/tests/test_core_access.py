"""D-11: role and departments from Core's /me, with the dev JSON file as a configured fallback.

A local fake Core serves the REAL /me shape (MeDto in contracts/atlas-api.openapi.json). No network.
"""
import json
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from atlas_ai.service import Services, create_app
from atlas_ai.service.auth import Authenticator, FakeUserAccess
from atlas_ai.service.config import Settings
from atlas_ai.service.core_access import CoreUserAccess
from atlas_ai.service.errors import ApiError
from atlas_ai.service.main import build_access
from atlas_ai.service.seed import CORPUS
from atlas_ai.service.store import InMemoryStore

from test_service_support import AUD, ISS, ORIGIN, StaticKeyFetcher

ROOT = Path(__file__).resolve().parents[2]
EVA = "11111111-1111-4111-8111-111111111111"


def me(uid=EVA, role="employee", slugs=("engineering",)):
    return {"id": uid, "display_name": "Eva Example", "email": "eva@example.com", "role": role,
            "departments": [{"id": "d-" + s, "slug": s, "name": s.title()} for s in slugs], "manager": None}


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.server.seen.append((self.path, self.headers.get("Authorization")))
        status, payload = self.server.reply
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture
def core():
    srv = HTTPServer(("127.0.0.1", 0), Handler)
    srv.seen, srv.reply = [], (200, me())
    t = Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv
    srv.shutdown()
    srv.server_close()
    t.join()


def access(srv, **kw):
    return CoreUserAccess(f"http://127.0.0.1:{srv.server_port}/api/v1", **kw)


def test_lookup_reads_role_and_departments_from_the_real_me_shape(core):
    core.reply = (200, me(role="manager", slugs=("engineering", "sales")))
    rec = access(core).lookup_with_token(EVA, "tok-1")
    assert (rec.user_id, rec.role, rec.departments, rec.active) == (EVA, "manager", ("engineering", "sales"), True)
    assert core.seen == [("/api/v1/me", "Bearer tok-1")]


def test_good_answers_are_cached_briefly_and_bad_ones_are_not(core):
    now = [100.0]
    a = access(core, ttl_s=30, clock=lambda: now[0])
    a.lookup_with_token(EVA, "tok-1")
    a.lookup_with_token(EVA, "tok-1")
    assert len(core.seen) == 1
    now[0] += 31
    a.lookup_with_token(EVA, "tok-1")
    assert len(core.seen) == 2
    a.lookup_with_token(EVA, "tok-2")  # another token is another cache entry
    assert len(core.seen) == 3
    core.reply = (403, {"error": {}})
    assert a.lookup_with_token(EVA, "tok-3") is None
    assert a.lookup_with_token(EVA, "tok-3") is None
    assert len(core.seen) == 5  # refusals are asked again, not remembered


@pytest.mark.parametrize("status", [401, 403, 404])
def test_core_refusing_the_token_means_no_access(core, status):
    core.reply = (status, {"error": {"code": "x"}})
    assert access(core).lookup_with_token(EVA, "tok") is None


@pytest.mark.parametrize("status", [500, 502, 503])
def test_core_failing_is_503_never_a_guess(core, status):
    core.reply = (status, {})
    with pytest.raises(ApiError) as e:
        access(core).lookup_with_token(EVA, "tok")
    assert e.value.status == 503 and e.value.code == "core_unavailable"


def test_unreachable_core_is_503():
    with pytest.raises(ApiError) as e:
        CoreUserAccess("http://127.0.0.1:9/api/v1", timeout_s=1).lookup_with_token(EVA, "tok")
    assert e.value.status == 503


@pytest.mark.parametrize("payload", [
    me(uid="someone-else"), {"id": EVA}, [], me(slugs=("Bad Slug!",)),
    {**me(), "role": 5}, {**me(), "departments": "engineering"},
])
def test_a_reply_that_is_not_this_person_or_not_the_shape_is_503(core, payload):
    core.reply = (200, payload)
    with pytest.raises(ApiError) as e:
        access(core).lookup_with_token(EVA, "tok")
    assert e.value.status == 503


def test_rejects_plain_http_to_a_remote_host():
    with pytest.raises(ValueError):
        CoreUserAccess("http://example.com/api/v1")
    CoreUserAccess("https://core.example.com/api/v1")


def app_with(access_impl, key):
    svc = Services(settings=Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN),
                   auth=Authenticator(StaticKeyFetcher(key.public_key()), access_impl, ISS, AUD),
                   store=InMemoryStore())
    return TestClient(create_app(svc))


def token(key, sub=EVA):
    now = int(time.time())
    return jwt.encode({"sub": sub, "iss": ISS, "aud": AUD, "iat": now, "exp": now + 3600}, key, algorithm="ES256")


def test_the_service_uses_core_for_the_callers_departments(core):
    key = ec.generate_private_key(ec.SECP256R1())
    client = app_with(access(core), key)
    # An admin in Core can list documents and see flagged ones; an employee cannot upload.
    core.reply = (200, me(role="employee", slugs=("engineering",)))
    h = {"Authorization": "Bearer " + token(key)}
    up = client.post("/v1/documents", headers=h, files={"file": ("a.md", b"hello there world", "text/markdown")},
                     data={"department": "hr"})
    assert up.status_code == 403
    assert core.seen[-1] == ("/api/v1/me", h["Authorization"])  # Core got the caller's own token


def test_the_service_refuses_a_person_core_refuses(core):
    key = ec.generate_private_key(ec.SECP256R1())
    client = app_with(access(core), key)
    core.reply = (403, {"error": {"code": "account_disabled"}})
    r = client.get("/v1/documents", headers={"Authorization": "Bearer " + token(key)})
    assert r.status_code == 403 and r.json()["error"]["code"] == "account_disabled"


def test_a_core_outage_is_503_on_the_service_not_a_fake_sign_in(core):
    key = ec.generate_private_key(ec.SECP256R1())
    client = app_with(access(core), key)
    core.reply = (500, {})
    r = client.get("/v1/documents", headers={"Authorization": "Bearer " + token(key)})
    assert r.status_code == 503 and r.json()["error"]["code"] == "core_unavailable"


def test_a_bad_token_never_reaches_core(core):
    key = ec.generate_private_key(ec.SECP256R1())
    client = app_with(access(core), key)
    other = ec.generate_private_key(ec.SECP256R1())
    assert client.get("/v1/documents", headers={"Authorization": "Bearer " + token(other)}).status_code == 401
    assert client.get("/v1/documents").status_code == 401
    assert client.get("/v1/documents", headers={"Authorization": "Bearer garbage"}).status_code == 401
    assert core.seen == []


# ---- the config switch: core or the dev file ----
def test_switch_defaults_to_core_when_a_core_url_is_set_else_dev(monkeypatch):
    for k in ("ATLAS_CORE_URL", "ATLAS_ACCESS_SOURCE"):
        monkeypatch.delenv(k, raising=False)
    assert Settings.from_env().access_source == "dev"
    monkeypatch.setenv("ATLAS_CORE_URL", "http://127.0.0.1:5080/api/v1")
    s = Settings.from_env()
    assert (s.access_source, s.core_url) == ("core", "http://127.0.0.1:5080/api/v1")
    monkeypatch.setenv("ATLAS_ACCESS_SOURCE", "dev")
    assert Settings.from_env().access_source == "dev"
    monkeypatch.setenv("ATLAS_ACCESS_SOURCE", "bogus")
    with pytest.raises(RuntimeError):
        Settings.from_env()


def test_build_access_core_mode_uses_core_and_ignores_the_dev_file(tmp_path):
    f = tmp_path / "users.json"
    f.write_text(json.dumps([{"user_id": "u1", "role": "admin", "departments": ["hr"]}]), "utf-8")
    a = build_access(Settings(access_source="core", core_url="http://127.0.0.1:5080/api/v1"), str(f))
    assert isinstance(a, CoreUserAccess)


def test_build_access_core_mode_without_a_url_fails_at_start():
    with pytest.raises(RuntimeError):
        build_access(Settings(access_source="core"), None)


def test_build_access_dev_mode_reads_the_dev_file(tmp_path):
    f = tmp_path / "users.json"
    f.write_text(json.dumps([{"user_id": "u1", "role": "admin", "departments": ["hr"]},
                             {"user_id": "u2", "role": "employee", "departments": ["sales"], "active": False}]),
                 "utf-8")
    a = build_access(Settings(access_source="dev"), str(f))
    assert isinstance(a, FakeUserAccess)
    assert a.lookup("u1").role == "admin" and a.lookup("u2").active is False and a.lookup("nobody") is None
    assert build_access(Settings(access_source="dev"), None).lookup("u1") is None


def test_the_dev_file_mode_still_authenticates_without_calling_core(tmp_path):
    key = ec.generate_private_key(ec.SECP256R1())
    client = app_with(build_access(Settings(access_source="dev"), None), key)
    r = client.get("/v1/documents", headers={"Authorization": "Bearer " + token(key)})
    assert r.status_code == 403 and r.json()["error"]["code"] == "account_disabled"  # unknown person


# ---- the seed corpus uses Core's departments ----
def test_seed_corpus_departments_exist_in_core():
    core_depts = {d["name"].lower() for d in json.loads((ROOT / "api/Atlas.Api/Seed/departments.json").read_text("utf-8"))}
    used = {dept for _title, dept, _vis in CORPUS.values()}
    assert used <= core_depts, used - core_depts
    assert not used & {"finance", "it"}
