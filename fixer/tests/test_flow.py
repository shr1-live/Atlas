import json
import time
import shutil
import sys

import pytest

from atlas_fixer import engines, gitops
from conftest import FAKE_GH, FIX, HAPPY, install_fake_exe

pushes = []
_REAL_WHICH = shutil.which


@pytest.fixture(autouse=True)
def fake_push(monkeypatch):
    pushes.clear()
    monkeypatch.setattr(gitops, "git_push", lambda slug, branch, cwd, home, login=None: pushes.append((slug, branch, login)))


def submit(api, repo, engine="ollama", **extra):
    st, body, _ = api.call("POST", "/v1/jobs", {"task": "Fix add so it adds", "repo": str(repo), "engine": engine, "trust_repo": True, **extra})
    assert st == 202, body
    return body["id"]


def kinds(events):
    return [k for k, _ in events]


def test_full_ollama_job_to_pr(make_api, demo_repo, fake_ollama, tmp_path, monkeypatch):
    root, repo = demo_repo
    log = tmp_path / "gh.log"
    monkeypatch.setenv("FAKE_GH_LOG", str(log))
    install_fake_exe(tmp_path / "bin", "gh", FAKE_GH, monkeypatch)
    fo = fake_ollama(HAPPY)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo, task_ref={"kind": "tasks_md", "ref": "B-1"})
    api.wait_status(jid, {"awaiting_approval", "error"})
    view = api.call("GET", f"/v1/jobs/{jid}")[1]
    assert view["status"] == "awaiting_approval" and view["files"] == ["calc.py"] and view["tests_passed"] is True
    assert view["branch"].startswith("atlas-fixer/fix-add-so-it-adds-")
    # source repo untouched until approval
    assert "a - b" in (repo / "calc.py").read_text()

    st, _, _ = api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": True, "update_task": True})
    assert st == 202
    api.wait_status(jid, {"done", "error"})
    ev = api.events(jid)  # late client: replays everything
    ks = kinds(ev)
    steps = [(d["name"], d["status"]) for k, d in ev if k == "step"]
    for name in ("clone", "plan", "edit", "test", "review"):
        assert (name, "running") in steps and (name, "done") in steps
    assert ks.index("diff") < ks.index("awaiting_approval") < ks.index("done")
    patch = next(d for k, d in ev if k == "diff")["patch"]
    assert "+    return a + b" in patch and "TASKS.md" not in patch
    assert any(k == "file" and d == {"path": "calc.py", "action": "write"} for k, d in ev)
    assert any(k == "file" and d["action"] == "read" for k, d in ev)
    stats = [d for k, d in ev if k == "stats"]
    assert stats and stats[-1]["engine"] == "ollama" and stats[-1]["tokens_per_s"] == 50.0 and stats[-1]["model"] == "fake-model:1b"
    tests = [d for k, d in ev if k == "test"]
    assert tests and tests[-1]["passed"] is True and "pytest" in tests[-1]["command"]
    aw = next(d for k, d in ev if k == "awaiting_approval")
    assert aw["files"] == ["calc.py"] and aw["branch"] == view["branch"]
    done = next(d for k, d in ev if k == "done")
    assert done["pr_url"] == "https://github.com/acme/demo/pull/7" and done["task_updated"] is True
    assert pushes == [("acme/demo", view["branch"], None)]
    calls = [json.loads(l) for l in log.read_text().splitlines()]
    pr = next(c for c in calls if c["args"][:2] == ["pr", "create"])
    assert "Atlas Fixer" in pr["stdin"] and "ollama" in pr["stdin"] and "passed" in pr["stdin"]
    assert pr["args"][pr["args"].index("--base") + 1] == "main"
    # the source folder is never modified; workspace is deleted
    assert "a - b" in (repo / "calc.py").read_text()
    assert not (api.srv.cfg.workdir / jid).exists()


def test_json_action_fallback_when_model_has_no_tools(make_api, demo_repo, fake_ollama):
    root, repo = demo_repo
    fo = fake_ollama(HAPPY, tools_supported=False)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo)
    assert api.wait_status(jid, {"awaiting_approval", "error"}) == "awaiting_approval"
    assert any("tools" not in c for c in fo.calls)


def test_approve_updates_tasks_md_in_branch_and_issue_comment(make_api, demo_repo, fake_ollama, tmp_path, monkeypatch):
    root, repo = demo_repo
    log = tmp_path / "gh.log"
    monkeypatch.setenv("FAKE_GH_LOG", str(log))
    monkeypatch.setenv("FAKE_GH_PERM", "READ")  # cannot push -> fork first
    install_fake_exe(tmp_path / "bin", "gh", FAKE_GH, monkeypatch)
    fo = fake_ollama(HAPPY)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo, task_ref={"kind": "github_issue", "ref": "https://github.com/acme/demo/issues/12"})
    api.wait_status(jid, {"awaiting_approval"})
    # Without write access and without the user's OK to use a fork, nothing is forked or pushed: the user is asked.
    api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": True, "update_task": True})
    api.wait_status(jid, {"awaiting_approval"})
    assert not any("forks" in " ".join(json.loads(l)["args"]) for l in log.read_text().splitlines())
    api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": True, "update_task": True, "allow_fork": True})
    api.wait_status(jid, {"done", "error"})
    calls = [json.loads(l)["args"] for l in log.read_text().splitlines()]
    assert any(c[:3] == ["api", "-X", "POST"] and c[3] == "repos/acme/demo/forks" for c in calls)
    assert not any(c[:2] == ["repo", "fork"] for c in calls)  # the flaky CLI command is no longer used
    assert pushes[0][2] == "me"
    assert any(c[:2] == ["issue", "comment"] and c[2] == "12" for c in calls)
    pr = next(c for c in calls if c[:2] == ["pr", "create"])
    assert pr[pr.index("--head") + 1].startswith("me:atlas-fixer/")


def test_tasks_md_helper(tmp_path):
    (tmp_path / "TASKS.md").write_text("# T\n- [ ] B-1 fix add\n- [ ] B-2 other\n")
    assert gitops.tasks_md_update(tmp_path, "fix add", "B-1", "https://x/pull/1")
    text = (tmp_path / "TASKS.md").read_text()
    assert "- [x] B-1 fix add (Atlas Fixer, https://x/pull/1)" in text and "- [ ] B-2 other" in text
    gitops.tasks_md_update(tmp_path, "brand new", "NOPE", None)
    assert "- [x] brand new" in (tmp_path / "TASKS.md").read_text()


def test_approve_requires_awaiting_state(make_api, demo_repo, fake_ollama):
    root, repo = demo_repo
    api = make_api(local_roots=[root.resolve()], ollama_url=fake_ollama(HAPPY).url)
    jid = submit(api, repo)
    api.wait_status(jid, {"awaiting_approval"})
    assert api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": "yes"})[0] == 400
    api.call("POST", f"/v1/jobs/{jid}/cancel")
    api.wait_status(jid, {"cancelled"})
    st, body, _ = api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": True, "update_task": False})
    assert st == 409 and not pushes


def test_failing_tests_twice_then_auto_switches_to_claude(make_api, demo_repo, fake_ollama, tmp_path, monkeypatch):
    root, repo = demo_repo
    bad = ("tool", "write_file", {"path": "calc.py", "content": "def add(a, b):\n    return a * b\n"})
    fo = fake_ollama([bad, ("text", "done"), bad, ("text", "done")])
    script = tmp_path / "fake_claude.py"
    script.write_text(FAKE_CLAUDE)
    monkeypatch.setattr(engines.shutil, "which", lambda n, path=None: sys.executable if n in ("claude", "claude.exe") else _real_which(n, path))
    orig = engines.claude_command
    monkeypatch.setattr(engines, "claude_command", lambda exe, prompt, model=None, **kw: [exe, str(script), *orig(exe, prompt, model, **kw)[1:]])
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo, engine="auto")
    api.wait_status(jid, {"awaiting_approval", "error"}, timeout=400)
    view = api.call("GET", f"/v1/jobs/{jid}")[1]
    assert view["status"] == "awaiting_approval" and view["engine"] == "claude" and view["tests_passed"] is True


def test_auto_uses_claude_when_ollama_down(make_api, demo_repo, tmp_path, monkeypatch):
    root, repo = demo_repo
    script = tmp_path / "fake_claude.py"
    script.write_text(FAKE_CLAUDE)
    monkeypatch.setattr(engines.shutil, "which", lambda n, path=None: sys.executable if n in ("claude", "claude.exe") else _real_which(n, path))
    orig = engines.claude_command
    monkeypatch.setattr(engines, "claude_command", lambda exe, prompt, model=None, **kw: [exe, str(script), *orig(exe, prompt, model, **kw)[1:]])
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-should-not-be-passed-0000")
    api = make_api(local_roots=[root.resolve()], ollama_url="http://127.0.0.1:9")
    jid = submit(api, repo, engine="auto")
    api.wait_status(jid, {"awaiting_approval", "error"}, timeout=400)
    view = api.call("GET", f"/v1/jobs/{jid}")[1]
    assert view["status"] == "awaiting_approval" and view["engine"] == "claude", view
    api.call("POST", f"/v1/jobs/{jid}/cancel")


def test_ollama_down_explicit_engine_errors(make_api, demo_repo):
    root, repo = demo_repo
    api = make_api(local_roots=[root.resolve()], ollama_url="http://127.0.0.1:9")
    jid = submit(api, repo, engine="ollama")
    assert api.wait_status(jid, {"error"}) == "error"
    err = [d for k, d in api.events(jid) if k == "error"][0]
    assert err["code"] == "engine_unavailable"


def test_claude_command_flags():
    cmd = engines.claude_command("claude", "do it")
    assert cmd[:2] == ["claude", "-p"]
    assert "--dangerously-skip-permissions" not in cmd and "--allow-dangerously-skip-permissions" not in cmd
    assert cmd[cmd.index("--output-format") + 1] == "stream-json" and "--verbose" in cmd
    assert cmd[cmd.index("--allowedTools") + 1] == "Read,Grep,Glob,Edit,Write"
    assert cmd[cmd.index("--disallowedTools") + 1] == "Bash"
    assert cmd[cmd.index("--tools") + 1] == "Read,Grep,Glob,Edit,Write"
    assert "Bash" not in cmd[cmd.index("--allowedTools") + 1]


def test_claude_env_drops_keys(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    monkeypatch.setenv("GITHUB_TOKEN", "t")
    env = engines.claude_env()
    assert "ANTHROPIC_API_KEY" not in env and "GITHUB_TOKEN" not in env


def test_cancel_running_job(make_api, demo_repo, fake_ollama, monkeypatch):
    root, repo = demo_repo
    fo = fake_ollama([("tool", "list_tree", {})] * 50)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo)
    api.call("POST", f"/v1/jobs/{jid}/cancel")
    assert api.wait_status(jid, {"cancelled", "error", "awaiting_approval"}) == "cancelled"


def test_step_budget_enforced(make_api, demo_repo, fake_ollama):
    root, repo = demo_repo
    fo = fake_ollama([("tool", "list_tree", {})] * 100)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url, max_steps=5)
    jid = submit(api, repo)
    api.wait_status(jid, {"error"})
    assert [d for k, d in api.events(jid) if k == "error"][0]["code"] == "budget_exceeded"
    assert len(fo.calls) == 10   # 5 steps per attempt, two attempts for the ollama engine


def test_no_changes_is_an_error(make_api, demo_repo, fake_ollama):
    root, repo = demo_repo
    fo = fake_ollama([("text", "nothing to do")] * 4)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo)
    api.wait_status(jid, {"error", "awaiting_approval"})
    assert [d for k, d in api.events(jid) if k == "error"][0]["code"] == "no_changes"


def test_model_cannot_escape_folder(make_api, demo_repo, fake_ollama, tmp_path):
    root, repo = demo_repo
    evil = [("tool", "write_file", {"path": "../../pwned.txt", "content": "x"}), ("tool", "read_file", {"path": "../../../etc/passwd"}), FIX,
            ("text", "ok")]
    fo = fake_ollama(evil)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo)
    api.wait_status(jid, {"awaiting_approval", "error"})
    assert not (tmp_path / "pwned.txt").exists() and not (root.parent / "pwned.txt").exists()
    tool_msgs = [m["content"] for c in fo.calls for m in c["messages"] if m["role"] == "tool"]
    assert any(m.startswith("ERROR") for m in tool_msgs)


def _real_which(n, path=None):
    return _REAL_WHICH(n, path=path)


FAKE_CLAUDE = r'''
import sys, os, json
a = sys.argv[1:]
assert a[0] == "-p" and "--dangerously-skip-permissions" not in a
assert a[a.index("--disallowedTools") + 1] == "Bash"
assert "ANTHROPIC_API_KEY" not in os.environ
open("calc.py", "w").write("def add(a, b):\n    return a + b\n")
def out(o): print(json.dumps(o), flush=True)
out({"type": "system", "subtype": "init", "model": "claude-fake"})
out({"type": "assistant", "message": {"content": [{"type": "text", "text": "Fixing."}, {"type": "tool_use", "name": "Write", "input": {"file_path": os.path.abspath("calc.py")}}]}})
out({"type": "result", "subtype": "success", "result": "Fixed add.", "usage": {"output_tokens": 20}})
'''


def test_push_failure_keeps_work_and_retry_succeeds_with_safe_pr_body(make_api, demo_repo, fake_ollama, tmp_path, monkeypatch):
    root, repo = demo_repo
    log = tmp_path / "gh.log"
    monkeypatch.setenv("FAKE_GH_LOG", str(log))
    install_fake_exe(tmp_path / "bin", "gh", FAKE_GH, monkeypatch)
    state = {"n": 0}

    def flaky_push(slug, branch, cwd, home, login=None):
        state["n"] += 1
        if state["n"] == 1:
            raise gitops.GitError("git_failed", "network down")
        pushes.append((slug, branch, login))

    monkeypatch.setattr(gitops, "git_push", flaky_push)
    fo = fake_ollama(HAPPY)
    api = make_api(local_roots=[root.resolve()], ollama_url=fo.url)
    jid = submit(api, repo, task="Fix add @octocat ```evil``` please")
    api.wait_status(jid, {"awaiting_approval"})
    assert api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": True})[0] == 202
    deadline = time.time() + 120
    job = api.srv.manager.get(jid)
    while time.time() < deadline and not any(k == "approve_failed" for _, k, _ in job.events):
        time.sleep(0.1)
    api.wait_status(jid, {"awaiting_approval", "error", "done"})
    assert job.status == "awaiting_approval" and job.dir.exists() and not pushes
    assert [d["message"] for _, k, d in job.events if k == "approve_failed"] == ["network down"]
    assert api.call("POST", f"/v1/jobs/{jid}/approve", {"open_pr": True})[0] == 202
    api.wait_status(jid, {"done", "error"})
    assert job.status == "done" and len(pushes) == 1
    pr = next(json.loads(l) for l in log.read_text().splitlines() if json.loads(l)["args"][:2] == ["pr", "create"])
    assert "@octocat" not in pr["stdin"] and "@​octocat" in pr["stdin"] and "```evil```" not in pr["stdin"]
    assert "```text" in pr["stdin"]
