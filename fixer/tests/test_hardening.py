"""Review fixes: push environment, trust gate, risky files, git hardening, path tricks, approve rules, engines."""
import json
import os
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from atlas_fixer import engines, gitops, jobs, procs
from atlas_fixer import security as S
from atlas_fixer.config import Config
from atlas_fixer.jobs import Job, JobManager, purge_stale
from atlas_fixer.security import ValidationError
from atlas_fixer.tools import Toolbox
from conftest import FAKE_GH, FIX, HAPPY, install_fake_exe


def sh(args, cwd, **kw):
    return subprocess.run(args, cwd=cwd, check=True, capture_output=True, shell=False, **kw)


def spec(**kw):
    return {"task": "t", "engine": "auto", "base_branch": None, "task_ref": None, **kw}


# ---- 1. push environment
def test_push_runs_with_real_profile_minus_secrets(monkeypatch, tmp_path):
    for k, v in {"APPDATA": "C:/ad", "LOCALAPPDATA": "C:/lad", "XDG_CONFIG_HOME": "/x", "GH_CONFIG_DIR": "/gh", "GITHUB_TOKEN": "t",
                 "MY_API_KEY": "k", "DB_PASSWORD": "p", "AWS_CREDENTIAL_FILE": "c", "GIT_SSH_COMMAND": "evil", "SOME_SECRET": "s"}.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("HOME", "/home/real")
    seen = {}

    def fake_run(args, cwd, env, timeout, cancelled=None, **kw):
        seen["args"], seen["env"] = args, env
        return 0, "", False

    monkeypatch.setattr(gitops, "run", fake_run)
    gitops.git_push("acme/demo", "atlas-fixer/x-1", tmp_path, tmp_path / "home")
    env = seen["env"]
    assert env["HOME"] == "/home/real" and env["APPDATA"] == "C:/ad" and env["LOCALAPPDATA"] == "C:/lad"
    assert env["XDG_CONFIG_HOME"] == "/x" and env["GH_CONFIG_DIR"] == "/gh" and "PATH" in env
    for bad in ("GITHUB_TOKEN", "MY_API_KEY", "DB_PASSWORD", "AWS_CREDENTIAL_FILE", "SOME_SECRET", "GIT_SSH_COMMAND"):
        assert bad not in env
    a = seen["args"]
    i = a.index("credential.helper=")
    assert a[i + 2] == "credential.helper=!gh auth git-credential" and "push" in a


def test_git_never_opens_a_window_to_sign_in(monkeypatch, tmp_path):
    """Seen on 2027-01-01: "choose a GitHub account" came up on the owner's screen again and again."""
    seen = []
    monkeypatch.setattr(gitops, "run", lambda args, cwd, env, *a, **kw: seen.append(env) or (0, "", False))
    monkeypatch.setattr(gitops.shutil, "which", lambda *a, **kw: "gh")
    gitops.far(["ls-remote", "https://github.com/acme/demo.git"], tmp_path, tmp_path)
    gitops.git_push("acme/demo", "atlas-fixer/x-1", tmp_path, tmp_path)
    gitops.gh(["api", "user"], tmp_path, tmp_path)
    assert len(seen) == 3 and all(e["GCM_INTERACTIVE"] == "never" and e["GIT_TERMINAL_PROMPT"] == "0" for e in seen)


# ---- 2. trust gate, risky files
def test_trust_repo_gate(make_api, monkeypatch):
    api = make_api(trusted_owners={"acme"})
    monkeypatch.setattr(api.srv.manager, "_run", lambda job: None)
    body = {"task": "t", "engine": "ollama"}
    st, resp, _ = api.call("POST", "/v1/jobs", {**body, "repo": "https://github.com/other/x"})
    assert st == 400 and resp["error"]["code"] == "repo_not_trusted"
    assert api.call("POST", "/v1/jobs", {**body, "repo": "https://github.com/other/x", "trust_repo": "yes"})[0] == 400
    assert api.call("POST", "/v1/jobs", {**body, "repo": "https://github.com/other/x", "trust_repo": True})[0] == 202
    assert api.call("POST", "/v1/jobs", {**body, "repo": "https://github.com/ACME/x"})[0] == 202


@pytest.mark.parametrize("path", ["package.json", "package-lock.json", ".npmrc", "conftest.py", "tests/conftest.py", "pytest.ini", "tox.ini",
                                  "setup.cfg", "setup.py", "pyproject.toml", "Makefile", "app/App.csproj", "x.sln", "Directory.Build.props",
                                  "global.json", "go.mod", "go.sum", ".github/workflows/ci.yml", "run.sh", "a.bat", "b.ps1"])
def test_write_file_refuses_build_config(tmp_path, path):
    tb = Toolbox(tmp_path, lambda k, d: None, lambda: {})
    out = tb.call("write_file", {"path": path, "content": "x"})
    assert out.startswith("ERROR") and "may not edit" in out
    assert not (tmp_path / path).exists()
    assert tb.call("write_file", {"path": "src/ok.py", "content": "x"}).startswith("OK")


# ---- 3. git hooks and config
def test_planted_hook_does_not_run_and_config_is_restored(tmp_path):
    repo, home = tmp_path / "r", tmp_path / "home"
    repo.mkdir()
    sh(["git", "init", "-q", "-b", "main"], repo)
    (repo / "a.txt").write_text("1")
    gitops.git(["add", "-A"], repo, home)
    gitops.git([*gitops.GIT_ID, "commit", "-qm", "i"], repo, home)
    gitops.snapshot_git_config(repo, home)
    marker = tmp_path / "hook-ran"
    hook = repo / ".git" / "hooks" / "pre-commit"
    hook.write_text(f"#!/bin/sh\ntouch '{marker.as_posix()}'\n")
    hook.chmod(0o755)
    (repo / "a.txt").write_text("2")
    gitops.git(["add", "-A"], repo, home)
    gitops.git([*gitops.GIT_ID, "commit", "-qm", "two"], repo, home)
    assert not marker.exists()
    (repo / ".git" / "config").write_text((repo / ".git" / "config").read_text() + "\n[filter \"x\"]\n\tclean = evil\n")
    gitops.sanitize_git_dir(repo, home)
    assert list((repo / ".git" / "hooks").iterdir()) == []
    assert "evil" not in (repo / ".git" / "config").read_text()


# ---- 4. path tricks
@pytest.mark.parametrize("rel", [".git::$INDEX_ALLOCATION/config", "GIT~1/config", ".git./config", ".git /config", ".env::$DATA", "a/b.txt:stream",
                                 "dir./x", "PROGRA~1/x", ".git", "a/.git/config"])
def test_safe_path_windows_tricks(tmp_path, rel):
    with pytest.raises(ValidationError):
        S.safe_path(tmp_path, rel)
    with pytest.raises(ValidationError):
        S.safe_path(tmp_path, rel, for_write=True)


def test_safe_path_real_path_checked_after_symlink(tmp_path):
    (tmp_path / ".git").mkdir()
    (tmp_path / ".git" / "config").write_text("x")
    try:
        os.symlink(tmp_path / ".git", tmp_path / "alias", target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("no symlinks")
    with pytest.raises(ValidationError):
        S.safe_path(tmp_path, "alias/config")


# ---- 5/15 file lists
def test_porcelain_z_renames_and_artifacts():
    out = "R  new.py\x00old.py\x00 M a.py\x00?? __pycache__/x.cpython-312.pyc\x00?? node_modules/p/i.js\x00?? .pytest_cache/v\x00?? b/c.pyc\x00?? ok.txt\x00"
    assert gitops.parse_porcelain_z(out) == ["a.py", "new.py", "ok.txt", "old.py"]


def test_event_tail_keeps_newest_tokens(tmp_path):
    job = Job(spec(), ("github", "a/b"), Config(home=tmp_path, workdir=tmp_path / "w"))
    for i in range(jobs.MAX_EVENTS + 500):
        job.emit("token", {"text": f"t{i}"})
    n = len(job.events)
    assert n == jobs.MAX_EVENTS
    job.emit("step", {"name": "review", "status": "running"})
    tail = [d["text"] for _, k, d in job.events[n:] if k == "token"]
    assert len(tail) == jobs.TAIL_TOKENS and tail[-1] == f"t{jobs.MAX_EVENTS + 499}"
    assert job.events[-1][1] == "step"


def test_live_token_redacted_in_events(tmp_path):
    secret = "A" * 8 + "b" * 30
    S.add_live_secret(secret)
    job = Job(spec(), ("github", "a/b"), Config(home=tmp_path, workdir=tmp_path / "w"))
    job.emit("token", {"text": f"leak {secret} end"})
    assert secret not in json.dumps(job.events)


def test_status_change_wakes_streams(tmp_path):
    job = Job(spec(), ("github", "a/b"), Config(home=tmp_path, workdir=tmp_path / "w"))
    woke = []

    def waiter():
        with job.cond:
            woke.append(job.cond.wait(timeout=5))

    t = threading.Thread(target=waiter)
    t.start()
    time.sleep(0.2)
    job.status = "done"
    t.join(3)
    assert woke == [True]


# ---- 12. workdir markers
def test_purge_stale_only_marked_job_dirs(tmp_path):
    w = tmp_path / "ws"
    purge_stale(w)
    assert (w / jobs.WORKDIR_MARKER).exists()
    mine, unmarked, odd = w / "0123456789ab", w / "abcdefabcdef", w / "keep-me"
    for d in (mine, unmarked, odd):
        d.mkdir()
    (mine / jobs.JOB_MARKER).touch()
    (odd / jobs.JOB_MARKER).touch()
    purge_stale(w)
    assert not mine.exists() and unmarked.exists() and odd.exists()


def test_refuses_foreign_non_empty_workdir(tmp_path):
    w = tmp_path / "docs"
    w.mkdir()
    (w / "thesis.docx").write_text("precious")
    with pytest.raises(ValueError):
        purge_stale(w)
    assert (w / "thesis.docx").exists()
    empty = tmp_path / "empty"
    empty.mkdir()
    purge_stale(empty)
    assert (empty / jobs.WORKDIR_MARKER).exists()


# ---- 13. test detection
def test_npm_placeholder_script_ignored(tmp_path):
    (tmp_path / "package.json").write_text(json.dumps({"scripts": {"test": 'echo "Error: no test specified" && exit 1'}}))
    assert procs.detect_test_command(tmp_path) is None
    (tmp_path / "package.json").write_text(json.dumps({"scripts": {"test": "vitest run"}}))
    assert procs.detect_test_command(tmp_path) == ["npm", "test", "--silent"]


# ---- 15 TASKS.md
def test_tasks_md_keeps_crlf(tmp_path):
    (tmp_path / "TASKS.md").write_bytes(b"# T\r\n- [ ] B-1 fix\r\n- [ ] B-2\r\n")
    gitops.tasks_md_update(tmp_path, "fix", "B-1", None)
    raw = (tmp_path / "TASKS.md").read_bytes()
    assert b"- [x] B-1 fix (Atlas Fixer)\r\n" in raw and b"\n" not in raw.replace(b"\r\n", b"")
    gitops.tasks_md_update(tmp_path, "new thing", "ZZZ", None)
    raw = (tmp_path / "TASKS.md").read_bytes()
    assert raw.endswith(b"- [x] new thing (Atlas Fixer)\r\n") and b"\n" not in raw.replace(b"\r\n", b"")


def test_tasks_md_refuses_symlink_escape(tmp_path):
    out = tmp_path / "outside.md"
    out.write_text("- [ ] B-1\n")
    root = tmp_path / "r"
    root.mkdir()
    try:
        os.symlink(out, root / "TASKS.md")
    except (OSError, NotImplementedError):
        pytest.skip("no symlinks")
    with pytest.raises(ValidationError):
        gitops.tasks_md_update(root, "x", "B-1", None)
    assert out.read_text() == "- [ ] B-1\n"


# ---- approve rules (unit level, no clone)
def _awaiting_job(tmp_path, source=("github", "acme/demo")):
    cfg = Config(home=tmp_path / "h", workdir=tmp_path / "ws")
    mgr = JobManager(cfg)
    job = Job(spec(), source, cfg)
    job.repo_dir.mkdir(parents=True)
    job.home.mkdir(parents=True)
    job.status = "awaiting_approval"
    return mgr, job


def test_approve_requires_confirm_for_risky_files(tmp_path, monkeypatch):
    mgr, job = _awaiting_job(tmp_path)
    monkeypatch.setattr(mgr, "_approve_run", lambda *a: None)
    job.risky_files = ["package.json"]
    with pytest.raises(ValidationError) as e:
        mgr.approve(job, False, False)
    assert e.value.code == "risky_files" and job.status == "awaiting_approval"
    mgr.approve(job, False, False, confirm_risky=True)
    assert job.status == "approving"


def test_approve_refuses_truncated_diff(tmp_path):
    mgr, job = _awaiting_job(tmp_path)
    job.diff_truncated = True
    with pytest.raises(ValidationError) as e:
        mgr.approve(job, False, False, confirm_risky=True)
    assert e.value.code == "diff_too_large" and job.status == "awaiting_approval"


def test_approve_local_folder_without_github_origin(tmp_path):
    src = tmp_path / "plain"
    src.mkdir()
    sh(["git", "init", "-q"], src)
    mgr, job = _awaiting_job(tmp_path, ("local", src))
    with pytest.raises(ValidationError) as e:
        mgr.approve(job, False, False)
    assert e.value.code == "no_remote" and job.status == "awaiting_approval"


def test_parallel_approves_start_one_push(tmp_path, monkeypatch):
    mgr, job = _awaiting_job(tmp_path)
    started = []
    monkeypatch.setattr(mgr, "_approve_run", lambda *a: started.append(1))
    results = []

    def go():
        try:
            mgr.approve(job, False, False)
            results.append("ok")
        except ValidationError as e:
            results.append(e.code)

    ts = [threading.Thread(target=go) for _ in range(8)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    time.sleep(0.2)
    assert results.count("ok") == 1 and results.count("bad_state") == 7 and len(started) == 1


def test_api_maps_new_approve_errors_and_validates_confirm(make_api, tmp_path):
    api = make_api()
    mgr = api.srv.manager
    job = Job(spec(), ("github", "acme/demo"), api.srv.cfg)
    mgr.jobs[job.id] = job
    job.status = "awaiting_approval"
    job.risky_files = ["Makefile"]
    st, body, _ = api.call("POST", f"/v1/jobs/{job.id}/approve", {})
    assert st == 409 and body["error"]["code"] == "risky_files"
    assert api.call("POST", f"/v1/jobs/{job.id}/approve", {"confirm_risky": "yes"})[0] == 400
    job.risky_files, job.diff_truncated = [], True
    st, body, _ = api.call("POST", f"/v1/jobs/{job.id}/approve", {})
    assert st == 409 and body["error"]["code"] == "diff_too_large"
    assert api.call("GET", f"/v1/jobs/{job.id}")[1]["diff_truncated"] is True


# ---- review stage honours cancel
class _WriteEngine:
    id = "ollama"

    def run(self, ctx):
        ctx.toolbox.call("write_file", FIX[2])
        return "done"


def test_cancel_during_review_is_honoured(tmp_path, demo_repo, monkeypatch):
    root, repo = demo_repo
    cfg = Config(home=tmp_path / "h", workdir=tmp_path / "ws", local_roots=[root.resolve()])
    mgr = JobManager(cfg)
    job = Job(spec(engine="ollama"), ("local", repo.resolve()), cfg)
    monkeypatch.setattr(mgr, "_pick_engines", lambda c, m=None: [_WriteEngine()])
    orig = mgr._stage_and_diff

    def stage_then_cancel(j):
        out = orig(j)
        j.cancel_flag.set()
        return out

    monkeypatch.setattr(mgr, "_stage_and_diff", stage_then_cancel)
    with pytest.raises(procs.Cancelled):
        mgr._run(job)
    assert job.status != "awaiting_approval"


# ---- claude engine
def test_claude_result_error_is_engine_unavailable():
    eng = engines.ClaudeEngine()
    for text, word in (("Not logged in - please run /login", "not logged in"), ("Claude AI usage limit reached", "usage limit"),
                       ("rate limit exceeded", "rate limited")):
        with pytest.raises(engines.EngineUnavailable) as e:
            eng._map({"type": "result", "is_error": True, "result": text}, None, "", 0.0)
        assert word in str(e.value).lower()


def test_claude_cancel_beats_return_code(tmp_path, monkeypatch):
    script = tmp_path / "c.py"
    script.write_text("import sys; sys.exit(3)\n")
    monkeypatch.setattr(engines, "resolve_claude", lambda: sys.executable)
    orig = engines.claude_command
    monkeypatch.setattr(engines, "claude_command", lambda exe, prompt, model=None, **k: [exe, str(script)])
    tb = Toolbox(tmp_path, lambda k, d: None, lambda: {})
    ctx = engines.EngineCtx(tmp_path, "t", "tree", lambda k, d: None, tb, engines.Budget(5, time.monotonic() + 60), lambda: True)
    with pytest.raises(procs.Cancelled):
        engines.ClaudeEngine().run(ctx)


def test_claude_env_is_an_allow_list(monkeypatch):
    monkeypatch.setenv("SOME_RANDOM_VAR", "x")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    monkeypatch.setenv("XDG_CONFIG_HOME", "/x")
    monkeypatch.setenv("NODE_OPTIONS", "--a")
    monkeypatch.setenv("LC_ALL", "C")
    env = engines.claude_env()
    assert "SOME_RANDOM_VAR" not in env and "ANTHROPIC_API_KEY" not in env
    assert env["XDG_CONFIG_HOME"] == "/x" and env["NODE_OPTIONS"] == "--a" and env["LC_ALL"] == "C" and "PATH" in env


def test_claude_prompt_goes_to_stdin_for_shims():
    cmd = engines.claude_command("claude.cmd", "SECRET PROMPT & calc", None, via_stdin=True)
    assert "SECRET PROMPT & calc" not in cmd and cmd[:2] == ["claude.cmd", "-p"] and cmd[2] == "--output-format"
    assert engines.claude_command("claude", "p")[2] == "p"
    if os.name == "nt":
        assert engines.uses_shim("C:/x/claude.CMD") and not engines.uses_shim("C:/x/claude.exe")


# ---- ollama url rules
@pytest.mark.parametrize("url", ["http://evil.example:11434", "ftp://127.0.0.1", "http://user:pw@127.0.0.1", "http://127.0.0.1/api",
                                 "http://127.0.0.2:11434", "http://0.0.0.0:11434", "http://127.0.0.1:11434?x=1"])
def test_ollama_url_strict(url):
    with pytest.raises(ValueError):
        engines.parse_base_url(url)


def test_ollama_url_ok_and_localhost_mapped():
    assert engines.parse_base_url("http://localhost:11434") == ("http", "127.0.0.1", 11434)
    assert engines.parse_base_url("http://[::1]:5") == ("http", "::1", 5)
    assert engines.OllamaEngine("http://[::1]:5", None).url == "http://[::1]:5"


# ---- ollama: num_ctx, mid-stream error, cancel latency
class _Srv:
    def __init__(self, handler_post):
        class H(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_GET(self):
                b = json.dumps({"models": [{"name": "m:1"}]}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                handler_post(self)

        self.httpd = HTTPServer(("127.0.0.1", 0), H)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()


def _ctx(tmp_path, events, cancelled=lambda: False, secs=60):
    tb = Toolbox(tmp_path, lambda k, d: None, lambda: {})
    return engines.EngineCtx(tmp_path, "t", "tree", lambda k, d: events.append((k, d)), tb,
                             engines.Budget(10, time.monotonic() + secs), cancelled)


def test_ollama_sends_num_ctx_warns_when_full_and_reports_stream_error(tmp_path):
    bodies = []

    def post(h):
        bodies.append(json.loads(h.rfile.read(0) or b"{}") if False else None)
        h.send_response(200)
        h.end_headers()
        h.wfile.write((json.dumps({"message": {"role": "assistant", "content": "ok"}, "done": True, "prompt_eval_count": 1000}) + "\n").encode())

    seen = []

    def post_capture(h):
        post(h)

    srv = _Srv(post_capture)
    eng = engines.OllamaEngine(srv.url, "m:1", num_ctx=1024)
    ev = []
    out = eng.run(_ctx(tmp_path, ev))
    assert out == "ok"
    notes = [d for k, d in ev if k == "step" and d.get("note")]
    assert notes and "1000 of 1024" in notes[0]["note"]

    def post_err(h):
        h.send_response(200)
        h.end_headers()
        h.wfile.write((json.dumps({"error": "model requires more memory"}) + "\n").encode())

    with pytest.raises(engines.EngineUnavailable) as e:
        engines.OllamaEngine(_Srv(post_err).url, "m:1").run(_ctx(tmp_path, []))
    assert "more memory" in str(e.value)


def test_ollama_request_body_has_num_ctx(tmp_path):
    got = []

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            b = json.dumps({"models": [{"name": "m:1"}]}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def do_POST(self):
            got.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(200)
            self.end_headers()
            self.wfile.write((json.dumps({"message": {"content": "k"}, "done": True}) + "\n").encode())

    httpd = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    engines.OllamaEngine(f"http://127.0.0.1:{httpd.server_address[1]}", "m:1", num_ctx=4096).run(_ctx(tmp_path, []))
    httpd.shutdown()
    assert got[0]["options"] == {"num_ctx": 4096}


def test_ollama_cancel_is_prompt_while_model_is_silent(tmp_path):
    release = threading.Event()

    def post(h):
        release.wait(30)   # a model that never answers

    srv = _Srv(post)
    flag = threading.Event()
    threading.Timer(1.0, flag.set).start()
    t0 = time.monotonic()
    with pytest.raises(procs.Cancelled):
        engines.OllamaEngine(srv.url, "m:1").run(_ctx(tmp_path, [], flag.is_set))
    release.set()
    assert time.monotonic() - t0 < 6


def test_ollama_redirect_is_refused(tmp_path):
    def post(h):
        h.send_response(307)
        h.send_header("Location", "http://127.0.0.1:1/x")
        h.end_headers()

    with pytest.raises(engines.EngineUnavailable):
        engines.OllamaEngine(_Srv(post).url, "m:1").run(_ctx(tmp_path, []))


# ---- connection cap
def test_server_refuses_beyond_connection_cap(make_api):
    import socket
    from atlas_fixer import server as srvmod
    api = make_api()
    socks = []
    try:
        for _ in range(srvmod.MAX_CONNECTIONS):
            s = socket.create_connection(("127.0.0.1", api.srv.server_address[1]))
            socks.append(s)
        time.sleep(0.5)
        s = socket.create_connection(("127.0.0.1", api.srv.server_address[1]))
        socks.append(s)
        s.settimeout(5)
        assert b"503" in s.recv(100)
    finally:
        for s in socks:
            s.close()


def test_live_diff_shows_changed_and_new_files_without_staging(tmp_path):
    import subprocess
    from types import SimpleNamespace
    from atlas_fixer.jobs import JobManager

    repo = tmp_path / "r"
    repo.mkdir()
    env = {**__import__("os").environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"}
    for args in (["init", "-q"], ["config", "user.email", "t@t"], ["config", "user.name", "t"]):
        subprocess.run(["git", *args], cwd=repo, check=True, env=env)
    (repo / "a.txt").write_text("one\n")
    subprocess.run(["git", "add", "a.txt"], cwd=repo, check=True, env=env)
    subprocess.run(["git", "commit", "-q", "-m", "x"], cwd=repo, check=True, env=env)
    (repo / "a.txt").write_text("one\ntwo\n")
    (repo / "b.txt").write_text("new\n")

    events = []
    mgr = JobManager.__new__(JobManager)
    job = SimpleNamespace(repo_dir=repo, home=tmp_path / "home", files_overflow=False, is_cancelled=lambda: False,
                          emit=lambda k, d: events.append((k, d)))
    (tmp_path / "home").mkdir()
    mgr._emit_live_diff(job)
    patch = events[-1][1]["patch"]
    assert "+two" in patch and "+++ b/b.txt" in patch and "+new" in patch
    mgr._emit_live_diff(job)            # throttled: no second event within 2 seconds
    assert len(events) == 1
    assert subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=repo).returncode == 0   # nothing was staged


def test_read_only_task_regex():
    from atlas_fixer.jobs import _READ_ONLY_TASK
    for t in ("Count the endpoints. Do not change any files.", "Explain this, don't modify anything", "read-only report", "Without editing files, list the routes"):
        assert _READ_ONLY_TASK.search(t), t
    for t in ("Fix the login redirect", "Change the title and do not break tests", "Add a button"):
        assert not _READ_ONLY_TASK.search(t), t
