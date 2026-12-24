"""The team: each agent has a job, they really work at the same time, and nobody writes into the files of another."""

import json
import re
import threading
import time

from types import SimpleNamespace

import pytest

from atlas_fixer import agents, build
from atlas_fixer.engines import EngineUnavailable, claude_command
from atlas_fixer.procs import Cancelled
from conftest import FIX
from test_build import FILES, WISH, needs_node, start


PLAN = {"why": "Four parts can be written at once.", "summary": "It shows sales.", "plan": "Logic.total(rows) returns a number",
        "agents": [{"name": "UI/UX designer", "role": "ui-ux-designer", "files": ["style.css"]}, {"name": "Developer, calculations", "role": "dev", "job": "logic", "files": ["logic.js", "data.js"], "after": []},
                   {"name": "Developer, screen", "role": "dev", "job": "screen", "files": ["index.html", "app.js"]}, {"name": "Tester", "role": "qa-engineer", "files": ["tests/"], "after": ["Developer, calculations"]}],
        "reviewers": [{"role": "qa-reviewer"}, {"role": "ux-designer", "job": "the phone"}, {"role": "security-reviewer"}]}
PARTS = {"UI/UX designer": ["style.css"], "Developer, calculations": ["logic.js", "data.js"], "Developer, screen": ["app.js", "index.html"], "Tester": ["tests/tests.js"]}


class TeamEngine:
    """Plays the lead (`lead`: what he writes on each run) and all agents. It notes who worked at the same time."""
    id, parallel = "claude", True

    def __init__(self, lead=None, parts=None, reviews=None, fail=None, slow=0.2):
        self.lead = [{agents.FILE: json.dumps(PLAN)}] if lead is None else list(lead)
        self.parts = {**{k: {f: FILES[f] for f in v} for k, v in PARTS.items()}, **(parts or {})}
        self.reviews, self.fail, self.slow = reviews or {}, dict(fail or {}), slow
        self.calls, self.seen, self.now, self.most, self.lock = [], {}, 0, 0, threading.Lock()

    def run(self, ctx):
        m = re.search(r"work at the same time: (.+?)\.\nYOUR JOB", ctx.task)
        who = m.group(1) if m else next((r for r in agents.ROLES if ctx.read_only and ctx.task.startswith(agents.ROLES[r])), "lead")
        with self.lock:
            self.calls.append((who, ctx.read_only, ctx.task + str(ctx.feedback)))
            self.now += 1
            self.most = max(self.most, self.now)
            self.seen[who] = sorted(f for f, _ in agents._files(ctx.root))
        try:
            for _ in range(int(self.slow * 100)):
                if ctx.is_cancelled():
                    raise Cancelled()
                time.sleep(0.01)
            if self.fail.get(who):
                self.fail[who] -= 1
                raise EngineUnavailable("Claude is rate limited right now." if who != "Tester" else "it broke")
            files = self.parts.get(who, {}) if who != "lead" else (self.lead.pop(0) if self.lead else {})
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
def test_the_lead_decides_on_a_team_and_it_works_at_the_same_time(go):
    e = TeamEngine()
    job = start(go(e), {**WISH, "engine": "claude"})
    assert job["status"] == "done" and job["result"]["problems"] == [] and job["result"]["checks"]["tests"] == 7
    assert e.who()[0] == "lead" and set(e.who()[1:4]) == {"UI/UX designer", "Developer, calculations", "Developer, screen"} and e.who()[4] == "Tester" and set(e.who()[5:]) == {"qa-reviewer", "ux-designer", "security-reviewer"}
    assert e.most == 3 and "logic.js" in e.seen["Tester"]                  # the tester waited, and saw the finished calculations
    assert [a["state"] for a in job["agents"]] == ["done"] * 8 and job["agents"][0]["note"] == PLAN["why"]
    assert job["result"]["summary"] == "It shows sales."
    assert [r for w, r, _ in e.calls if w in ("qa-reviewer", "ux-designer", "security-reviewer")] == [True] * 3
    assert "Logic.total(rows)" in e.calls[1][2]


@needs_node
def test_a_small_wish_is_done_by_one(go):
    e = TeamEngine(lead=[FILES])
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    assert job["status"] == "done" and set(e.who()) == {"lead"} and [(a["name"], a["note"]) for a in job["agents"]] == [("Task manager", "")]
    e.lead, e.calls = [{"app.js": FILES["app.js"] + "// new", agents.FILE: json.dumps({"reviewers": [{"role": "security-reviewer"}]})}], []
    start(api, {"project": job["result"]["project"], "change": "x", "engine": "claude"})
    assert e.who() == ["lead", "security-reviewer"]                                 # he did it alone, and asked for one reviewer
    assert not (api.root / job["result"]["project"] / agents.FILE).exists()


@needs_node
def test_a_change_can_have_a_team_too(go):
    e = TeamEngine(lead=[FILES])
    api = go(e)
    name = start(api, {**WISH, "engine": "claude"})["result"]["project"]
    plan = {"plan": "p", "agents": [{"name": "A", "job": "a", "files": ["style.css"]}, {"name": "B", "job": "b", "files": ["parts/"]}]}
    e.lead, e.calls = [{agents.FILE: json.dumps(plan)}], []
    e.parts = {"A": {"style.css": "/* a */"}, "B": {"parts/b.css": "/* b */"}}
    assert start(api, {"project": name, "change": "x", "engine": "claude"})["result"]["problems"] == []
    assert (api.root / name / "style.css").read_text() == "/* a */" and (api.root / name / "parts/b.css").exists()


def team_of(tmp_path, engine, seconds=60):
    job = SimpleNamespace(dir=tmp_path / "job", agents=[], procs=set(), emit=lambda *a: None, stop=False, summary="")
    job.is_cancelled = lambda: job.stop
    (tmp_path / "work").mkdir(parents=True)
    return job, agents.Team(job, engine, time.monotonic() + seconds), tmp_path / "work"


def many(n):
    return tuple(agents.Agent(f"a{i}", f"a{i}", f"work at the same time: a{i}.\nYOUR JOB", (f"f{i}.txt",)) for i in range(n))


def test_there_is_no_fixed_number(tmp_path, monkeypatch):
    monkeypatch.setattr(agents, "free_memory", lambda: 64_000_000_000)
    e = TeamEngine(parts={f"a{i}": {f"f{i}.txt": str(i)} for i in range(40)}, slow=0.6)
    job, team, work = team_of(tmp_path, e)
    assert team.write(many(40), work, "", lambda: "", lambda p: None) == [] and len(list(work.iterdir())) == 40
    assert e.most > 25                                                     # all of them together, not in small groups


def test_little_memory_means_fewer_at_once(tmp_path, monkeypatch):
    e = TeamEngine(parts={f"a{i}": {f"f{i}.txt": str(i)} for i in range(6)}, slow=0.05)
    monkeypatch.setattr(agents, "free_memory", lambda: 2_000_000_000 - e.now * agents.MEMORY_EACH)
    job, team, work = team_of(tmp_path, e)
    assert team.write(many(6), work, "", lambda: "", lambda p: None) == [] and 1 < e.most <= 4 and len(list(work.iterdir())) == 6


def test_when_claude_is_busy_the_rest_waits(tmp_path, monkeypatch):
    monkeypatch.setattr(agents, "PAUSE_S", 0.3)
    e = TeamEngine(parts={f"a{i}": {f"f{i}.txt": str(i)} for i in range(5)}, fail={"a3": 1, "a4": 2}, slow=0.05)
    job, team, work = team_of(tmp_path, e)
    assert team.write(many(5), work, "", lambda: "", lambda p: None) == [] and len(list(work.iterdir())) == 5
    assert e.who().count("a4") == 3 and all(a["state"] == "done" for a in job.agents)


def test_a_used_up_plan_stops_at_once(tmp_path):
    e = TeamEngine(slow=0)
    e.run = lambda ctx: (_ for _ in ()).throw(EngineUnavailable("Your Claude usage limit is reached."))
    job, team, work = team_of(tmp_path, e)
    with pytest.raises(EngineUnavailable, match="usage limit"):
        team.write(many(5), work, "", lambda: "", lambda p: None)
    assert {a["state"] for a in job.agents} == {"stopped"}


@pytest.mark.parametrize("change,says", [
    ("{", "not valid JSON"), ([], "must be"), ({"agents": [1]}, "must be"), ({"plan": ""}, "is empty"), ({"agents": PLAN["agents"][:1]}, "no team"),
    ({"agents": [{"name": "A", "job": "x", "files": ["src/"]}, {"name": "B", "job": "y", "files": ["SRC/b.js"]}]}, "belongs to A and to B"),
    ({"agents": [{"name": "A", "job": "x", "files": ["a"]}, {"name": "a", "job": "y", "files": ["b"]}]}, "two agents have the name"),
    ({"agents": [{"name": "A", "job": "x", "files": ["a"], "after": ["B"]}, {"name": "B", "job": "y", "files": ["b"], "after": ["A"]}]}, "wait for each other"),
    ({"agents": [{"name": "A", "job": "x", "files": ["a"], "after": ["Z"]}, {"name": "B", "job": "y", "files": ["b"]}]}, "not in the list"),
    *(({"agents": [{"name": "A", "job": "x", "files": [f]}, {"name": "B", "job": "y", "files": ["b"]}]}, "of A") for f in ("../x", "/etc/x", ".git/hooks/x", ".env", "C:/x")),
])
def test_a_plan_that_cannot_work_is_explained(tmp_path, change, says):
    text = change if isinstance(change, str) else json.dumps({**PLAN, **change} if isinstance(change, dict) else change)
    with pytest.raises(ValueError, match=says):
        agents.read_plan(text, tmp_path)


@needs_node
def test_a_bad_plan_is_written_again(go):
    e = TeamEngine(lead=[{agents.FILE: "{"}, {agents.FILE: json.dumps(PLAN)}])
    assert start(go(e), {**WISH, "engine": "claude"})["result"]["problems"] == []
    assert e.who()[:2] == ["lead", "lead"] and "not valid JSON" in e.calls[1][2]


def test_nobody_writes_into_the_files_of_another(go):
    e = TeamEngine(parts={"UI/UX designer": {"style.css": "/* mine */", "app.js": "broken(", "kit.js": "evil", "extra.js": "x", agents.FILE: "{}"}})
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    d = api.root / job["result"]["project"]
    assert (d / "style.css").read_text() == "/* mine */" and (d / "app.js").read_text() == FILES["app.js"]
    assert (d / "kit.js").read_bytes() == (build.KIT / "kit.js").read_bytes() and not (d / "extra.js").exists() and not (d / agents.FILE).exists()


@needs_node
def test_parts_that_do_not_fit_are_joined_by_the_lead(go):
    e = TeamEngine(lead=[{agents.FILE: json.dumps(PLAN)}, {"logic.js": FILES["logic.js"]}], parts={"Developer, calculations": {"logic.js": "globalThis.Logic = {};", "data.js": FILES["data.js"]}})
    job = start(go(e), {**WISH, "engine": "claude"})
    assert job["result"]["problems"] == [] and e.who().count("lead") == 2


@needs_node
def test_an_agent_that_cannot_work_does_not_stop_the_others(go):
    e = TeamEngine(lead=[{agents.FILE: json.dumps(PLAN)}, {"tests/tests.js": FILES["tests/tests.js"]}], fail={"Tester": 9})
    job = start(go(e), {**WISH, "engine": "claude"})
    assert job["result"]["problems"] == [] and next(a for a in job["agents"] if a["id"] == "tester")["state"] == "stopped"
    assert "This part was not finished: Tester (tests/)" in [t for w, _, t in e.calls if w == "lead"][1]


@needs_node
def test_findings_are_repaired_and_a_bad_repair_is_thrown_away(go):
    say = {"qa-reviewer": "Here:\n- logic.js: growth is wrong for one month\n* app.js: no message when empty\nnice work", "security-reviewer": "OK"}
    e = TeamEngine(lead=[{agents.FILE: json.dumps(PLAN)}, {"style.css": "/* better */"}], reviews=say)
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    fix = [t for w, _, t in e.calls if w == "lead"][1]
    assert "QA reviewer: logic.js: growth is wrong" in fix and "no message when empty" in fix and "nice work" not in fix
    assert (api.root / job["result"]["project"] / "style.css").read_text() == "/* better */"
    assert next(a for a in job["agents"] if a["id"] == "review-qa-reviewer")["note"] == "2 findings"
    e = TeamEngine(lead=[{agents.FILE: json.dumps(PLAN)}, {"logic.js": "globalThis.Logic = {"}], reviews=say)
    api = go(e)
    job = start(api, {**WISH, "engine": "claude"})
    assert job["result"]["problems"] == [] and (api.root / job["result"]["project"] / "logic.js").read_text() == FILES["logic.js"]


def test_stop_stops_all_of_them(go):
    e = TeamEngine(slow=30)
    e.slow = 0.2
    api = go(e)
    jid = api.call("POST", "/v1/builds", {**WISH, "engine": "claude"})[1]["id"]
    time.sleep(0.1)
    e.slow = 30
    time.sleep(1)
    assert e.now == 3
    api.call("POST", f"/v1/jobs/{jid}/cancel", {})
    assert api.wait_status(jid, {"cancelled"}, 20) == "cancelled" and e.now == 0


def test_a_local_model_gets_no_team():
    from atlas_fixer.engines import ClaudeEngine, OllamaEngine
    assert agents.can_team(ClaudeEngine()) and not agents.can_team(OllamaEngine("http://127.0.0.1:1", None))


def test_a_reviewer_has_no_tool_that_writes():
    cmd = claude_command("claude", "p", read_only=True)
    assert cmd[cmd.index("--tools") + 1] == cmd[cmd.index("--allowedTools") + 1] == "Read,Grep,Glob" and "Write" in cmd[cmd.index("--disallowedTools") + 1]


def test_findings():
    assert agents.findings("OK") == [] and agents.findings("") == []
    assert agents.findings("- a.js: too   long line\n2) b.js: second one\ntext\n" + "- x.js: again\n" * 9)[:2] == ["a.js: too long line", "b.js: second one"]


# ---- a code job
CODE = {"plan": "add(a, b) returns the sum", "agents": [{"name": "Fixer", "job": "x", "files": ["calc.py"]}, {"name": "Writer", "role": "docs-writer", "files": ["docs/"]}], "reviewers": [{"role": "qa-reviewer"}]}


def code_job(make_api, demo_repo, e, **more):
    root, repo = demo_repo
    api = make_api(local_roots=[root.resolve()])
    api.srv.manager._pick_engines = lambda *a: [e]
    jid = api.call("POST", "/v1/jobs", {"task": "fix add", "repo": str(repo), "engine": "claude", "trust_repo": True, **more})[1]["id"]
    api.wait_status(jid, {"awaiting_approval", "error"}, 60)
    return api.call("GET", f"/v1/jobs/{jid}")[1], api.srv.manager.get(jid).repo_dir


@pytest.mark.parametrize("repair,want", [({"calc.py": "def add(a, b):\n    return b + a\n"}, "return b + a"), ({"calc.py": "def add(a, b):\n    return 0\n", "junk.py": "x"}, "return a + b"), ({}, "return a + b")])
def test_a_code_job_can_have_a_team_too(make_api, demo_repo, repair, want):
    e = TeamEngine(lead=[{agents.FILE: json.dumps(CODE)}, repair], parts={"Fixer": {"calc.py": FIX[2]["content"], "other.py": "x"}, "Writer": {"docs/calc.md": "add"}}, reviews={"qa-reviewer": "- calc.py: order of the numbers"})
    job, d = code_job(make_api, demo_repo, e)
    assert job["status"] == "awaiting_approval" and job["files"] == ["calc.py", "docs/calc.md"] and job["tests_passed"] is True
    assert want in (d / "calc.py").read_text() and e.who() [0] == "lead" and set(e.who()[1:3]) == {"Fixer", "Writer"} and e.who()[3:] == ["qa-reviewer", "lead"]
    assert "def add" in e.calls[3][2]


def test_a_small_code_job_is_done_by_one(make_api, demo_repo):
    e = TeamEngine(lead=[{"calc.py": FIX[2]["content"]}])
    job, _ = code_job(make_api, demo_repo, e)
    assert e.who() == ["lead"] and job["files"] == ["calc.py"]


def test_the_team_can_be_switched_off(make_api, demo_repo):
    e = TeamEngine(lead=[{"calc.py": FIX[2]["content"]}])
    job, _ = code_job(make_api, demo_repo, e, team=False)
    assert agents.FILE not in e.calls[0][2] and job["agents"] == []
    assert make_api(local_roots=[demo_repo[0].resolve()]).call("POST", "/v1/jobs", {"task": "x", "repo": str(demo_repo[1]), "trust_repo": True, "team": "yes"})[0] == 400


def test_the_owners_agents_are_all_there():
    for r in ("architect dev backend-dev backend-dotnet frontend-dev database matching-engine ui-ux-designer ux-designer code-reviewer security-reviewer qa-engineer qa-reviewer devops docs-writer").split():
        assert r in agents.ROLES and r in agents.LEAD
    assert "TASK MANAGER" in agents.LEAD


def test_the_agents_of_a_repository_and_an_architect(tmp_path):
    tmp_path, out = tmp_path / "repo", tmp_path
    d = tmp_path / ".claude" / "agents"
    d.mkdir(parents=True)
    (d / "payroll.md").write_text("---\nname: payroll\ntools: Bash\n---\nYou know payroll.")
    e = TeamEngine(lead=[{agents.FILE: json.dumps({"plan": "p", "agents": [{"role": "architect", "files": [agents.PLAN_FILE]}, {"role": "payroll", "files": ["pay.py"], "after": ["Architect"]}]})}],
                   parts={"Architect": {agents.PLAN_FILE: "exact"}, "Payroll": {"pay.py": "1"}})
    job, team, _ = team_of(out, e)
    run = lambda said: e.run(SimpleNamespace(task=said, root=tmp_path, read_only=False, feedback=None, is_cancelled=lambda: False))  # noqa: E731
    assert team.lead(run, tmp_path, "x", lambda: "", lambda p: None) == []
    assert e.who() == ["lead", "Architect", "Payroll"] and "its own agents that you can name as role: payroll" in e.calls[0][2]
    assert agents.PLAN_FILE in e.seen["Payroll"] and "You know payroll." in e.calls[2][2] and "tools: Bash" not in e.calls[2][2]
    assert (tmp_path / "pay.py").exists() and not (tmp_path / agents.PLAN_FILE).exists()


def reviewed(make_api, demo_repo, repair, **more):
    """A finished change, one finding, and a repair that is a function."""
    root, repo = demo_repo
    e = TeamEngine(lead=[{"calc.py": FIX[2]["content"], agents.FILE: json.dumps({"reviewers": [{"role": "qa-reviewer"}]})}], reviews={"qa-reviewer": "- calc.py: look again"}, **more)
    real = e.run
    e.run = lambda ctx: repair(ctx.root) if ctx.task.startswith("Reviewers read") else real(ctx)
    return e, code_job(make_api, demo_repo, e)


def test_a_repair_that_is_taken_back_leaves_every_other_file(make_api, demo_repo):
    import subprocess
    _, repo = demo_repo
    (repo / "gr\u00f6\u00dfe.txt").write_text("mine")
    subprocess.run(["git", "add", "-A"], cwd=repo, check=True)
    subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "x"], cwd=repo, check=True)

    def repair(d):
        (d / "gr\u00f6\u00dfe.txt").write_text("broken")
        (d / ".env").write_text("X=1")
        (d / "calc.py").write_text("def add(a, b):\n    return 0\n")
        return ""
    _, (job, d) = reviewed(make_api, demo_repo, repair)
    assert job["status"] == "awaiting_approval" and job["files"] == ["calc.py"] and (d / "gr\u00f6\u00dfe.txt").read_text() == "mine" and not (d / ".env").exists()


def test_half_a_repair_is_taken_back(make_api, demo_repo):
    def repair(d):
        (d / "half.py").write_text("x = 1")
        raise EngineUnavailable("gone")
    _, (job, d) = reviewed(make_api, demo_repo, repair)
    assert job["status"] == "awaiting_approval" and job["files"] == ["calc.py"] and job["tests_passed"] is True and not (d / "half.py").exists()


@pytest.mark.parametrize("error,state", [(RuntimeError("x"), "stopped"), (EngineUnavailable("x"), "stopped"), ("time", "stopped")])
def test_a_reviewer_that_fails_is_not_nothing_found(tmp_path, error, state):
    from atlas_fixer.engines import BudgetExceeded
    e = TeamEngine()

    def run(ctx):
        raise BudgetExceeded("time") if error == "time" else error
    e.run = run
    job, team, work = team_of(tmp_path, e)
    team.reviewers = agents.read_plan(json.dumps({"reviewers": [{"role": "qa-reviewer"}]}), work).reviewers
    assert team.review(work, "", "", None) is None and [(a["state"], a["note"]) for a in job.agents][0][0] == state and "nothing found" not in job.agents[0]["note"]
