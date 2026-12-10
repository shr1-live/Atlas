"""Auth, roles, error body, logs, headers, CORS, health, feedback."""
import json
import time

import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from atlas_ai.service.logs import REQUEST_LOG_FIELDS
from test_service_support import (AUD, ISS, LEAVE_Q, StaticKeyFetcher, env,  # noqa: F401
                                  make_env)

SECRET_Q = "zebra-unique-question-xyz about paid annual leave days for each employee?"


# ---------- tokens ----------
def test_no_token_401(env):
    r = env.client.post("/v1/ask", json={"question": LEAVE_Q})
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
    assert r.headers["www-authenticate"] == "Bearer"


def test_malformed_tokens_401(env):
    for h in ({"Authorization": "Bearer"}, {"Authorization": "Bearer abc.def.ghi"},
              {"Authorization": "Basic abc"}, {"Authorization": "Bearer " + "a" * 9000}):
        assert env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers=h).status_code == 401


@pytest.mark.threat


def test_expired_token_401(env):
    h = env.h(exp=int(time.time()) - 10)
    assert env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers=h).status_code == 401


@pytest.mark.threat


def test_bad_audience_401(env):
    h = env.h(aud="someone-else")
    assert env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers=h).status_code == 401


def test_bad_issuer_401(env):
    h = env.h(iss="https://evil.example/auth/v1")
    assert env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers=h).status_code == 401


def test_missing_exp_401(env):
    h = env.h(exp=None)
    assert env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers=h).status_code == 401


def test_wrong_signing_key_401(env):
    other = ec.generate_private_key(ec.SECP256R1())
    h = {"Authorization": "Bearer " + env.token(key=other)}
    assert env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers=h).status_code == 401


def test_hs256_token_rejected(env):
    tok = env.token(key="a-shared-secret-of-32-bytes-or-more!!", alg="HS256")
    r = env.client.post("/v1/ask", json={"question": LEAVE_Q}, headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 401


@pytest.mark.threat


def test_alg_none_rejected(env):
    """Valid issuer, audience, exp and sub: only the algorithm is wrong. The algorithm check
    alone must stop it, before any key is fetched."""
    import jwt as pyjwt

    class Spy:
        calls = 0

        def get_key(self, token):
            Spy.calls += 1
            return env.private_key.public_key()

    env.svc.auth._fetcher = Spy()
    now = int(time.time())
    tok = pyjwt.encode({"sub": "u-admin", "iss": ISS, "aud": AUD, "iat": now, "exp": now + 3600},
                       None, algorithm="none")
    assert pyjwt.get_unverified_header(tok)["alg"] == "none"
    r = env.client.get("/v1/documents", headers={"Authorization": f"Bearer {tok}"})
    assert r.status_code == 401 and Spy.calls == 0


def test_key_fetch_failure_401():
    e = make_env()
    e.svc.auth._fetcher = StaticKeyFetcher(None, fail=True)
    assert e.ask().status_code == 401


def test_unknown_and_disabled_users_403(env):
    r = env.client.get("/v1/documents", headers=env.h("u-off"))
    assert r.status_code == 403 and r.json()["error"]["code"] == "account_disabled"
    assert env.client.get("/v1/documents", headers=env.h("u-ghost")).status_code == 403


@pytest.mark.threat


def test_role_comes_from_lookup_not_token(env):
    h = env.h("u-eng", role="admin", user_role="admin", app_metadata={"role": "admin"},
              user_metadata={"role": "admin"})
    r = env.upload("x.txt", b"Hello world of policies.", sub="u-eng", **{})
    assert r.status_code == 403
    # sharing with the whole company is admin only: a token that claims admin must not unlock it
    r = env.client.post("/v1/documents", headers=h, files={"file": ("x.txt", b"hello")},
                        data={"department": "it", "visibility": "org"})
    assert r.status_code == 403
    # and the other way: a token that says employee does not demote a lookup admin
    h2 = env.h("u-admin", role="employee", app_metadata={"role": "employee"})
    r = env.client.post("/v1/documents", headers=h2, files={"file": ("x.txt", b"Hello policies world.")},
                        data={"department": "it", "visibility": "org"})
    assert r.status_code == 201


def test_role_change_in_lookup_takes_effect_immediately(env):
    from atlas_ai.service.auth import AccessRecord
    env.access.add(AccessRecord("u-eng", "admin", ("it",)))
    assert env.upload("x.txt", b"Hello policies world.", sub="u-eng").status_code == 201


# ---------- error body ----------
def test_error_body_shape(env):
    cases = [env.client.get("/v1/documents"),                                  # 401
             env.client.get("/v1/nothing", headers=env.h()),                   # 404 route
             env.client.post("/v1/ask", json={}, headers=env.h()),             # 422
             env.client.patch("/v1/documents/x", json={"action": "flag"}, headers=env.h()),  # 403 (admin only)
             env.client.put("/v1/ask", headers=env.h())]                       # 405
    assert [c.status_code for c in cases] == [401, 404, 422, 403, 405]
    for r in cases:
        e = r.json()["error"]
        assert set(e) >= {"code", "message", "request_id"} and set(e) <= {"code", "message", "request_id", "details"}
        assert e["request_id"] == r.headers["x-request-id"]
        assert isinstance(e["code"], str) and isinstance(e["message"], str)


def test_request_id_is_server_generated_and_client_id_is_echoed_separately(env):
    r = env.client.get("/health/live", headers={"X-Request-Id": "req-abcdef123"})
    assert r.headers["x-request-id"] != "req-abcdef123" and len(r.headers["x-request-id"]) == 16
    assert r.headers["x-client-request-id"] == "req-abcdef123"
    r = env.client.get("/health/live", headers={"X-Request-Id": "bad id\twith spaces"})
    assert len(r.headers["x-request-id"]) == 16 and "x-client-request-id" not in r.headers


def test_500_has_no_stack_trace(env):
    def boom(*a, **k):
        raise RuntimeError("secret-internal-detail /srv/app/store.py line 42")
    env.store.search = boom
    r = env.ask()
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "internal_error"
    for bad in ("Traceback", "secret-internal-detail", "store.py", "RuntimeError"):
        assert bad not in r.text
    assert r.headers["x-content-type-options"] == "nosniff"      # headers still applied
    row = env.svc.request_log.rows[-1]
    assert row["status"] == 500 and row["outcome"] == "error"


# ---------- logs ----------
@pytest.mark.threat
def test_request_log_has_no_text(env):
    env.ask(SECRET_Q)                       # refused: the marker words are not in any document
    r = env.ask()
    answer = r.json()["answer"]
    assert answer
    env.upload("cats.txt", b"Staff may keep a cat in the office on Fridays.")
    dump = json.dumps(list(env.svc.request_log.rows))
    assert "zebra-unique-question-xyz" not in dump and answer not in dump
    assert "paid annual leave" not in dump and "cat in the office" not in dump
    row = [x for x in env.svc.request_log.rows if x["route"] == "/v1/ask"][1]
    assert set(row) == set(REQUEST_LOG_FIELDS)
    assert row["user_id"] == "u-eng" and row["request_id"] == r.json()["request_id"]
    assert row["outcome"] == "answered" and row["question_chars"] == len(LEAVE_Q)
    assert row["status"] == 200 and row["latency_ms"] >= 0 and row["generator"] == "extractive"
    assert row["cited_document_ids"] == [r.json()["sources"][0]["document_id"]]


def test_failed_calls_are_logged_with_route_template(env):
    env.client.get(f"/v1/documents/{env.ids['salary-bands.md']}", headers=env.h("u-eng"))
    env.client.get("/v1/documents")
    rows = list(env.svc.request_log.rows)
    assert rows[0]["route"] == "/v1/documents/{doc_id}" and rows[0]["status"] == 404
    assert env.ids["salary-bands.md"] not in json.dumps(rows)
    assert rows[1]["user_id"] is None and rows[1]["status"] == 401


def test_audit_log_has_no_text(env):
    env.upload("cats.txt", b"Staff may keep a cat in the office on Fridays.")
    assert "cat in the office" not in json.dumps(env.svc.audit.rows)


# ---------- headers, cors, health ----------
def test_security_headers_on_every_response(env):
    for r in (env.client.get("/health/live"), env.client.get("/nope"), env.ask()):
        assert r.headers["x-content-type-options"] == "nosniff"
        assert r.headers["x-frame-options"] == "DENY"
        assert r.headers["referrer-policy"] == "no-referrer"
        assert "frame-ancestors 'none'" in r.headers["content-security-policy"]
        assert r.headers["cache-control"] == "no-store"
        assert "max-age" in r.headers["strict-transport-security"]


def test_cors_only_configured_origin(env):
    ok = env.client.get("/health/live", headers={"Origin": "http://localhost:5173"})
    assert ok.headers["access-control-allow-origin"] == "http://localhost:5173"
    bad = env.client.get("/health/live", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in bad.headers
    pre = env.client.options("/v1/ask", headers={"Origin": "https://evil.example",
                                                 "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in pre.headers
    pre = env.client.options("/v1/ask", headers={"Origin": "http://localhost:5173",
                                                 "Access-Control-Request-Method": "POST",
                                                 "Access-Control-Request-Headers": "authorization"})
    assert pre.status_code == 200 and pre.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_health_routes(env):
    assert env.client.get("/health/live").json() == {"status": "ok"}
    r = env.client.get("/health/ready")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_health_ready_503_when_check_fails():
    def down():
        raise ConnectionError("db down")
    e = make_env(ready_check=down)
    r = e.client.get("/health/ready")
    assert r.status_code == 503 and "db down" not in r.text
    assert e.client.get("/health/live").status_code == 200     # live never depends on the db


def test_docs_and_openapi_are_off(env):
    for p in ("/docs", "/redoc", "/openapi.json"):
        assert env.client.get(p).status_code == 404


# ---------- feedback ----------
def test_feedback_thumbs_for_own_request(env):
    rid = env.ask().json()["request_id"]
    r = env.client.post("/v1/feedback", json={"request_id": rid, "helpful": True}, headers=env.h())
    assert r.status_code == 204
    assert env.svc.feedback.rows == {("u-eng", rid): True}
    env.client.post("/v1/feedback", json={"request_id": rid, "helpful": False}, headers=env.h())
    assert env.svc.feedback.rows == {("u-eng", rid): False}


def test_feedback_rejects_text_unknown_and_foreign_requests(env):
    rid = env.ask().json()["request_id"]
    r = env.client.post("/v1/feedback", json={"request_id": rid, "helpful": True, "comment": "hi"},
                        headers=env.h())
    assert r.status_code == 422
    r = env.client.post("/v1/feedback", json={"request_id": "doesnotexist1", "helpful": True},
                        headers=env.h())
    assert r.status_code == 404
    r = env.client.post("/v1/feedback", json={"request_id": rid, "helpful": True}, headers=env.h("u-hr"))
    assert r.status_code == 404
    assert env.client.post("/v1/feedback", json={"request_id": rid, "helpful": True}).status_code == 401
