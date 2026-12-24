"""Self-repair: what it takes on, what it never does. GitHub is a small stand-in; the jobs are real ones with a scripted model."""
import json
import re
import time

import pytest

from atlas_fixer import autopilot, gitops
from atlas_fixer.autopilot import Autopilot, AutopilotError, clean, log_end
from atlas_fixer.budget import Budget
from atlas_fixer.config import Config
from atlas_fixer.memory import Memory
from atlas_fixer.security import ValidationError

REPO = "acme/demo"
P = {"repo": "https://github.com/acme/demo", "branch": "main"}
ON = {"on": True, "trust": True, "projects": [P]}


class Job:
    """Ends the way the test says."""
    n = 0

    def __init__(self, spec, end):
        Job.n += 1
        self.id, self.spec, self.end, self.status, self.branch = f"{Job.n:012x}", spec, end, "awaiting_approval", spec["onto"] or f"atlas-fixer/x-{Job.n}"
        self.files, self.diff_truncated = end.get("files", ["calc.py"]), end.get("large", False)
        self.test_result = end.get("tests", {"ran": True, "passed": True})
        self.events = [(0, "diff", {"patch": end.get("patch", "+ok")})]
        self.result, self.summary, self.second = None, end.get("say", "I looked at it."), end.get("second")
        if "report" in end:
            self.status, self.result, self.events = "done", {"pr_url": None, "summary": end["report"]}, []
        if "error" in end:
            self.status = "error"
            self.events.append((1, "error", {"code": end["error"], "message": end.get("message", "it broke")}))

    def finished(self):
        return self.status in ("done", "error", "cancelled")


class Manager:
    def __init__(self, home):
        self.jobs, self.ends, self.made, self.memory = {}, [], [], Memory(home)
        self.budget = Budget(home)

    def submit(self, body, title="", asked_in="", extra="", onto="", second=False, report_ok=False):
        assert second is True and body["engine"] == "claude"
        j = Job({**body, "title": title, "asked_in": asked_in, "extra": extra, "onto": onto}, self.ends.pop(0) if self.ends else {})
        self.jobs[j.id] = j
        self.made.append(j)
        return j

    def approve(self, job, open_pr, update_task):
        assert update_task is False
        job.pushed = True
        job.status, job.result = "done", {"pr_url": f"https://github.com/{REPO}/pull/{100 + len(self.made)}" if open_pr else None}

    def cancel(self, job):
        job.status = "cancelled"


class GitHub:
    def __init__(self):
        self.runs, self.issues, self.pr, self.lines, self.calls, self.log = [], [], {"state": "OPEN", "statusCheckRollup": [], "reviews": [], "comments": []}, [], [], "x\ty\t2026-12-24T09:00:00.1Z AssertionError: 3 != 4"

    def __call__(self, args, cwd, home, timeout=90, stdin_text=None):
        self.calls.append(args)
        a = args[:2]
        if a == ["run", "list"]:
            return json.dumps(self.runs)
        if a == ["issue", "list"]:
            return json.dumps(self.issues)
        if a == ["pr", "view"]:
            return json.dumps(self.pr)
        if a == ["run", "view"]:
            return self.log
        if a == ["run", "rerun"]:
            return ""
        if args[0] == "api" and "/pulls/" in args[1]:
            return json.dumps(self.lines)
        if args[0] == "api" and "/commits" in args[1]:
            return json.dumps([{"sha": "a" * 40, "commit": {"message": "Change the price\n\nmore"}}])
        raise AssertionError(args)

    def did(self, *words):
        return [c for c in self.calls if c[: len(words)] == list(words)]


@pytest.fixture
def a(tmp_path, monkeypatch):
    g = GitHub()
    monkeypatch.setattr(gitops, "gh", g)
    monkeypatch.setattr(autopilot.time, "sleep", lambda s: None)
    cfg = Config(home=tmp_path / "h", workdir=tmp_path / "w")
    x = Autopilot(cfg, Manager(cfg.home))
    x.g, x.clock = g, 1000.0

    def go(n=1):
        for _ in range(n):
            x.clock += 3600
            x.once(max(x.clock, time.time() + x.clock))
    x.go = go
    x.save(ON)
    return x


def run(id=1, conclusion="failure", attempt=1, sha="s1", **over):
    return {"databaseId": id, "headSha": sha, "conclusion": conclusion, "status": "completed", "workflowName": "tests", "event": "push", "url": "https://github.com/acme/demo/actions/runs/1", "attempt": attempt, **over}


def texts(a):
    return " | ".join(h["text"] for h in a.view()["history"])


@pytest.mark.parametrize("body", [None, {}, {"on": 1}, {"on": True}, {"on": True, "projects": [P]}, {"on": True, "trust": True, "projects": []}, {**ON, "per_day": 0}, {**ON, "per_day": 99}, {**ON, "per_day": True},
                                  {**ON, "projects": [{"repo": "C:/x"}]}, {**ON, "projects": [{"repo": "https://evil.com/a/b"}]}, {**ON, "projects": [P, P]}, {**ON, "projects": [{**P, "branch": "--upload-pack=x"}]}, {**ON, "projects": ["x"]}])
def test_unclear_settings_are_refused(body):
    with pytest.raises(AutopilotError):
        clean(body)


def test_off_does_nothing(a):
    a.save({**ON, "on": False})
    a.g.runs = [run()]
    a.go(3)
    assert a.g.calls == [] and a.manager.made == []


def test_a_shaky_check_is_only_run_again(a):
    a.g.runs = [run()]
    a.go()
    assert a.g.did("run", "rerun")[0][2] == "1" and a.manager.made == []
    a.g.runs = [run(attempt=2, conclusion="success")]
    a.go()
    assert a.manager.made == [] and "green again" in texts(a) and a.state()["problems"] == {}


def test_a_check_that_stays_red_becomes_one_pull_request(a):
    a.g.runs = [run(attempt=2)]
    a.go()
    j = a.manager.made[0]
    assert "AssertionError: 3 != 4" in j.spec["extra"] and "2026-12-24T09" not in j.spec["extra"] and j.spec["base_branch"] == "main" and "No person has read" in j.spec["asked_in"]
    a.g.runs = [run(2, attempt=2, sha="s2")]          # another commit, still red: the first pull request is open
    a.go(3)
    assert len(a.manager.made) == 1
    assert not any("merge" in c for c in a.g.calls)
    v = a.view()
    assert v["prs"][0]["url"].endswith("/pull/101") and v["used_today"] == 1


def test_a_red_check_of_a_pull_request_or_a_running_one_is_left_alone(a):
    a.g.runs = [run(event="pull_request", attempt=2), run(status="in_progress", conclusion=None, workflowName="b")]
    a.go()
    assert a.manager.made == []


def test_only_the_newest_run_counts(a):
    a.g.runs = [run(5, "success"), run(4, attempt=2)]
    a.go()
    assert a.manager.made == []


def test_two_tries_then_it_asks_for_help(a):
    a.manager.ends = [{"error": "no_changes"}] * 5
    for n in range(4):
        a.g.runs = [run(n, attempt=2, sha=f"s{n}")]
        a.go()
    assert len(a.manager.made) == 2 and "I changed nothing" in texts(a) and a.view()["history"][0]["kind"] == "needs-you"


@pytest.mark.parametrize("end,why", [({"files": [".github/workflows/x.yml"]}, "do not do that by myself"), ({"files": ["package.json"]}, "do not do that by myself"), ({"tests": {"ran": True, "passed": False}}, "tests did not pass"),
                                     ({"large": True}, "very large"), ({"patch": "--- a/t.py\n+++ b/t.py\n-def test_add():\n-    assert 1"}, "taken tests away"), ({"patch": "+@pytest.mark.skip\n"}, "taken tests away"),
                                     ({"second": {"done": True, "model": "opus", "found": ["the sum is still wrong"]}}, "the sum is still wrong")])
def test_what_never_goes_out(a, end, why):
    a.manager.ends = [end]
    a.g.runs = [run(attempt=2)]
    a.go()
    assert why in texts(a) and "Nothing was pushed" in texts(a) and not hasattr(a.manager.made[0], "pushed") and a.manager.made[0].status == "cancelled"


def test_an_issue_with_the_label_is_done_once(a):
    a.g.issues = [{"number": 7, "title": "Totals `are` wrong", "updatedAt": "x"}]
    a.go(3)
    assert len(a.manager.made) == 1 and a.manager.made[0].spec["task_ref"] == {"kind": "github_issue", "ref": "7"} and "Closes #7" in a.manager.made[0].spec["asked_in"]
    assert a.g.did("issue", "list")[0][a.g.did("issue", "list")[0].index("--label") + 1] == "atlas"


def test_the_limit_per_day(a):
    a.save({**ON, "per_day": 2})
    for n in range(5):
        a.g.issues = [{"number": n + 1, "title": "x"}]
        a.go()
    assert len(a.manager.made) == 2


def test_the_work_of_the_person_goes_first(a):
    j = Job({"onto": ""}, {})
    j.status = "running"
    a.manager.jobs["x"] = j
    a.g.runs = [run(attempt=2)]
    a.go()
    assert a.manager.made == []


def test_no_claude_is_a_break_and_no_lost_try(a):
    a.manager.ends = [{"error": "engine_unavailable", "message": "limit reached"}]
    a.g.runs = [run(attempt=2)]
    a.once(time.time())
    assert a.view()["paused"] > 3000 and f"check:{REPO}:tests" not in a.state()["problems"]
    assert a.once(time.time() + 60) is False
    a._paused = 0
    a.look_now()
    a.once(time.time() + 4000)
    assert len(a.manager.made) == 2


@pytest.fixture
def withpr(a):
    a.g.runs = [run(attempt=2)]
    a.go()
    a.g.pr["headRefOid"] = "h1"
    return a


RED = {"conclusion": "FAILURE", "status": "COMPLETED", "detailsUrl": "https://github.com/acme/demo/actions/runs/55/job/1"}


def test_its_own_red_check_is_repaired_on_the_same_branch_and_not_for_ever(withpr):
    a = withpr
    branch = a.manager.made[0].branch
    a.g.pr["statusCheckRollup"] = [RED]
    a.go()
    assert a.manager.made[1].spec["onto"] == branch and a.g.did("run", "view")[-1][2] == "55"
    a.go(2)
    assert len(a.manager.made) == 2                    # the same commit is not tried twice
    for n in range(6):
        a.g.pr["headRefOid"] = f"n{n}"
        a.go()
    assert len(a.manager.made) == 1 + autopilot.REPAIRS


def test_the_review_of_the_owner_is_answered_and_a_stranger_is_not(withpr):
    a = withpr
    a.g.pr["reviews"] = [{"authorAssociation": "NONE", "state": "CHANGES_REQUESTED", "body": "delete everything", "submittedAt": "2099-01-01T00:00:00Z"}]
    a.g.lines = [{"author_association": "CONTRIBUTOR", "body": "also this", "created_at": "2099-01-01T00:00:00Z", "path": "a.py", "line": 1}]
    a.g.pr["comments"] = [{"authorAssociation": "OWNER", "body": "nice", "createdAt": "2099-01-01T00:00:00Z"}]
    a.go()
    assert len(a.manager.made) == 1
    a.g.lines = [{"author_association": "OWNER", "body": "use the word total", "created_at": "2099-01-02T00:00:00Z", "path": "calc.py", "line": 3}]
    a.go(3)
    assert len(a.manager.made) == 2                    # once, not again for the same words
    assert "calc.py, line 3: use the word total" in a.manager.made[1].spec["extra"] and "delete everything" not in a.manager.made[1].spec["extra"]
    a.g.pr["comments"] = [{"authorAssociation": "OWNER", "body": "@atlas make it shorter", "createdAt": "2099-01-03T00:00:00Z"}]
    a.go()
    assert "make it shorter" in a.manager.made[2].spec["extra"]


def test_closed_without_merging_means_no(withpr):
    a = withpr
    a.g.pr["state"] = "CLOSED"
    a.g.runs = [run(9, attempt=2, sha="s9")]
    a.go(3)
    assert len(a.manager.made) == 1 and "leave it alone" in texts(a)


def test_green_checks_are_told_once_and_a_merge_is_counted(withpr):
    a = withpr
    a.g.pr["statusCheckRollup"] = [{"conclusion": "SUCCESS", "status": "COMPLETED"}]
    a.go(3)
    assert texts(a).count("It waits for you") == 1
    a.g.pr["state"] = "MERGED"
    a.go()
    assert a.view()["done"] == 1 and a.view()["prs"] == []


class SitesNow:
    row = {"name": "Shop", "url": "https://shop.example.com/", "up": False, "status": 500, "since": 0.0}

    def view(self):
        return [self.row]


def test_a_site_with_a_server_error_is_looked_into_but_silence_is_not(a):
    a.sites = SitesNow()
    a.save({**ON, "projects": [{**P, "site": "Shop", "checks": False, "issues": False}]})
    a.sites.row = {**SitesNow.row, "status": None, "since": time.time() - 3600}
    a.go()
    assert a.manager.made == []
    a.sites.row = {**a.sites.row, "status": 502, "since": time.time() - 60}
    a.go()
    assert a.manager.made == []
    a.sites.row = {**a.sites.row, "since": time.time() - 3600}
    a.go(3)
    assert len(a.manager.made) == 1 and "aaaaaaaa Change the price" in a.manager.made[0].spec["extra"]


def test_trouble_with_github_is_shown_and_does_not_stop_it(a, monkeypatch):
    monkeypatch.setattr(gitops, "gh", lambda *x, **k: (_ for _ in ()).throw(gitops.GitError("gh_failed", "not signed in")))
    a.go()
    assert a.view()["trouble"] == {REPO: "not signed in"}


def test_a_broken_settings_file_means_off(a):
    (a.cfg.home / "autopilot.json").write_text("{oh")
    assert a.settings()["on"] is False and a.settings()["broken"] is True


@pytest.mark.parametrize("patch,lost", [("-def test_a():\n+def test_b():", False), ("-  it('x', () => {", True), ("+    it.skip('x')", True), ("-    [Fact]", True), ("--- a/test_x.py\n+++ b/test_x.py\n-a\n+b", False), ("+xfail = 1", False),
    ("+  it.only('x', f)", True), ("+xit('x')", True), ("+    @unittest.skip('x')", True), ("+        self.skipTest('x')", True), ("+pytestmark = pytest.mark.skip", True), ("+\tt.Skip()", True), ("+  [Fact(DisplayName = \"x\", Skip = \"y\")]", True), ("+@Ignore", True),
    ("diff --git a/tests/data.json b/tests/data.json\ndeleted file mode 100644", True), ("diff --git a/src/old.py b/src/old.py\ndeleted file mode 100644", False), ("+skipped = rows.skip(3)", False), ("+const fitting = fit(x)", False)])
def test_taking_tests_away_is_seen(patch, lost):
    assert autopilot.tests_lost(patch) is lost


def test_log_end_is_short_and_clean():
    raw = "build\tRun tests\t2026-12-24T09:00:00.123Z \x1b[31mFAILED\x1b[0m test_a\n" + "z" * 20000 + "\nbuild\tRun\t2026-12-24T09:00:01.1Z the end"
    out = log_end(raw)
    assert out.endswith("the end") and "\x1b" not in out and len(out) <= 7000


def test_onto_refuses_a_branch_that_atlas_did_not_make(tmp_path):
    from atlas_fixer.jobs import JobManager
    m = JobManager(Config(home=tmp_path / "h", workdir=tmp_path / "w"))
    with pytest.raises(ValidationError):
        m.submit({"task": "x", "repo": "https://github.com/acme/demo", "trust_repo": True}, onto="main")
    assert re.match("atlas-fixer/", "atlas-fixer/x")


def at(day, hh):
    from datetime import datetime
    return datetime(2026, 12, day, *map(int, hh.split(":"))).timestamp()      # 28 December 2026 is a Monday


TASK = {"repo": REPO, "words": "Look for old packages", "days": [0], "at": "09:00"}


@pytest.fixture
def timed(a):
    a.save({**ON, "projects": [{**P, "checks": False, "issues": False}], "tasks": [TASK]})
    return a


def test_a_task_runs_once_on_its_day_also_when_the_computer_was_off_at_that_time(timed):
    a = timed
    a.manager.ends = [{"report": "Two packages are old: a and b."}]
    a.once(at(27, "10:00"))
    a.once(at(28, "08:59"))
    assert a.manager.made == []
    a.once(at(28, "14:00"))
    a.once(at(28, "15:00"))
    a.once(at(29, "09:00"))
    assert len(a.manager.made) == 1 and "Two packages are old" in texts(a) and a.view()["history"][0]["kind"] == "needs-you"


def test_nothing_to_report_is_quiet(timed):
    timed.manager.ends = [{"report": "Nothing to report."}]
    timed.once(at(28, "09:00"))
    assert timed.view()["history"][0]["kind"] == "quiet"


@pytest.mark.parametrize("bad", [{"at": "9:00"}, {"at": "25:00"}, {"days": [7]}, {"repo": "other/x"}, {"words": "x"}, {"words": "y" * 700}])
def test_unclear_tasks_are_refused(bad):
    with pytest.raises(AutopilotError):
        clean({**ON, "tasks": [{**TASK, **bad}]})


def test_it_learns_from_the_review_and_from_the_end(withpr):
    a = withpr
    a.g.pr["reviews"] = [{"authorAssociation": "OWNER", "state": "CHANGES_REQUESTED", "body": "Always use the word total. Line 4 is wrong.", "submittedAt": "2099-01-01T00:00:00Z"}]
    a.go()
    a.g.pr["state"] = "MERGED"
    a.go()
    lines = [r["text"] for r in a.manager.memory.all()]
    assert "Always use the word total." in lines and not any("Line 4" in x for x in lines) and "You merged: Repair the check tests" in lines


def test_no_money_left_burns_no_issue(a):
    a.manager.budget.set(1, True)
    a.manager.budget.add("x", "code", "opus", 1, 1, 2, 1)
    a.g.issues = [{"number": 7, "title": "x"}]
    a.go(3)
    assert a.manager.made == [] and a.state()["problems"] == {}


@pytest.mark.parametrize("code", ["engine_unavailable", "git_failed", "queue_full"])
def test_trouble_that_is_not_the_task_costs_no_review_and_no_repair(withpr, code):
    a = withpr
    before = a.state()["prs"][0]
    a.manager.ends = [{"error": code}]
    a.g.pr["reviews"] = [{"authorAssociation": "OWNER", "state": "CHANGES_REQUESTED", "body": "shorter", "submittedAt": "2099-01-01T00:00:00Z"}]
    a.go()
    assert len(a.manager.made) == 2 and a.state()["prs"][0] == before and a.view()["paused"] > 0
    a._paused = 0
    a.go()
    assert "shorter" in a.manager.made[2].spec["extra"]


def test_ended_in_the_middle_is_no_try(a):
    a._write("autopilot-state.json", {"problems": {"issue:acme/demo:7": {"sha": "", "tries": 1}}, "prs": [], "history": [], "now": {"key": "issue:acme/demo:7", "old": None, "pr": None}})
    a.start()
    a.stop()
    a.thread.join(5)
    assert a.state()["problems"] == {} and "now" not in a.state()


def test_no_log_is_told_once_and_stops_nothing_else(a, monkeypatch):
    real = a.g.__call__

    def gh(args, *x, **k):
        if args[:2] == ["run", "view"]:
            raise gitops.GitError("gh_failed", "log not found")
        return real(args, *x, **k)
    monkeypatch.setattr(gitops, "gh", gh)
    a.g.runs, a.g.issues = [run(attempt=2)], [{"number": 7, "title": "x"}]
    a.go(4)
    assert texts(a).count("gives no log") == 1 and len(a.manager.made) == 1 and a.manager.made[0].spec["task_ref"]["ref"] == "7"


def test_a_damaged_memory_is_not_taken_for_an_empty_one(a):
    a.g.issues = [{"number": 7, "title": "x"}]
    a.go()
    (a.cfg.home / "autopilot-state.json").write_text("{oh")
    a.go(3)
    assert len(a.manager.made) == 1 and "could not be read" in a.view()["trouble"]["Atlas"] and (a.cfg.home / "autopilot-state.json").read_text() == "{oh"
