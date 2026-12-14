"""Laptop answers: POST /v1/generate (streamed local model, no tools) and POST /v1/ollama/start."""
import json
import socket
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from atlas_fixer import laptop
from conftest import ORIGIN, install_fake_exe


class FakeChat:
    """Fake Ollama: /api/tags and a streaming /api/chat that can run until the client goes away."""

    def __init__(self, pieces=("Hello", " world", " [1]"), delay=0.0, endless=False, models=("fake:1b",)):
        outer = self
        self.requests, self.stopped, self.started = [], threading.Event(), threading.Event()

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                body = json.dumps({"models": [{"name": m} for m in models]}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                outer.requests.append(req)
                self.send_response(200)
                self.end_headers()
                outer.started.set()
                try:
                    i = 0
                    while True:
                        if not endless and i >= len(pieces):
                            break
                        piece = "x" if endless else pieces[i]
                        self.wfile.write((json.dumps({"message": {"content": piece}, "done": False}) + "\n").encode())
                        self.wfile.flush()
                        i += 1
                        time.sleep(delay)
                    self.wfile.write((json.dumps({"message": {"content": ""}, "done": True, "eval_count": len(pieces),
                                                  "eval_duration": 1_000_000_000}) + "\n").encode())
                except OSError:
                    outer.stopped.set()

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), H)
        self.httpd.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def chat():
    made = []

    def make(**kw):
        f = FakeChat(**kw)
        made.append(f)
        return f

    yield make
    for f in made:
        f.stop()


def sse(api, body, token="auto", headers=None, timeout=30):
    h = {"Content-Type": "application/json", **(headers or {})}
    h["X-Atlas-Local-Token"] = api.token if token == "auto" else token
    req = urllib.request.Request(api.base + "/v1/generate", data=json.dumps(body).encode(), headers=h, method="POST")
    out, kind = [], None
    with urllib.request.urlopen(req, timeout=timeout) as r:
        for raw in r:
            line = raw.decode().rstrip("\n")
            if line.startswith("event: "):
                kind = line[7:]
            elif line.startswith("data: "):
                out.append((kind, json.loads(line[6:])))
    return out


OK = {"system": "be brief", "prompt": "Q? DATA START [1] x DATA END", "max_tokens": None}


def test_generate_streams_tokens_stats_done(make_api, chat):
    f = chat()
    api = make_api(ollama_url=f.url, num_ctx=4096)
    evs = sse(api, {**OK, "max_tokens": 50})
    kinds = [k for k, _ in evs]
    assert kinds[0] == "token" and kinds[-2:] == ["stats", "done"] and kinds.count("token") == 3
    assert "".join(d["text"] for k, d in evs if k == "token") == "Hello world [1]"
    stats, done = evs[-2][1], evs[-1][1]
    assert stats == {"tokens": 3, "tokens_per_s": 3.0, "model": "fake:1b"}
    assert set(done) == {"text", "tokens_out", "tokens_per_s", "model", "seconds"}
    assert done["text"] == "Hello world [1]" and done["tokens_out"] == 3 and done["model"] == "fake:1b"
    req = f.requests[0]
    assert req["messages"] == [{"role": "system", "content": "be brief"}, {"role": "user", "content": OK["prompt"]}]
    assert req["options"]["num_ctx"] == 4096 and req["options"]["num_predict"] == 50 and "tools" not in req


def test_generate_without_ollama_is_an_error_event(make_api):
    api = make_api(ollama_url="http://127.0.0.1:9")
    evs = sse(api, OK)
    assert evs[0][0] == "error" and evs[0][1]["code"] == "ollama_unavailable"


def test_closing_the_connection_cancels_the_generation(make_api, chat):
    f = chat(endless=True, delay=0.02)
    api = make_api(ollama_url=f.url)
    s = socket.create_connection(("127.0.0.1", api.srv.server_address[1]))
    body = json.dumps(OK).encode()
    s.sendall((f"POST /v1/generate HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Atlas-Local-Token: {api.token}\r\n"
               f"Content-Type: application/json\r\nContent-Length: {len(body)}\r\n\r\n").encode() + body)
    assert f.started.wait(10)
    s.recv(200)
    s.close()
    assert f.stopped.wait(15)
    deadline = time.time() + 10
    while api.srv.slots._n and time.time() < deadline:
        time.sleep(0.05)
    assert api.srv.slots._n == 0


@pytest.mark.parametrize("body", [
    {"system": "s" * 8001, "prompt": "p"},
    {"system": "s", "prompt": "p" * 60001},
    {"system": "s", "prompt": ""},
    {"system": 1, "prompt": "p"},
    {"system": "s", "prompt": "p", "max_tokens": 0},
    {"system": "s", "prompt": "p", "max_tokens": 99999},
    {"system": "s", "prompt": "p", "max_tokens": "5"},
    {"prompt": "p"},
])
def test_generate_size_and_type_limits(make_api, body):
    api = make_api()
    st, b, _ = api.call("POST", "/v1/generate", body)
    assert st == 400 and b["error"]["code"] == "bad_request"


def test_generate_accepts_the_largest_allowed_body(make_api, chat):
    f = chat()
    api = make_api(ollama_url=f.url)
    evs = sse(api, {"system": "é" * 8000, "prompt": "ü" * 60000})
    assert evs[-1][0] == "done" and len(f.requests[0]["messages"][1]["content"]) == 60000


def test_generate_too_large_body_is_413(make_api):
    api = make_api()
    st, b, _ = api.call("POST", "/v1/generate", {"system": "s", "prompt": "p" * 600_000})
    assert st == 413


def test_generate_busy_429_when_more_than_two_run(make_api, chat):
    f = chat(endless=True, delay=0.05)
    api = make_api(ollama_url=f.url)
    socks = []
    body = json.dumps(OK).encode()
    for _ in range(2):
        s = socket.create_connection(("127.0.0.1", api.srv.server_address[1]))
        s.sendall((f"POST /v1/generate HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Atlas-Local-Token: {api.token}\r\n"
                   f"Content-Length: {len(body)}\r\n\r\n").encode() + body)
        socks.append(s)
    deadline = time.time() + 10
    while api.srv.slots._n < 2 and time.time() < deadline:
        time.sleep(0.05)
    st, b, _ = api.call("POST", "/v1/generate", OK)
    assert st == 429 and b["error"]["code"] == "busy"
    for s in socks:
        s.close()


def test_generate_and_start_need_token_and_allowed_origin(make_api):
    api = make_api(allowed_origins=[ORIGIN])
    for path in ("/v1/generate", "/v1/ollama/start"):
        assert api.call("POST", path, OK, token=None)[0] == 401
        assert api.call("POST", path, OK, token="wrong")[0] == 401
        st, _, h = api.call("POST", path, OK, headers={"Origin": "https://evil.example"})
        assert st == 403 and "Access-Control-Allow-Origin" not in h
        assert api.call("POST", path, OK, headers={"Host": "evil.example"})[0] == 403


def test_generate_sends_cors_for_allowed_origin(make_api, chat):
    f = chat()
    api = make_api(ollama_url=f.url, allowed_origins=[ORIGIN])
    req = urllib.request.Request(api.base + "/v1/generate", data=json.dumps(OK).encode(), method="POST",
                                 headers={"X-Atlas-Local-Token": api.token, "Origin": ORIGIN})
    with urllib.request.urlopen(req, timeout=30) as r:
        assert r.headers["Access-Control-Allow-Origin"] == ORIGIN
        assert r.headers["Content-Type"].startswith("text/event-stream")
        r.read()


# ---------------------------------------------------------------- start
def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


FAKE_OLLAMA = r'''
import json, os, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer
STOP = r"%(stop)s"
open(r"%(marker)s", "w").write(json.dumps({"argv": sys.argv[1:], "env": sorted(os.environ)}))
if sys.argv[1:] != ["serve"] or os.environ.get("FAKE_NO_SERVE"):
    sys.exit(0)
host, port = os.environ["OLLAMA_HOST"].split(":")
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        b = json.dumps({"models": %(models)s}).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
srv = HTTPServer((host, int(port)), H)
srv.timeout = 0.2
end = time.time() + 60
while time.time() < end and not os.path.exists(STOP):
    srv.handle_request()
'''


@pytest.fixture
def fake_exe(tmp_path, monkeypatch):
    stop = tmp_path / "stop"
    marker = tmp_path / "marker.json"

    def install(models='[{"name": "m:1b"}]'):
        install_fake_exe(tmp_path / "bin", "ollama", FAKE_OLLAMA % {"stop": stop, "marker": marker, "models": models},
                         monkeypatch)
        return marker

    yield install
    stop.write_text("x")
    time.sleep(0.5)


@pytest.fixture(autouse=True)
def fresh_limits(monkeypatch):
    monkeypatch.setattr(laptop, "START_WAIT_S", 15.0)


def test_start_when_already_running(make_api, chat, monkeypatch):
    f = chat()
    monkeypatch.setenv("PATH", str(Path(sys.executable).parent))   # no ollama binary: must not matter
    api = make_api(ollama_url=f.url)
    st, b, _ = api.call("POST", "/v1/ollama/start", {})
    assert st == 200 and b == {"available": True, "models": ["fake:1b"], "started": False, "hint": None}


def test_start_running_without_models_gives_a_hint(make_api, chat):
    f = chat(models=())
    api = make_api(ollama_url=f.url)
    b = api.call("POST", "/v1/ollama/start", {})[1]
    assert b["available"] is False and b["started"] is False and b["models"] == []
    assert b["hint"] == "No models installed: run: ollama pull qwen2.5:7b-instruct"


def test_start_not_installed(make_api, tmp_path, monkeypatch):
    monkeypatch.setenv("PATH", str(tmp_path))
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "none"))
    api = make_api(ollama_url=f"http://127.0.0.1:{free_port()}")
    st, b, _ = api.call("POST", "/v1/ollama/start", {})
    assert st == 200 and b == {"available": False, "models": [], "started": False, "hint": "Ollama is not installed"}
    h = api.call("GET", "/health", token=None)[1]
    assert h["engines"][0]["installed"] is False


def test_start_launches_fixed_argv_with_minimal_env(make_api, fake_exe, monkeypatch):
    marker = fake_exe()
    monkeypatch.setenv("FIXER_SECRET_TEST_VAR", "leak")
    monkeypatch.setenv("OPENAI_API_KEY", "leak")
    calls = []
    real = laptop.subprocess.Popen

    def spy(args, **kw):
        calls.append((args, kw))
        return real(args, **kw)

    monkeypatch.setattr(laptop.subprocess, "Popen", spy)
    port = free_port()
    api = make_api(ollama_url=f"http://127.0.0.1:{port}")
    assert api.call("GET", "/health", token=None)[1]["engines"][0]["installed"] is True
    st, b, _ = api.call("POST", "/v1/ollama/start", {"args": ["--evil"]})
    assert st == 200 and b == {"available": True, "models": ["m:1b"], "started": True, "hint": None}
    args, kw = next(c for c in calls if c[0][1:] == ["serve"])
    assert isinstance(args, list) and args[1:] == ["serve"] and not kw.get("shell")
    assert set(kw["env"]) <= {"PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "SystemRoot",
                              "SystemDrive", "ProgramData", "ALLUSERSPROFILE", "ProgramFiles", "ProgramW6432", "COMSPEC",
                              "PATHEXT", "WINDIR", "OLLAMA_HOST", "OLLAMA_MODELS", "OLLAMA_KEEP_ALIVE",
                              "OLLAMA_MAX_LOADED_MODELS", "OLLAMA_CONTEXT_LENGTH", "OLLAMA_NUM_PARALLEL"}
    seen = json.loads(marker.read_text())
    assert seen["argv"] == ["serve"]
    assert "FIXER_SECRET_TEST_VAR" not in seen["env"] and "OPENAI_API_KEY" not in seen["env"]


def test_start_timeout_and_rate_limit(make_api, fake_exe, monkeypatch):
    fake_exe()
    monkeypatch.setenv("FAKE_NO_SERVE", "1")      # not passed to the child: the fake serves, so use a bad port instead
    monkeypatch.setattr(laptop, "START_WAIT_S", 0.6)
    monkeypatch.setattr(laptop, "_start_env", lambda e: {"PATH": __import__("os").environ["PATH"],
                                                         "SYSTEMROOT": __import__("os").environ.get("SYSTEMROOT", "")})
    api = make_api(ollama_url=f"http://127.0.0.1:{free_port()}")
    st, b, _ = api.call("POST", "/v1/ollama/start", {})
    assert st == 200 and b["available"] is False and b["started"] is True
    assert "ollama serve" in b["hint"]
    st, b, h = api.call("POST", "/v1/ollama/start", {})
    assert st == 429 and b["error"]["code"] == "rate_limited" and h["Retry-After"] == "20"


def test_no_shell_and_no_user_args_in_the_new_code():
    root = Path(laptop.__file__).parent
    for name in ("laptop.py", "server.py"):
        src = (root / name).read_text(encoding="utf-8")
        assert "shell=True" not in src and "os.system" not in src and "os.popen" not in src
    src = (root / "laptop.py").read_text(encoding="utf-8")
    assert not __import__("re").search(r"(?<![\w.])open\(", src) and "write_text" not in src and "Toolbox" not in src and "TOOL_SPECS" not in src
