import json
import os
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from atlas_fixer import sandbox  # noqa: E402
from atlas_fixer.config import Config  # noqa: E402
from atlas_fixer.server import FixerServer, load_or_create_token  # noqa: E402

ORIGIN = "http://localhost:5173"


def sh(args, cwd):
    subprocess.run(args, cwd=cwd, check=True, capture_output=True, shell=False)


@pytest.fixture(autouse=True)
def no_docker(monkeypatch):
    """The tests say themselves when they want a container; else they would depend on the computer they run on."""
    monkeypatch.setattr(sandbox, "docker_runs", lambda: False)


@pytest.fixture
def demo_repo(tmp_path):
    """A tiny local git repo with a bug and a passing-after-fix test. Lives under the allowed root."""
    root = tmp_path / "roots"
    repo = root / "demo"
    (repo / "tests").mkdir(parents=True)
    (repo / "calc.py").write_text("def add(a, b):\n    return a - b\n")
    (repo / "tests" / "test_calc.py").write_text(
        "import sys, os\nsys.path.insert(0, os.path.dirname(os.path.dirname(__file__)))\nfrom calc import add\n\n"
        "def test_add():\n    assert add(2, 3) == 5\n")
    (repo / "TASKS.md").write_text("# Tasks\n\n- [ ] B-1 fix add\n")
    sh(["git", "init", "-q", "-b", "main"], repo)
    sh(["git", "-c", "user.name=t", "-c", "user.email=t@t", "add", "-A"], repo)
    sh(["git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init"], repo)
    sh(["git", "remote", "add", "origin", "https://github.com/acme/demo.git"], repo)
    return root, repo


class FakeOllama:
    """Scripted /api/chat. script: list of responses; each is ("tool", name, args) or ("text", str)."""

    def __init__(self, script, tools_supported=True, models=("fake-model:1b",)):
        self.script, self.calls, self.tools_supported, self.models = list(script), [], tools_supported, list(models)
        outer = self

        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                body = json.dumps({"models": [{"name": m} for m in outer.models]}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                outer.calls.append(req)
                if "tools" in req and not outer.tools_supported:
                    self.send_response(400)
                    self.end_headers()
                    self.wfile.write(b'{"error":"model does not support tools"}')
                    return
                item = outer.script.pop(0) if outer.script else ("text", "done")
                native = "tools" in req
                if item[0] == "tool":
                    if native:
                        msg = {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": item[1], "arguments": item[2]}}]}
                    else:
                        msg = {"role": "assistant", "content": json.dumps({"tool": item[1], "args": item[2]})}
                elif item[0] == "raw":                   # word for word what the model writes
                    msg = {"role": "assistant", "content": item[1]}
                else:
                    text = item[1] if native else json.dumps({"final": item[1]})
                    msg = {"role": "assistant", "content": text}
                self.send_response(200)
                self.end_headers()
                self.wfile.write((json.dumps({"message": msg, "done": False}) + "\n").encode())
                self.wfile.write((json.dumps({"message": {"role": "assistant", "content": ""}, "done": True,
                                              "eval_count": 50, "eval_duration": 1_000_000_000}) + "\n").encode())

        self.httpd = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def stop(self):
        self.httpd.shutdown()


FIX = ("tool", "write_file", {"path": "calc.py", "content": "def add(a, b):\n    return a + b\n"})
HAPPY = [("tool", "list_tree", {}), ("tool", "read_file", {"path": "calc.py"}), FIX, ("tool", "run_tests", {}), ("text", "Fixed add.")]


@pytest.fixture
def fake_ollama():
    made = []

    def make(script, **kw):
        f = FakeOllama(script, **kw)
        made.append(f)
        return f

    yield make
    for f in made:
        f.stop()


class Api:
    def __init__(self, srv, token):
        self.srv, self.token = srv, token
        self.base = f"http://127.0.0.1:{srv.server_address[1]}"

    def call(self, method, path, body=None, token="auto", headers=None):
        h = {"Content-Type": "application/json", **(headers or {})}
        if token == "auto":
            token = self.token
        if token:
            h["X-Atlas-Local-Token"] = token
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                raw = r.read()
                return r.status, (json.loads(raw) if raw else None), dict(r.headers)
        except urllib.error.HTTPError as e:
            raw = e.read()
            return e.code, (json.loads(raw) if raw else None), dict(e.headers)

    def events(self, jid):
        req = urllib.request.Request(self.base + f"/v1/jobs/{jid}/events", headers={"X-Atlas-Local-Token": self.token})
        out = []
        with urllib.request.urlopen(req, timeout=400) as r:
            kind = None
            for raw in r:
                line = raw.decode().rstrip("\n")
                if line.startswith("event: "):
                    kind = line[7:]
                elif line.startswith("data: "):
                    out.append((kind, json.loads(line[6:])))
        return out

    def wait_status(self, jid, want, timeout=400):
        end = time.time() + timeout
        while time.time() < end:
            st = self.call("GET", f"/v1/jobs/{jid}")[1]["status"]
            if st in want:
                return st
            time.sleep(0.1)
        raise AssertionError("timeout waiting for " + str(want))


@pytest.fixture
def make_api(tmp_path, monkeypatch):
    started = []

    def make(**over):
        cfg = Config(port=0, home=tmp_path / "home", workdir=tmp_path / "ws", **over)
        cfg.offline_probe = ("127.0.0.1", 1)
        token, _ = load_or_create_token(cfg.home)
        srv = FixerServer(cfg, token)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        started.append(srv)
        return Api(srv, token)

    yield make
    for s in started:
        s.shutdown()
        s.server_close()


def install_fake_exe(dirpath: Path, name: str, script_body: str, monkeypatch):
    """A fake executable on PATH, written in Python, launched via a tiny wrapper."""
    dirpath.mkdir(parents=True, exist_ok=True)
    script = dirpath / f"{name}_impl.py"
    script.write_text(script_body)
    if os.name == "nt":
        (dirpath / f"{name}.cmd").write_text(f'@echo off\r\n"{sys.executable}" "{script}" %*\r\n')
    else:
        w = dirpath / name
        w.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{script}" "$@"\n')
        w.chmod(0o755)
    monkeypatch.setenv("PATH", str(dirpath) + os.pathsep + os.environ["PATH"])


FAKE_GH = r'''
import sys, os, json
a = sys.argv[1:]
log = os.environ["FAKE_GH_LOG"]
stdin = "" if sys.stdin.isatty() else sys.stdin.buffer.read().decode("utf-8", "replace")
open(log, "a").write(json.dumps({"args": a, "stdin": stdin}) + "\n")
j = " ".join(a)
if "viewerPermission" in j: print(os.environ.get("FAKE_GH_PERM", "WRITE"))
elif "defaultBranchRef" in j: print("main")
elif a[:2] == ["pr", "create"]: print("https://github.com/acme/demo/pull/7")
elif a[:2] == ["api", "user"]: print("me")
'''
