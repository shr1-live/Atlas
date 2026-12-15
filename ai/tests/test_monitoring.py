"""Error tracking (Sentry): off without SENTRY_DSN, and nothing private leaves the service when on."""
import json
import subprocess
import uuid

import pytest

from atlas_ai.service import extract, monitoring
from atlas_ai.service.config import Settings
from test_service_support import LEAVE_Q, make_env

SECRET_Q = "zebra-secret-question about paid annual leave days for each employee?"


@pytest.fixture(autouse=True)
def _off_after():
    yield
    monitoring.reset_for_tests()


# ---------- off by default ----------
@pytest.mark.parametrize("env", [{}, {"SENTRY_DSN": ""}, {"SENTRY_DSN": "   "}])
def test_nothing_starts_without_a_dsn(env, monkeypatch):
    import sentry_sdk

    def never(*a, **k):
        raise AssertionError("Sentry must not be called without a DSN")
    monkeypatch.setattr(sentry_sdk, "init", never)
    monkeypatch.setattr(sentry_sdk, "capture_exception", never)
    monkeypatch.setattr(sentry_sdk, "capture_message", never)
    assert monitoring.init_from_env(env) is False
    assert monitoring.enabled() is False
    monitoring.capture_exception(RuntimeError("x"), request_id="r1", route="/v1/ask")
    monitoring.capture_server_error(503, request_id="r1", route="/v1/ask")
    assert not sentry_sdk.get_client().is_active()


def test_app_errors_still_work_without_a_dsn():
    e = make_env()
    e.store.search = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom"))
    r = e.ask()
    assert r.status_code == 500 and r.json()["error"]["code"] == "internal_error"
    assert monitoring.enabled() is False


# ---------- the scrubber ----------
def test_scrubber_drops_headers_cookies_bodies_query_and_text():
    event = {
        "request": {"method": "POST", "url": "https://ai.example.com/v1/ask?q=secret-q#token=abc",
                    "query_string": "q=secret-q", "headers": {"Authorization": "Bearer tok-123",
                                                             "Cookie": "sb=cookie-1"},
                    "cookies": {"sb": "cookie-1"}, "data": {"question": SECRET_Q},
                    "env": {"REMOTE_ADDR": "10.0.0.1"}},
        "breadcrumbs": {"values": [{"message": SECRET_Q}]},
        "user": {"id": "u-1", "email": "a@example.com", "ip_address": "10.0.0.1"},
        "extra": {"question": SECRET_Q},
        "server_name": "srv-1",
        "contexts": {"runtime": {"name": "CPython"}, "response": {"data": "answer text"}},
        "exception": {"values": [{"type": "RuntimeError", "value": "detail " + SECRET_Q,
                                  "stacktrace": {"frames": [{"function": "ask",
                                                             "vars": {"question": SECRET_Q}}]}}]},
        "threads": {"values": [{"stacktrace": {"frames": [{"vars": {"token": "tok-123"}}]}}]},
        "logentry": {"message": "unhandled error type=%s", "params": [SECRET_Q], "formatted": SECRET_Q},
        "tags": {"request_id": "abc123", "route": "/v1/ask"},
    }
    out = monitoring.scrub_event(event)
    text = json.dumps(out)
    for bad in ("tok-123", "cookie-1", "secret-q", SECRET_Q, "token=abc", "a@example.com", "10.0.0.1",
                "answer text", "srv-1", "Authorization", "Cookie"):
        assert bad not in text, bad
    assert out["request"] == {"method": "POST", "url": "https://ai.example.com/v1/ask"}
    assert out["exception"]["values"][0]["type"] == "RuntimeError"
    assert out["contexts"] == {"runtime": {"name": "CPython"}}
    assert out["tags"] == {"request_id": "abc123", "route": "/v1/ask"}


def test_scrubber_tolerates_missing_parts():
    assert monitoring.scrub_event({}) == {}
    assert monitoring.scrub_event({"request": {"url": None}})["request"] == {}


# ---------- end to end, with a recording transport (no network) ----------
def _recording_init():
    import sentry_sdk
    from sentry_sdk.transport import Transport

    events = []

    class Recorder(Transport):
        def capture_envelope(self, envelope):
            for item in envelope.items:
                if item.type == "event":
                    events.append(item.payload.json)

    ok = monitoring.init_from_env({"SENTRY_DSN": "https://public@o0.ingest.sentry.io/0",
                                   "RENDER": "true", "RENDER_GIT_COMMIT": "abc1234"},
                                  transport=Recorder)
    assert ok and monitoring.enabled()
    opts = sentry_sdk.get_client().options
    assert opts["send_default_pii"] is False and opts["max_request_body_size"] == "never"
    assert opts["include_local_variables"] is False and opts["traces_sample_rate"] is None
    assert opts["environment"] == "production" and opts["release"] == "abc1234"
    return sentry_sdk, events


def test_unhandled_error_is_reported_without_private_data():
    sdk, events = _recording_init()
    e = make_env()
    # Random values: Sentry also sends source lines of this file, so a literal here would match itself.
    cookie, query, detail = (uuid.uuid4().hex for _ in range(3))
    question = f"{uuid.uuid4().hex} how many annual leave days do I have?"

    def boom(*a, **k):
        raise RuntimeError("internal detail " + detail)
    e.store.search = boom
    h = {**e.h(), "Cookie": "sb-session=" + cookie}
    r = e.client.post("/v1/ask?debug=" + query, json={"question": question}, headers=h)
    assert r.status_code == 500
    sdk.flush()
    assert len(events) == 1
    ev = events[0]
    text = json.dumps(ev)
    token = h["Authorization"].split()[1]
    for bad in (token, cookie, query, question, detail):
        assert bad not in text, bad
    assert "headers" not in ev["request"] and "cookies" not in ev["request"] and "data" not in ev["request"]
    assert ev["tags"]["request_id"] == r.headers["x-request-id"]
    assert ev["tags"]["route"] == "/v1/ask"
    assert ev["exception"]["values"][-1]["type"] == "RuntimeError"
    assert "breadcrumbs" not in ev or not ev["breadcrumbs"].get("values")


def test_typed_5xx_is_reported_once_and_4xx_is_not():
    sdk, events = _recording_init()
    e = make_env()
    assert e.client.post("/v1/ask", json={"question": LEAVE_Q}).status_code == 401
    sdk.flush()
    assert events == []
    from atlas_ai.service.errors import ApiError

    def busy(*a, **k):
        raise ApiError(503, "unavailable", "Busy.")
    e.store.search = busy
    r = e.ask()
    assert r.status_code == 503
    sdk.flush()
    assert len(events) == 1 and events[0]["tags"]["status"] == "503"


def test_environment_defaults_to_development_off_render():
    assert monitoring._environment({}) == "development"
    assert monitoring._environment({"RENDER": "true"}) == "production"
    assert monitoring._environment({"SENTRY_ENVIRONMENT": "staging", "RENDER": "true"}) == "staging"


# ---------- the extraction worker never gets the DSN ----------
def test_extract_worker_env_has_no_sentry_dsn(monkeypatch):
    monkeypatch.setenv("SENTRY_DSN", "https://public@o0.ingest.sentry.io/0")
    seen = {}

    def fake_run(args, **kw):
        seen["env"] = kw["env"]
        return subprocess.CompletedProcess(args, 0, stdout=b'{"text": "hello"}', stderr=b"")
    monkeypatch.setattr(extract.subprocess, "run", fake_run)
    try:
        extract._run_worker("pdf", b"%PDF-1.4", Settings())
    except Exception:
        pass   # only the environment passed to the worker matters here
    assert "env" in seen
    assert not any(k.startswith("SENTRY") for k in seen["env"])
    assert set(seen["env"]) <= {"PATH", "SYSTEMROOT"}
