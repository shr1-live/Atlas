import json
import os

import pytest

from atlas_fixer.config import Config
from atlas_fixer.jobs import Job
from atlas_fixer.server import FixerServer, load_or_create_token
from conftest import ORIGIN


def test_refuses_non_loopback_host(tmp_path):
    for host in ("0.0.0.0", "192.168.1.5", "localhost", "::"):
        with pytest.raises(ValueError):
            FixerServer(Config(host=host, port=0, home=tmp_path, workdir=tmp_path / "w"), "t")


def test_token_file_created_once(tmp_path):
    t1, f = load_or_create_token(tmp_path / "h")
    t2, _ = load_or_create_token(tmp_path / "h")
    assert t1 == t2 and len(t1) >= 32 and f.read_text() == t1
    if os.name != "nt":
        assert oct(f.stat().st_mode & 0o777) == "0o600"


def test_health_open_but_rest_needs_token(make_api):
    api = make_api()
    st, body, _ = api.call("GET", "/health", token=None)
    assert st == 200 and body["ok"] is True and body["offline"] is True
    assert {e["id"] for e in body["engines"]} == {"ollama", "claude"}
    assert "token_ok" not in body
    assert api.call("GET", "/health", token="wrong")[1].get("token_ok") is None
    assert api.call("GET", "/health")[1]["token_ok"] is True
    assert api.call("POST", "/v1/jobs", {}, token=None)[0] == 401
    assert api.call("POST", "/v1/jobs", {}, token="wrong")[0] == 401
    assert api.call("GET", "/v1/jobs/abcdefabcdef", token=None)[0] == 401
    assert api.call("GET", "/v1/jobs/abcdefabcdef")[0] == 404


def test_cors_allowlist_and_private_network_preflight(make_api):
    api = make_api(allowed_origins=[ORIGIN])
    st, _, h = api.call("OPTIONS", "/v1/jobs", token=None, headers={
        "Origin": ORIGIN, "Access-Control-Request-Method": "POST", "Access-Control-Request-Private-Network": "true"})
    assert st == 204
    assert h["Access-Control-Allow-Origin"] == ORIGIN and h["Access-Control-Allow-Private-Network"] == "true"
    assert "X-Atlas-Local-Token" in h["Access-Control-Allow-Headers"]
    st, _, h = api.call("OPTIONS", "/v1/jobs", token=None, headers={"Origin": "https://evil.example"})
    assert st == 403 and "Access-Control-Allow-Origin" not in h
    st, _, h = api.call("POST", "/v1/jobs", {}, headers={"Origin": "https://evil.example"})
    assert st == 403 and "Access-Control-Allow-Origin" not in h
    st, _, h = api.call("GET", "/health", token=None, headers={"Origin": "https://evil.example"})
    assert "Access-Control-Allow-Origin" not in h


def test_bad_host_header_rejected(make_api):
    api = make_api()
    assert api.call("GET", "/health", token=None, headers={"Host": "evil.example"})[0] == 403


@pytest.mark.parametrize("body", [
    {"task": "x", "repo": "git@github.com:a/b.git", "engine": "auto"},
    {"task": "x", "repo": "file:///etc", "engine": "auto"},
    {"task": "x", "repo": "https://github.com/a/b", "engine": "gpt"},
    {"task": "", "repo": "https://github.com/a/b", "engine": "auto"},
    {"task": "x" * 4001, "repo": "https://github.com/a/b", "engine": "auto"},
    {"task": "x", "repo": "https://github.com/a/b", "engine": "auto", "base_branch": "a..b"},
    {"task": "x", "repo": "https://github.com/a/b", "engine": "auto", "task_ref": {"kind": "evil", "ref": "1"}},
    {"task": "x", "repo": "/etc", "engine": "auto"},
])
def test_job_validation(make_api, body):
    st, resp, _ = make_api().call("POST", "/v1/jobs", body)
    assert st == 400 and "error" in resp


def test_oversized_body_rejected(make_api):
    st, _, _ = make_api().call("POST", "/v1/jobs", {"task": "x" * 100_000, "repo": "https://github.com/a/b"})
    assert st == 413


def test_queue_limit(make_api, demo_repo, monkeypatch):
    root, repo = demo_repo
    api = make_api(local_roots=[root.resolve()], max_queue=1, max_concurrent=1)
    mgr = api.srv.manager
    # stall the single worker so later jobs stay queued
    import threading
    gate = threading.Event()
    monkeypatch.setattr(mgr, "_run", lambda job: gate.wait(20))
    body = {"task": "t", "repo": str(repo), "engine": "ollama", "trust_repo": True}
    assert api.call("POST", "/v1/jobs", body)[0] == 202   # taken by the worker
    import time
    time.sleep(0.3)
    assert api.call("POST", "/v1/jobs", body)[0] == 202   # sits in the queue
    st, resp, _ = api.call("POST", "/v1/jobs", body)
    assert st == 429 and resp["error"]["code"] == "queue_full"
    gate.set()


def test_event_text_capped_and_secrets_redacted(tmp_path):
    cfg = Config(home=tmp_path, workdir=tmp_path / "w")
    job = Job({"task": "t", "engine": "auto", "base_branch": None, "task_ref": None}, ("github", "a/b"), cfg)
    job.emit("token", {"text": "x" * 50_000 + " ghp_" + "q" * 30})
    job.emit("token", {"text": "see ghp_" + "q" * 30 + " Bearer " + "w" * 30})
    job.emit("test", {"command": "c", "passed": False, "output_tail": "y" * 20_000})
    texts = [d for _, _, d in job.events]
    assert len(texts[0]["text"]) < 2200 and "ghp_" not in json.dumps(texts)
    assert len(texts[2]["output_tail"]) < 4200


def test_pair_redirects_only_to_an_allowed_origin_with_token_in_fragment(make_api):
    import http.client

    api = make_api(allowed_origins=[ORIGIN])
    port = api.srv.server_address[1]

    def raw(path, host=None):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        c.request("GET", path, headers={"Host": host} if host else {})
        r = c.getresponse()
        r.read()
        out = (r.status, dict(r.getheaders()))
        c.close()
        return out

    st, h = raw("/pair?return=" + ORIGIN + "/settings")
    assert st == 302
    assert h["Location"] == f"{ORIGIN}/#atlas-pair={api.token}"
    assert h["Referrer-Policy"] == "no-referrer"
    assert raw("/pair?return=https://evil.example/")[0] == 403
    assert raw("/pair")[0] == 403
    assert raw("/pair?return=" + ORIGIN, host="evil.example")[0] == 403


def test_github_status_and_switch_use_only_signed_in_accounts(make_api, monkeypatch):
    from atlas_fixer import gitops
    calls = []

    def fake_gh(args, cwd, home, timeout=90, stdin_text=None):
        calls.append(args)
        if args[:2] == ["auth", "status"]:
            return "github.com\n  - Logged in to github.com account srai54 (keyring)\n  - Logged in to github.com account shr1-live (keyring)\n"
        if args[:2] == ["api", "user"]:
            return "srai54\n"
        if args[:2] == ["repo", "view"]:
            return "READ\n"
        return ""

    monkeypatch.setattr(gitops, "gh", fake_gh)
    api = make_api()
    st, body, _ = api.call("GET", "/v1/github/status?repo=https://github.com/shr1-live/Atlas")
    assert st == 200
    assert body["active"] == "srai54" and body["accounts"] == ["shr1-live", "srai54"]
    assert body["owner"] == "shr1-live" and body["permission"] == "READ" and body["can_push"] is False
    assert api.call("GET", "/v1/github/status", token=None)[0] == 401
    assert api.call("POST", "/v1/github/switch", {"login": "someone-else"})[0] == 400      # not signed in on this laptop
    assert api.call("POST", "/v1/github/switch", {"login": "x; rm -rf /"})[0] == 400
    assert not any(a[:2] == ["auth", "switch"] for a in calls)
    assert api.call("POST", "/v1/github/switch", {"login": "shr1-live"})[0] == 200
    assert ["auth", "switch", "--hostname", "github.com", "--user", "shr1-live"] in calls


def test_quick_health_looks_at_nothing(make_api, monkeypatch):
    api = make_api()
    monkeypatch.setattr("atlas_fixer.server.claude_available", lambda: (_ for _ in ()).throw(AssertionError("looked")))
    st, body, _ = api.call("GET", "/health?quick=1", token=None)
    assert st == 200 and body["ok"] is True and set(body) == {"ok", "version"}
