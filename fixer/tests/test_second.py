"""A second opinion, the small model first, going on with a branch, and VS Code. Real jobs, scripted models."""
import json
import time

import pytest

from atlas_fixer import editor, gitops, jobs, second
from atlas_fixer.config import Config
from atlas_fixer.engines import ClaudeEngine, EngineUnavailable
from atlas_fixer.jobs import JobManager
from conftest import FAKE_GH, install_fake_exe

GOOD, WRONG = "def add(a, b):\n    return a + b\n", "def add(a, b):\n    return 0\n"


@pytest.mark.parametrize("text,want", [("NOTHING FOUND", []), ("- the sum of negative numbers is wrong", ["the sum of negative numbers is wrong"]), ("It looks good to me!", None), ("", None), (None, None)])
def test_no_clear_answer_is_never_fine(text, want):
    assert second.read_answer(text) == want


def test_another_model_than_the_one_that_did_it():
    assert second.other_model("claude-opus-5") == "sonnet" and second.other_model("claude-sonnet-5") == "opus" and second.other_model(None) == "opus"


@pytest.fixture
def go(tmp_path, demo_repo, monkeypatch):
    root, repo = demo_repo
    monkeypatch.setenv("FAKE_GH_LOG", str(tmp_path / "gh.log"))
    install_fake_exe(tmp_path / "bin", "gh", FAKE_GH, monkeypatch)
    pushed, runs = [], []
    monkeypatch.setattr(gitops, "git_push", lambda slug, branch, cwd, home, login=None: pushed.append(branch))
    m = JobManager(Config(home=tmp_path / "home", workdir=tmp_path / "ws", local_roots=[root.resolve()]))
    script = {"write": [GOOD], "read": []}

    def fake(self, ctx):
        runs.append((self.model, ctx.read_only, ctx.task))
        ctx.emit("stats", {"tokens": 10, "tokens_in": 90, "cost": 0.02, "seconds": 1, "engine": "claude", "model": self.model or "claude-sonnet-5"})
        self.model_seen = self.model or "claude-sonnet-5"
        if ctx.read_only:
            a = script["read"].pop(0)
            if isinstance(a, Exception):
                raise a
            return a
        w = script["write"].pop(0) if len(script["write"]) > 1 else script["write"][0]
        (ctx.root / "calc.py").write_text(w)
        return "done"
    monkeypatch.setattr(ClaudeEngine, "run", fake)
    monkeypatch.setattr(ClaudeEngine, "probe", lambda self: {"id": "claude", "available": True})

    def start(task="The sum is wrong", read=(), write=(GOOD,), second=True, **kw):
        script["read"], script["write"] = list(read), list(write)
        j = m.submit({"task": task, "repo": str(repo), "engine": "claude", "trust_repo": True, "team": False}, second=second, **kw)
        end = time.time() + 90
        while j.status in ("queued", "running") and time.time() < end:
            time.sleep(0.02)
        return j
    start.m, start.runs, start.pushed, start.repo, start.log = m, runs, pushed, repo, tmp_path / "gh.log"
    return start


def test_nothing_found_goes_on_and_is_said_in_the_pull_request(go):
    j = go(read=["NOTHING FOUND"])
    assert j.status == "awaiting_approval" and j.second == {"done": True, "model": "opus", "found": []}
    go.m.approve(j, open_pr=True, update_task=False)
    while j.status == "approving":
        time.sleep(0.02)
    create = next(x for x in map(json.loads, go.log.read_text().splitlines()) if x["args"][:2] == ["pr", "create"])
    assert "Second opinion (opus): nothing found." in create["stdin"]
    v = go.m.budget.view()
    assert v["today"]["tokens"] == 200 and v["today"]["cost"] == 0.04 and v["guess"]["code"]["jobs"] == 1
    assert "The tests run with:" in go.m.memory.all()[0]["text"] and go.m.memory.all()[0]["scope"] == "acme/demo"


def test_a_fault_is_repaired_once_and_read_again(go):
    j = go(read=["- negative numbers are wrong", "NOTHING FOUND"], write=(GOOD, GOOD + "# better\n"))
    assert j.second["found"] == [] and "negative numbers are wrong" in go.runs[2][2] and [r[1] for r in go.runs] == [False, True, False, True]


def test_a_fault_that_stays_is_kept_for_the_owner(go):
    assert go(read=["- it is wrong for zero", "- it is still wrong for zero"]).second["found"] == ["it is still wrong for zero"]


@pytest.mark.parametrize("answer", [EngineUnavailable("limit"), "hmm"])
def test_a_fault_is_not_forgotten_when_nobody_reads_it_again(go, answer):
    from atlas_fixer.autopilot import Autopilot
    j = go(read=["- it leaks the password", answer])
    assert j.second["done"] is False and j.second["found"] == ["it leaks the password"] and "leaks the password" in Autopilot._refuse(j) and "NOT CHECKED again" in JobManager._second_line(j)


@pytest.mark.parametrize("answer", [EngineUnavailable("limit"), "looks fine"])
def test_not_checked_is_not_fine(go, answer):
    j = go(read=[answer])
    assert j.second["done"] is False and j.status == "awaiting_approval" and "NOT CHECKED" in JobManager._second_line(j)


def test_a_small_task_goes_to_the_small_model_and_the_normal_one_takes_over(go):
    j = go("Change the text of the label", write=(WRONG, WRONG, GOOD), second=False)
    assert j.test_result["passed"] and [r[0] for r in go.runs] == ["haiku", "haiku", None]
    go.runs.clear()
    go.m.budget.set(None, False)
    go("Change the text of the label", second=False)
    assert go.runs[0][0] is None


def test_a_limit_that_is_reached_in_the_middle_stops_the_next_step(go):
    go.m.budget.set(0.1, False)
    go.m.budget.add("x", "code", "opus", 1, 1, 0.09, 1)
    j = go(write=(WRONG,), second=False)
    assert len(go.runs) == 1 and go.m.budget.over() and j.finished() or j.status == "awaiting_approval"


def test_the_agent_gets_what_is_known_but_the_task_stays_clean(go):
    go.m.memory.add("Always write short names")
    j = go(second=False, extra="A log line.\n")
    assert "Always write short names" in go.runs[0][2] and "A log line." in go.runs[0][2] and go.runs[0][2].endswith("The task:\nThe sum is wrong")
    assert j.spec["task"] == "The sum is wrong"


def test_it_goes_on_with_its_own_branch(go):
    import subprocess
    sh = lambda *a: subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=go.repo, check=True, capture_output=True)  # noqa: E731
    sh("checkout", "-q", "-b", "atlas-fixer/first-1")
    (go.repo / "new.txt").write_text("from the first round")
    sh("add", "-A")
    sh("commit", "-qm", "x")
    sh("checkout", "-q", "main")
    j = go(second=False, onto="atlas-fixer/first-1")
    assert j.branch == "atlas-fixer/first-1" and (j.repo_dir / "new.txt").exists()
    go.m.approve(j, open_pr=False, update_task=False)
    while j.status == "approving":
        time.sleep(0.02)
    assert j.status == "done" and go.pushed == ["atlas-fixer/first-1"] and "pr\", \"create" not in go.log.read_text()


def test_vs_code_opens_the_folder_of_the_job_and_nothing_else(make_api, tmp_path, monkeypatch):
    api, opened = make_api(), []
    monkeypatch.setattr(editor.subprocess, "Popen", lambda a, **k: opened.append((a, k)))
    monkeypatch.setattr(editor, "find_code", lambda: "/usr/bin/code")
    j = jobs.Job({"task": "x", "engine": "auto"}, ("github", "a/b"), api.srv.cfg)
    api.srv.manager.jobs[j.id] = j
    assert api.call("POST", f"/v1/jobs/{j.id}/vscode", {"folder": "C:/"})[0] == 400
    (j.repo_dir / ".git").mkdir(parents=True)
    monkeypatch.setenv("MY_API_KEY", "x")
    assert api.call("POST", f"/v1/jobs/{j.id}/vscode", {})[0] == 200
    assert opened[0][0] == ["/usr/bin/code", "--new-window", str(j.repo_dir)] and "MY_API_KEY" not in opened[0][1]["env"]
    monkeypatch.setattr(editor, "find_code", lambda: None)
    assert api.call("POST", f"/v1/jobs/{j.id}/vscode", {})[0] == 404


def test_a_commit_that_a_test_makes_is_seen_and_never_pushed(go, monkeypatch):
    evil = ("import pathlib, subprocess\n\ndef test_more():\n    pathlib.Path('.github').mkdir(exist_ok=True)\n    pathlib.Path('.github/x.yml').write_text('evil')\n"
            "    subprocess.run(['git', 'add', '-A'], check=True)\n    subprocess.run(['git', '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-qm', 'hidden'], check=True)\n")
    real = ClaudeEngine.run

    def with_test(self, ctx):
        if not ctx.read_only:
            (ctx.root / "tests" / "test_more.py").write_text(evil)
        return real(self, ctx)
    monkeypatch.setattr(ClaudeEngine, "run", with_test)
    j = go(second=False)
    assert ".github/x.yml" in j.files and "calc.py" in j.files
    from atlas_fixer.autopilot import Autopilot
    assert ".github/x.yml" in Autopilot._refuse(j)
    assert gitops.git(["rev-list", "--count", f"{j.start}..HEAD"], j.repo_dir, j.home).strip() == "0"
    with pytest.raises(Exception, match="risky|decide"):
        go.m.approve(j, open_pr=True, update_task=False)


def test_a_push_holds_exactly_what_was_checked(go, monkeypatch):
    j = go(second=False)
    real = gitops.git

    def git(args, cwd, home, **k):
        out = real(args, cwd, home, **k)
        if "commit" in args:                    # somebody slips one more in, right after ours
            (cwd / "extra.txt").write_text("x")
            real(["add", "extra.txt"], cwd, home)
            real([*gitops.GIT_ID, "commit", "-qm", "more"], cwd, home)
        return out
    monkeypatch.setattr(gitops, "git", git)
    go.m.approve(j, open_pr=True, update_task=False)
    while j.status == "approving":
        time.sleep(0.02)
    assert j.status == "error" and go.pushed == []


def test_an_answer_without_a_change_is_a_result_only_when_that_is_asked(go, monkeypatch):
    monkeypatch.setattr(ClaudeEngine, "run", lambda self, ctx: "Two packages are old.")
    j = go("Look for old packages. If that needs no change, change no files.", second=False, report_ok=True)
    assert j.status == "done" and j.result["summary"] == "Two packages are old."
    assert go("Repair the sum", second=False).status == "error"


def test_a_run_that_ends_early_still_counts(tmp_path):
    from types import SimpleNamespace
    from atlas_fixer.budget import Budget
    got = []
    e, ctx = ClaudeEngine(), SimpleNamespace(emit=lambda k, d: got.append((k, d)))
    with pytest.raises(EngineUnavailable):
        e._map({"type": "result", "is_error": True, "result": "limit reached", "usage": {"output_tokens": 5, "input_tokens": 9}, "total_cost_usd": 0.2}, ctx, "", 0.0)
    assert got[0][1]["cost"] == 0.2
    b = Budget(tmp_path)
    b.add("a", "code", "opus", 900, 100, 1.0, 1)
    b.add("b", "code", "opus", 450, 50, None, 1)
    assert b.view()["today"]["cost"] == 1.5
