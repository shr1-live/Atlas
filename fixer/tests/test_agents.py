"""The team: each agent has a job, they really work at the same time, and nobody writes into the files of another."""

import threading
import time

import pytest

from atlas_fixer import agents, build
from atlas_fixer.engines import EngineUnavailable, claude_command
from conftest import FIX
from test_build import FILES, WISH, needs_node, start


class TeamEngine:
    """Plays all agents. `parts` says what each of them writes; it notes who worked at the same time."""
    id, parallel = "claude", True

    def __init__(self, parts=None, reviews=None, alone=None, fail=()):
        self.parts = {"planner": {"PLAN.md": "the plan"}, "designer": {"style.css": FILES["style.css"]}, "logic": {"logic.js": FILES["logic.js"], "data.js": FILES["data.js"]},
                      "screen": {"app.js": FILES["app.js"], "index.html": FILES["index.html"]}, "tester": {"tests/tests.js": FILES["tests/tests.js"]}, **(parts or {})}
        self.reviews, self.alone, self.fail = reviews or {}, list(alone or []), fail
        self.calls, self.now, self.most, self.lock = [], 0, 0, threading.Lock()

    def run(self, ctx):
        who = next((a.id for a in agents.ALL if ctx.task.startswith(a.task)), "developer")
        with self.lock:
            self.calls.append((who, ctx.read_only, ctx.task))
            self.now += 1
            self.most = max(self.most, self.now)
        try:
            for _ in range(20):
                if ctx.is_cancelled():
                    from atlas_fixer.procs import Cancelled
                    raise Cancelled()
                time.sleep(0.01)
            if who in self.fail:
                raise EngineUnavailable("Claude is rate limited right now.")
            files = self.parts.get(who, {}) if who != "developer" else (self.alone.pop(0) if self.alone else {})
            for f, t in files.items():
                (ctx.root / f).parent.mkdir(parents=True, exist_ok=True)
                (ctx.root / f).write_text(t)
            return self.reviews.get(who, "OK") if ctx.read_only else f"words of {who}"
        finally:
            with self.lock:
                self.now -= 1

    def who(self):
        return [w for w, _, _ in self.calls]


@pytest.fixture
def go(make_api, tmp_path):
    def make(engine):
        api = make_api(projects=tmp_path / "Atlas Projects")
        api.root = tmp_path / "Atlas Projects"
        api.srv.manager._pick_engines = lambda *a: [engine]
        return api
    return make


@needs_node
def test_a_team_builds_an_app_at_the_same_time(go):
    e = TeamEngine()
    job = start(go(e), {**WISH, "engine": "claude"})
    assert job["status"] == "done" and job["result"]["problems"] == [] and job["result"]["checks"]["tests"] == 7
    assert e.who()[0] == "planner" and set(e.who()[1:5]) == {"designer", "logic", "screen", "tester"} and set(e.who()[5:]) == {"qa", "ux", "security"}
    assert e.most == 4
    assert [a["state"] for a in job["agents"]] == ["done"] * 8 and job["agents"][0]["name"] == "Planner"
    assert job["result"]["summary"] == "words of screen"
    assert [r for w, r, _ in e.calls if w in ("qa", "ux", "security")] == [True] * 3


def test_nobody_writes_into_the_files_of_another(go):
    e = TeamEngine(parts={"designer": {"style.css": "/* mine */", "app.js": "broken(", "kit.js": "evil", "extra.js": "x"}})
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    d = api.root / job["result"]["project"]
    assert (d / "style.css").read_text() == "/* mine */" and (d / "app.js").read_text() == FILES["app.js"]
    assert (d / "kit.js").read_bytes() == (build.KIT / "kit.js").read_bytes() and not (d / "extra.js").exists() and not (d / "PLAN.md").exists()


@needs_node
def test_parts_that_do_not_fit_are_joined_by_one_developer(go):
    e = TeamEngine(parts={"logic": {"logic.js": "globalThis.Logic = {};", "data.js": FILES["data.js"]}}, alone=[{"logic.js": FILES["logic.js"]}])
    job = start(go(e), {**WISH, "engine": "claude"})
    assert job["result"]["problems"] == [] and e.who().count("developer") == 1


@needs_node
def test_findings_are_repaired_and_a_bad_repair_is_thrown_away(go):
    say = {"qa": "Here:\n- logic.js: growth is wrong for one month\n* app.js: no message when empty\nnice work", "security": "OK"}
    e = TeamEngine(reviews=say, alone=[{"style.css": "/* better */"}])
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    fix = next(t for w, _, t in e.calls if w == "developer")
    assert "QA reviewer: logic.js: growth is wrong" in fix and "no message when empty" in fix and "nice work" not in fix
    assert (api.root / job["result"]["project"] / "style.css").read_text() == "/* better */"
    assert next(a for a in job["agents"] if a["id"] == "qa")["note"] == "2 findings"
    e = TeamEngine(reviews=say, alone=[{"logic.js": "globalThis.Logic = {"}])
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    assert job["result"]["problems"] == [] and (api.root / job["result"]["project"] / "logic.js").read_text() == FILES["logic.js"]


@needs_node
@pytest.mark.parametrize("fail", [("planner",), ("tester",), ("qa", "ux", "security")])
def test_an_agent_that_cannot_work_does_not_stop_the_job(go, fail):
    e = TeamEngine(fail=fail, alone=[FILES])
    job = start(go(e), {**WISH, "engine": "claude"})
    assert job["status"] == "done" and job["result"]["problems"] == []
    assert next(a for a in job["agents"] if a["id"] == fail[0])["state"] == "stopped"


def test_stop_stops_all_of_them(go):
    e = TeamEngine()
    e.run = lambda ctx, real=e.run: [real(ctx) for _ in range(500)][0]
    api = go(e)
    jid = api.call("POST", "/v1/builds", {**WISH, "engine": "claude"})[1]["id"]
    time.sleep(0.5)
    api.call("POST", f"/v1/jobs/{jid}/cancel", {})
    assert api.wait_status(jid, {"cancelled"}, 20) == "cancelled" and e.now == 0


def test_a_change_has_one_developer_and_the_reviewers(go):
    e = TeamEngine()
    api = go(e)
    name = start(api, {**WISH, "engine": "claude"})["result"]["project"]
    e.calls.clear()
    e.alone = [{"app.js": FILES["app.js"] + "// new"}]
    assert start(api, {"project": name, "change": "x", "engine": "claude"})["status"] == "done"
    assert e.who()[0] == "developer" and set(e.who()[1:]) == {"qa", "ux", "security"}


def test_a_local_model_gets_no_team():
    from atlas_fixer.engines import ClaudeEngine, OllamaEngine
    assert agents.can_team(ClaudeEngine()) and not agents.can_team(OllamaEngine("http://127.0.0.1:1", None))


def test_a_reviewer_has_no_tool_that_writes():
    cmd = claude_command("claude", "p", read_only=True)
    assert cmd[cmd.index("--tools") + 1] == cmd[cmd.index("--allowedTools") + 1] == "Read,Grep,Glob" and "Write" in cmd[cmd.index("--disallowedTools") + 1]


def test_findings():
    assert agents.findings("OK") == [] and agents.findings("") == []
    assert agents.findings("- a.js: too   long line\n2) b.js: second one\ntext\n" + "- x.js: again\n" * 9)[:2] == ["a.js: too long line", "b.js: second one"]
    assert len(agents.findings("- x.js: again\n" * 9)) == agents.MAX_FINDINGS


# ---- a code job with "team": true
@pytest.mark.parametrize("repair,want", [({"calc.py": "def add(a, b):\n    return b + a\n"}, "return b + a"), ({"calc.py": "def add(a, b):\n    return 0\n", "junk.py": "x"}, "return a + b"), ({}, "return a + b")])
def test_a_code_job_can_have_the_reviewers_too(make_api, demo_repo, repair, want):
    root, repo = demo_repo
    e = TeamEngine(reviews={"qa": "- calc.py: order of the numbers"}, alone=[{"calc.py": FIX[2]["content"]}, repair])
    api = make_api(local_roots=[root.resolve()])
    api.srv.manager._pick_engines = lambda *a: [e]
    api.srv.manager.claude = e
    jid = api.call("POST", "/v1/jobs", {"task": "fix add", "repo": str(repo), "engine": "claude", "trust_repo": True, "team": True})[1]["id"]
    api.wait_status(jid, {"awaiting_approval", "error"}, 60)
    job = api.call("GET", f"/v1/jobs/{jid}")[1]
    assert job["status"] == "awaiting_approval" and job["files"] == ["calc.py"] and job["tests_passed"] is True
    assert want in (api.srv.manager.get(jid).repo_dir / "calc.py").read_text()
    assert set(e.who()[1:4]) == {"qa", "ux", "security"} and "def add" in e.calls[1][2]


def test_no_team_without_asking(make_api, demo_repo):
    root, repo = demo_repo
    e = TeamEngine(alone=[{"calc.py": FIX[2]["content"]}])
    api = make_api(local_roots=[root.resolve()])
    api.srv.manager._pick_engines = lambda *a: [e]
    jid = api.call("POST", "/v1/jobs", {"task": "fix add", "repo": str(repo), "engine": "claude", "trust_repo": True})[1]["id"]
    api.wait_status(jid, {"awaiting_approval", "error"}, 60)
    assert e.who() == ["developer"]
    assert api.call("POST", "/v1/jobs", {"task": "x", "repo": str(repo), "trust_repo": True, "team": "yes"})[0] == 400
