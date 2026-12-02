# DRAFT, NOT DEPLOYED, NOT RUN ON A HOST. Tests deploy/smoke.py against a local stub HTTP server only.
import importlib.util
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest


def load():
    path = Path(__file__).resolve().parents[2] / "deploy" / "smoke.py"
    spec = importlib.util.spec_from_file_location("deploy_smoke", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


GOOD_TOKEN = "stub-good-token"


def make_handler(ready_status=200, open_me=False):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, code, obj):
            raw = json.dumps(obj).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def _authed(self):
            return self.headers.get("Authorization") == "Bearer " + GOOD_TOKEN

        def do_GET(self):
            if self.path == "/health/live":
                self._send(200, {"status": "ok"})
            elif self.path == "/health/ready":
                self._send(ready_status, {"status": "ok" if ready_status == 200 else "down"})
            elif self.path == "/api/v1/me":
                if open_me or self._authed():
                    self._send(200, {"role": "employee"})
                else:
                    self._send(401, {"error": {"code": "unauthorized"}})
            else:
                self._send(404, {})

        def do_POST(self):
            n = int(self.headers.get("Content-Length", 0))
            self.rfile.read(n)
            if self.path == "/v1/ask":
                if self._authed():
                    self._send(200, {"refused": True, "answer": None})
                else:
                    self._send(401, {"error": {"code": "unauthorized"}})
            else:
                self._send(404, {})
    return H


@pytest.fixture
def stub():
    servers = []

    def start(**kw):
        s = HTTPServer(("127.0.0.1", 0), make_handler(**kw))
        threading.Thread(target=s.serve_forever, daemon=True).start()
        servers.append(s)
        return "http://127.0.0.1:%d" % s.server_address[1]
    yield start
    for s in servers:
        s.shutdown()
        s.server_close()


FAST = dict(timeout=3.0, retries=0, wait=0.0)


def test_all_pass_with_token(stub):
    m = load()
    url = stub()
    res = m.run(url, url, GOOD_TOKEN, **FAST)
    assert all(ok for _, ok, _ in res), res
    assert any("with token is 200" in n for n, _, _ in res)


def test_token_checks_skipped_without_token(stub):
    m = load()
    url = stub()
    res = m.run(url, url, "", **FAST)
    assert all(ok for _, ok, _ in res)
    assert any("skipped" in n for n, _, _ in res)
    assert not any("with token is 200" in n for n, _, _ in res)


def test_open_me_route_fails(stub):
    m = load()
    url = stub(open_me=True)
    res = m.run(url, url, "", **FAST)
    failed = [n for n, ok, _ in res if not ok]
    assert any("/api/v1/me without token" in n for n in failed)


def test_not_ready_fails_and_exit_code_is_1(stub, monkeypatch, capsys):
    m = load()
    url = stub(ready_status=503)
    monkeypatch.delenv("ATLAS_SMOKE_TOKEN", raising=False)
    code = m.main(["--api", url, "--ai", url, "--timeout", "3", "--retries", "0"])
    out = capsys.readouterr().out
    assert code == 1
    assert "FAIL api /health/ready" in out


def test_wrong_token_fails(stub):
    m = load()
    url = stub()
    res = m.run(url, url, "wrong", **FAST)
    assert any((not ok) and "with token is 200" in n for n, ok, _ in res)


def test_token_is_never_printed(stub, monkeypatch, capsys):
    m = load()
    url = stub()
    monkeypatch.setenv("ATLAS_SMOKE_TOKEN", GOOD_TOKEN)
    assert m.main(["--api", url, "--ai", url, "--timeout", "3", "--retries", "0"]) == 0
    cap = capsys.readouterr()
    assert GOOD_TOKEN not in cap.out + cap.err


def test_unreachable_host_is_a_failure():
    m = load()
    res = m.run("http://127.0.0.1:1", "http://127.0.0.1:1", "", **FAST)
    assert not all(ok for _, ok, _ in res)


def test_plain_http_to_remote_host_is_refused(capsys):
    m = load()
    assert m.main(["--api", "http://example.com", "--ai", "https://example.com"]) == 2
    assert "refused" in capsys.readouterr().err
