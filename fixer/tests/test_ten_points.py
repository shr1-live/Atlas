"""The open parts of the ten points: lookup, sandbox, merging, one step back, undo, the log, style, estimate, the terminal."""
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from atlas_fixer import agents, claude_guard, engines, gitops, lookup, sandbox, style, undo, watch
from atlas_fixer.budget import Budget
from atlas_fixer.engines import ClaudeEngine, EngineCtx, EngineUnavailable
from atlas_fixer.journal import Journal
from atlas_fixer.security import ValidationError
from conftest import sh
from test_second import GOOD, WRONG, go  # noqa: F401

ID = ["-c", "user.name=t", "-c", "user.email=t@t"]


# ---- 3. the internet
@pytest.mark.parametrize("url,ok", [("https://react.dev/reference/react/useState", True), ("https://docs.python.org/3/library/ast.html#ast.parse", True), ("https://evil.example/x", False), ("https://react.dev.evil.example/", False),
                                    ("https://react.dev@evil.example/", False), ("file:///etc/passwd", False), ("http://127.0.0.1:8787/v1/log", False), ("https://react.dev/?q=" + "a" * 100, False), ("https://react.dev/" + "x" * 400, False),
                                    ("https://react.dev/ghp_abcdefghijklmnop", False), ("https://react.dev:8443/", False), ("", False)])
def test_only_pages_of_known_docs(url, ok):
    assert (claude_guard.check("WebFetch", {"url": url}, "/tmp") is None) is ok


@pytest.mark.parametrize("q,ok", [("react 19 use hook docs", True), ("x" * 201, False), ("why does ghp_abcdefghijklmnopqrstu fail", False), ("a\nb", False), ("", False), ("A" * 45, False)])
def test_a_search_is_a_few_words(q, ok):
    assert (claude_guard.check("WebSearch", {"query": q}, "/tmp") is None) is ok


def test_the_guard_sees_web_calls_and_only_who_may_gets_the_tools(tmp_path):
    cfg = json.loads(Path(engines.write_guard_settings(tmp_path)).read_text())
    assert {"WebFetch", "WebSearch"} <= set(cfg["hooks"]["PreToolUse"][0]["matcher"].split("|"))
    tools = lambda **k: (c := engines.claude_command("claude", "x", **k))[c.index("--tools") + 1]      # noqa: E731
    assert "Web" not in tools() and "Web" not in tools(read_only=True) and tools(web=True).endswith("WebSearch,WebFetch") and tools(web="only", read_only=True) == "WebSearch,WebFetch"


def test_a_page_counts_only_when_it_was_really_read(tmp_path):
    seen = []
    ctx = EngineCtx(tmp_path, "", "", lambda k, d: seen.append((k, d)), None, None, lambda: False)
    e = ClaudeEngine()
    use = lambda i, u: {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": i, "name": "WebFetch", "input": {"url": u}}]}}        # noqa: E731
    back = lambda i, bad: {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": i, "is_error": bad}]}}                       # noqa: E731
    for ev in (use("1", "https://react.dev/a"), use("2", "https://react.dev/b"), back("1", False), back("2", True), {"type": "user", "message": {"content": "text"}}):
        e._map(ev, ctx, "", 0)
    assert [x for x in seen if x[0] == "page"] == [("page", {"url": "https://react.dev/a"})]


def test_a_question_to_the_internet(monkeypatch, tmp_path):
    got = {}

    def run(self, ctx):
        got.update(task=ctx.task, web=ctx.web, files=list(ctx.root.iterdir()))
        ctx.emit("page", {"search": "react version"})
        ctx.emit("page", {"url": "https://react.dev/versions"})
        ctx.emit("stats", {"tokens": 5, "tokens_in": 5, "cost": 0.01, "model": "m", "seconds": 1})
        return "React 19 is current (https://react.dev/versions)."
    monkeypatch.setattr(ClaudeEngine, "run", run)
    m = SimpleNamespace(budget=Budget(tmp_path))
    assert lookup.ask(m, "Which React version is current?") == {"say": "React 19 is current (https://react.dev/versions).", "pages": ["https://react.dev/versions"]}
    assert got["web"] == "only" and got["files"] == [] and m.budget.view()["today"]["tokens"] == 10
    monkeypatch.setattr(ClaudeEngine, "run", lambda self, ctx: "React 18.")
    assert lookup.ask(m, "Which React version is current?")["say"].startswith("Not sure:")
    for bad in ("", None, "x" * 501, "is ghp_abcdefghijklmnopqrstuvwxyz valid"):
        with pytest.raises(lookup.LookupFailed):
            lookup.ask(m, bad)


def test_a_job_may_look_up_and_says_what_it_read(go, monkeypatch):  # noqa: F811
    real = ClaudeEngine.run
    web = []

    def run(self, ctx):
        web.append(ctx.web)
        ctx.emit("page", {"url": "https://docs.python.org/3/"})
        return real(self, ctx)
    monkeypatch.setattr(ClaudeEngine, "run", run)
    j = go(second=False)
    assert j.status == "awaiting_approval" and j.pages == ["https://docs.python.org/3/"] and web == [True] and "look things up" in go.runs[0][2]
    go.m.approve(j, True, False)
    for _ in range(400):
        if j.finished():
            break
        time.sleep(0.02)
    body = next(json.loads(x)["stdin"] for x in go.log.read_text().splitlines() if '"create"' in x)
    assert "Read on the internet: `https://docs.python.org/3/`" in body
    sandbox.save(go.m.cfg.home, False, "off")
    web.clear()
    go(second=False)
    assert web == [False] and "look things up" not in go.runs[-1][2]


# ---- 8. the sandbox
def test_settings_that_are_lost_open_nothing(tmp_path):
    assert sandbox.settings(tmp_path) == {"web": True, "sandbox": "auto"}
    (tmp_path / "work.json").write_text("{")
    assert sandbox.settings(tmp_path) == {"web": False, "sandbox": "on"}
    for bad in ((1, "on"), (True, "maybe"), (True, None)):
        with pytest.raises(ValueError):
            sandbox.save(tmp_path, *bad)


def box(tmp_path, mode="off"):
    return sandbox.Box(tmp_path / "job", tmp_path / "job" / "home", tmp_path / "cache", mode)


def test_the_container_sees_only_the_project(tmp_path):
    (tmp_path / ".git").mkdir()
    c = sandbox.container("npm", tmp_path, tmp_path / "deps", ["npm", "test"], False, "n")
    s = " ".join(c)
    assert "--network none" in s and "--cap-drop ALL" in s and "no-new-privileges" in s and f"{tmp_path / '.git'}:/work/.git:ro" in s and c.count("-v") == 3 and "--privileged" not in s
    assert "--network bridge" in " ".join(sandbox.container("npm", tmp_path, tmp_path, ["npm", "ci"], True, "n"))


def test_no_sandbox_no_tests_when_it_is_a_must(tmp_path, demo_repo, monkeypatch):
    monkeypatch.setattr(sandbox, "docker_runs", lambda: False)
    monkeypatch.setattr(sandbox, "run", lambda *a, **k: pytest.fail("ran"))
    r = box(tmp_path, "on").test(demo_repo[1], 30, lambda: False)
    assert r["passed"] is False and r["ran"] is False and "Docker" in r["output_tail"]


def test_in_the_sandbox_nothing_runs_outside(tmp_path, demo_repo, monkeypatch):
    calls = []
    monkeypatch.setattr(sandbox, "docker_runs", lambda: True)
    monkeypatch.setattr(sandbox, "run", lambda args, *a, **k: (calls.append(args), (0, "1 passed", False))[1])
    monkeypatch.setattr(sandbox.subprocess, "run", lambda args, **k: calls.append(args))
    r = box(tmp_path, "auto").test(demo_repo[1], 30, lambda: False)
    assert r["passed"] and r["where"] == "sandbox" and all(c[0] == "docker" for c in calls)
    assert any("--network none" in " ".join(c) and "pytest" in c for c in calls)


def npm_repo(tmp_path, **pkg):
    r = tmp_path / "repo"
    r.mkdir()
    (r / "package.json").write_text(json.dumps({"scripts": {"test": "vitest"}, **pkg}))
    return r


def test_the_packages_are_installed_once_and_again_when_they_change(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(sandbox, "run", lambda args, *a, **k: (calls.append(args), (0, "", False))[1])
    r = npm_repo(tmp_path, devDependencies={"vitest": "3"})
    (r / "package-lock.json").write_text("{}")
    b = box(tmp_path)
    b.test(r, 30, lambda: False), b.test(r, 30, lambda: False)
    assert [c[:2] for c in calls] == [["npm", "ci"], ["npm", "test"], ["npm", "test"]] and "--ignore-scripts" in calls[0]
    (r / "package.json").write_text(json.dumps({"scripts": {"test": "vitest"}, "dependencies": {"zod": "3"}}))
    b.test(r, 30, lambda: False)
    assert calls[3][:2] == ["npm", "ci"]


def test_packages_that_cannot_be_installed_are_said(tmp_path, monkeypatch):
    monkeypatch.setattr(sandbox, "run", lambda args, *a, **k: (1, "E404 no such package" if args[1] != "test" else "vitest: not found", False))
    r = box(tmp_path).test(npm_repo(tmp_path, dependencies={"nope": "1"}), 30, lambda: False)
    assert not r["passed"] and "could not be installed" in r["output_tail"] and "E404" in r["output_tail"] and "vitest: not found" in r["output_tail"]


def test_a_project_without_packages_installs_nothing(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(sandbox, "run", lambda args, *a, **k: (calls.append(args), (0, "", False))[1])
    box(tmp_path).test(npm_repo(tmp_path), 30, lambda: False)
    assert [c[:2] for c in calls] == [["npm", "test"]]


# ---- 7. agents that change the same file
class Two:
    id, parallel = "claude", True

    def __init__(self, texts, joined=None):
        self.texts, self.joined, self.saw = texts, joined, None

    def run(self, ctx):
        for name, files in self.texts.items():
            if f"same time: {name}." in ctx.task:
                time.sleep(0.05 if name == "A" else 0.2)
                for f, t in files.items():
                    (ctx.root / f).write_text(t)
                return ""
        self.saw = {p.relative_to(ctx.root).as_posix(): p.read_text() for p in ctx.root.rglob("atlas-merge/*/*")}
        if isinstance(self.joined, Exception):
            raise self.joined
        if self.joined is not None:
            (ctx.root / "a.py").write_text(self.joined)
            (ctx.root / "other.py").write_text("not mine")
        return ""


def team(tmp_path, texts, joined=None, start="one\ntwo\nthree\nfour\nfive\n"):
    folder = tmp_path / "f"
    folder.mkdir()
    (folder / "a.py").write_text(start)
    job = SimpleNamespace(dir=tmp_path / "job", agents=[], procs=set(), emit=lambda *a: None, is_cancelled=lambda: False)
    e = Two(texts, joined)
    t = agents.Team(job, e, time.monotonic() + 60)
    who = tuple(agents.Agent(n.lower(), n, f"You are one of several agents who work at the same time: {n}.\nYOUR JOB\nx", tuple(f)) for n, f in texts.items())
    left = t.write(who, folder, "w", lambda: "", lambda p: None)
    return SimpleNamespace(text=(folder / "a.py").read_text(), files=sorted(p.name for p in folder.iterdir()), left=left, team=t, engine=e)


def test_two_agents_in_one_file_are_merged(tmp_path):
    r = team(tmp_path, {"A": {"a.py": "ONE\ntwo\nthree\nfour\nfive\n"}, "B": {"a.py": "one\ntwo\nthree\nfour\nFIVE\n"}})
    assert r.text == "ONE\ntwo\nthree\nfour\nFIVE\n" and r.left == [] and r.team.merged == ["a.py"] and r.files == ["a.py"] and r.engine.saw is None


def test_the_same_lines_are_joined_by_one_more_agent(tmp_path):
    r = team(tmp_path, {"A": {"a.py": "one\nA\nthree\nfour\nfive\n"}, "B": {"a.py": "one\nB\nthree\nfour\nfive\n"}}, joined="one\nA\nB\nthree\nfour\nfive\n")
    assert r.text == "one\nA\nB\nthree\nfour\nfive\n" and r.left == [] and r.files == ["a.py"]          # nothing else that it wrote is taken
    assert sorted(v.split("\n")[1] for v in r.engine.saw.values()) == ["A", "B"]


@pytest.mark.parametrize("joined", [None, "one\n<<<<<<< a\nA\n=======\nB\n>>>>>>> b\n", "", EngineUnavailable("down")])
def test_what_cannot_be_joined_is_said_and_the_file_stays_whole(tmp_path, joined):
    r = team(tmp_path, {"A": {"a.py": "one\nA\nthree\nfour\nfive\n"}, "B": {"a.py": "one\nB\nthree\nfour\nfive\n"}}, joined=joined)
    assert r.text == "one\nA\nthree\nfour\nfive\n" and [a.name for a in r.left] == ["B"] and r.left[0].files == ("a.py",)


def test_a_new_file_of_two_agents(tmp_path):
    r = team(tmp_path, {"A": {"n.py": "a\n"}, "B": {"n.py": "a\n"}})
    assert r.files == ["a.py", "n.py"] and r.left == []


# ---- 6 and 8. back and undo
def test_one_step_back(go):  # noqa: F811
    j = go(read=["- the sum forgets negative numbers", "NOTHING FOUND"], write=[GOOD, GOOD + "\n# better\n"])
    assert j.view()["back"] is True and "# better" in (j.repo_dir / "calc.py").read_text()
    assert go.m.back(j) == "the first version that passed" and (j.repo_dir / "calc.py").read_text() == GOOD
    ev = [d for _, k, d in j.events if k == "awaiting_approval"][-1]
    assert ev["back"] is False and "# better" not in [d for _, k, d in j.events if k == "diff"][-1]["patch"] and j.second["done"] is False
    with pytest.raises(ValidationError):
        go.m.back(j)
    go.m.approve(j, True, False)
    for _ in range(400):
        if j.finished():
            break
        time.sleep(0.02)
    assert j.status == "done" and go.pushed == [j.branch]


@pytest.fixture
def hub(tmp_path, monkeypatch):
    """A GitHub made of a folder, with one merged change."""
    far = tmp_path / "far"
    sh(["git", "init", "-q", "-b", "main", str(far)], tmp_path)
    (far / "a.txt").write_text("old\n")
    sh(["git", *ID, "add", "-A"], far), sh(["git", *ID, "commit", "-qm", "first"], far)
    calls, state = [], {}

    def merge(how):
        sh(["git", "checkout", "-qb", "atlas-fixer/x"], far)
        (far / "a.txt").write_text("new\n")
        sh(["git", *ID, "commit", "-qam", "change"], far)
        sh(["git", "checkout", "-q", "main"], far)
        if how == "merge":
            sh(["git", *ID, "merge", "-q", "--no-ff", "-m", "m", "atlas-fixer/x"], far)
        else:
            sh(["git", "merge", "-q", "--squash", "atlas-fixer/x"], far), sh(["git", *ID, "commit", "-qm", "s"], far)
        oid = subprocess.run(["git", "rev-parse", "HEAD"], cwd=far, capture_output=True, text=True).stdout.strip()
        state.update(state="MERGED", title="Repair", headRefName="atlas-fixer/x", baseRefName="main", mergeCommit={"oid": oid}, files=[{"path": "a.txt"}], isCrossRepository=False, additions=1, deletions=1)

    def gh(args, cwd, home, timeout=90, stdin_text=None):
        calls.append(args)
        return json.dumps(state) if args[:2] == ["pr", "view"] else "https://github.com/me/shop/pull/9\n"
    monkeypatch.setattr(gitops, "gh", gh)
    monkeypatch.setattr(gitops, "clone", lambda src, dest, home, base, c: gitops.git(["clone", "-q", "--branch", base, "--", str(far), str(dest)], dest.parent, home))
    pushed = {}
    monkeypatch.setattr(gitops, "git_push", lambda slug, branch, cwd, home, login=None: pushed.update(branch=branch, text=(cwd / "a.txt").read_text(), n=gitops.git(["rev-list", "--count", "origin/main..HEAD"], cwd, home).strip()))
    return SimpleNamespace(far=far, merge=merge, state=state, calls=calls, pushed=pushed, back=lambda url="https://github.com/me/shop/pull/8": undo.take_back(url, tmp_path / "ws"), ws=tmp_path / "ws")


@pytest.mark.parametrize("how", ["merge", "squash"])
def test_a_merged_change_is_turned_around_in_a_pull_request(hub, how):
    hub.merge(how)
    r = hub.back()
    assert r["url"].endswith("/pull/9") and hub.pushed["text"] == "old\n" and hub.pushed["n"] == "1" and hub.pushed["branch"].startswith("atlas-fixer/undo-8-")
    assert (hub.far / "a.txt").read_text() == "new\n" and not any(c[:2] == ["pr", "merge"] for c in hub.calls) and list(hub.ws.iterdir()) == []


def test_an_open_one_is_closed_and_nothing_else(hub):
    hub.merge("merge")
    hub.state["state"] = "OPEN"
    assert "closed" in hub.back()["say"] and hub.calls[-1][:2] == ["pr", "close"] and not hub.pushed


def test_later_work_on_the_same_lines_is_said(hub):
    hub.merge("squash")
    (hub.far / "a.txt").write_text("newer\n")
    sh(["git", *ID, "commit", "-qam", "later"], hub.far)
    with pytest.raises(ValidationError, match="Later work"):
        hub.back()
    assert not hub.pushed


@pytest.mark.parametrize("change,code", [({"headRefName": "feature/x"}, "not_mine"), ({"isCrossRepository": True}, "not_mine"), ({"state": "CLOSED"}, "closed"), ({"files": [{"path": "a.txt"}, {"path": "b.txt"}]}, "several"), ({"mergeCommit": None}, "no_commit")])
def test_what_it_does_not_take_back(hub, change, code):
    hub.merge("merge")
    hub.state.update(change)
    with pytest.raises(ValidationError) as e:
        hub.back()
    assert e.value.code == code and not hub.pushed


@pytest.mark.parametrize("url", [None, "", "https://evil.example/me/shop/pull/8", "https://github.com/me/shop/pull/8;rm", "--help", "https://github.com/me/shop/issues/8"])
def test_only_a_real_pull_request(hub, url):
    with pytest.raises(ValidationError):
        hub.back(url)
    assert hub.calls == []


# ---- the log
def test_the_log_says_what_and_never_the_text(make_api):
    api = make_api()
    api.post("/v1/memory", {"text": "Always say secret-word-77", "scope": "all"}) if hasattr(api, "post") else api.call("POST", "/v1/memory", {"text": "Always say secret-word-77", "scope": "all"})
    j = api.srv.journal
    j.request("/v1/type", {"text": "my private words", "where": "word"}, 200)
    j.request("/v1/computer", {"action": "open", "name": "chrome"}, 200)
    j.request("/v1/computer", {"action": "health"}, 200)
    j.request("/v1/lookup", {"question": "my illness"}, 200)
    j.request("/v1/budget", {"limit": 1}, 400)
    time.sleep(0.1)
    rows = j.last()
    raw = j.file.read_text()
    assert "private words" not in raw and "secret-word" not in raw and "illness" not in raw
    assert [r["what"] for r in rows][:4] == ["Cost settings changed", "Looked something up", "Computer", "Typed a text"] and rows[0]["ok"] is False and rows[2]["detail"] == "open chrome"
    assert rows[-1]["what"] == "Memory: line added"


def test_the_log_stays_small_and_survives_a_broken_line(tmp_path, monkeypatch):
    from atlas_fixer import journal
    monkeypatch.setattr(journal, "MAX", 20)
    j = Journal(tmp_path)
    for i in range(200):
        j.add("x", "y" * 100 + str(i))
    assert j.file.stat().st_size < 20 * 260 + 400
    with open(j.file, "a") as f:
        f.write("{broken\n")
    assert j.last(3)[0]["detail"].endswith("199")


# ---- 10. style
def test_the_style_comes_from_the_code(tmp_path):
    for i in range(6):
        (tmp_path / f"user_name{i}.py").write_text("def total_price(a):\n    return \"x\" + \"y\" + \"z\" + \"w\"\n\n\ndef other_thing(b):\n    return \"q\"\n")
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "a.ts").write_text("const a = 'x'\n" * 90)
    s = style.words(tmp_path)
    assert "4 spaces" in s and "double quotes" in s and "snake_case" in s and "TypeScript" not in s
    assert style.words(tmp_path / "node_modules" / "none") == ""


def test_a_mixed_style_says_nothing(tmp_path):
    for i in range(6):
        (tmp_path / f"f{i}.py").write_text("def total_price():\n    pass\n" if i % 2 else "def totalPrice():\n  pass\n")
    assert "functions" not in style.words(tmp_path)


def test_the_style_is_in_the_memory_and_yours_wins(go):  # noqa: F811
    for i in range(6):
        (go.repo / f"my_part{i}.py").write_text("def one_thing():\n    return \"a\" + \"b\" + \"c\" + \"d\"\n")
    sh(["git", *ID, "add", "-A"], go.repo), sh(["git", *ID, "commit", "-qm", "more"], go.repo)
    go(second=False)
    lines = [r for r in go.m.memory.all() if r["text"].startswith("Code style:")]
    assert len(lines) == 1 and "snake_case" in lines[0]["text"] and lines[0]["text"] in go.runs[-1][2]
    go.m.memory.change(lines[0]["id"], "Code style: tabs, please")
    go(second=False)
    assert [r["text"] for r in go.m.memory.all() if r["text"].startswith("Code style:")] == ["Code style: tabs, please"]


# ---- 5. before a job
def test_an_estimate_only_from_real_jobs(tmp_path):
    b = Budget(tmp_path)
    assert b.estimate("fix the login")["known"] is False and "usual" not in b.estimate("fix the login")
    for i, c in enumerate((0.1, 0.2, 0.9)):
        b.add(f"j{i}", "code", "m", 100, 10, c, 60)
    b.add("s", "small", "haiku", 10, 1, 0.01, 5)
    e = b.estimate("fix the login")
    assert (e["kind"], e["low"], e["usual"], e["high"], e["jobs"]) == ("code", 0.1, 0.2, 0.9, 3)
    assert b.estimate("fix the typo in the title")["small_first"] is True and b.estimate("x", True)["kind"] == "build"
    b.set(1.5, True)
    assert b.estimate("fix the login")["left"] == pytest.approx(0.29)


# ---- 6. the terminal
def test_the_terminal_shows_only_what_is_new():
    out = []
    a = "diff --git a/x b/x\n+one\n"
    old = watch.show("diff", {"patch": a}, {}, out.append, False)
    old = watch.show("diff", {"patch": a + "diff --git a/y b/y\n+two\x1b[2J\n"}, old, out.append, False)
    assert out == ["diff --git a/x b/x", "+one", "diff --git a/y b/y", "+two[2J"]
    watch.show("diff", {"patch": a}, old, out.append, False)
    assert "back to how it was" in out[-1]


def test_the_terminal_follows_a_real_job(make_api, demo_repo, monkeypatch):
    root, repo = demo_repo
    api = make_api(local_roots=[root.resolve()])

    def run(self, ctx):
        (ctx.root / "calc.py").write_text(GOOD)
        ctx.emit("file", {"path": "calc.py", "action": "write"})
        return "done"
    monkeypatch.setattr(ClaudeEngine, "run", run)
    j = api.srv.manager.submit({"task": "The sum is wrong", "repo": str(repo), "engine": "claude", "trust_repo": True, "team": False})
    out = []
    import threading
    threading.Thread(target=lambda: (time.sleep(6), api.srv.manager.cancel(j)), daemon=True).start()
    assert watch.command(api.srv.cfg.home, api.srv.server_address[1], say=out.append, once=True) == 0
    text = "\n".join(out)
    assert "+    return a + b" in text and "[tests] passed" in text and "waits for you" in text


def test_routes(make_api):
    api = make_api()
    call = getattr(api, "req", None) or api.call
    assert call("GET", "/v1/work")[1]["web"] is True
    assert call("POST", "/v1/work", {"web": False, "sandbox": "off"})[1]["sandbox"] == "off"
    assert call("POST", "/v1/work", {"web": "no", "sandbox": "off"})[0] == 400
    assert call("POST", "/v1/lookup", {"question": "what is new"})[0] == 409
    assert call("POST", "/v1/estimate", {"task": "fix it"})[1]["known"] is False
    assert call("GET", "/v1/jobs")[1] == {"jobs": []}
    assert call("POST", "/v1/undo", {"pr": "x"})[0] == 400
    assert call("GET", "/v1/log")[1]["rows"][-1]["what"] == "Work settings changed"
    assert [a["on"] for a in call("GET", "/v1/connections")[1]["accounts"]] == [False] * 6
    assert call("POST", "/v1/connections/read", {"id": "jira"})[0] == 409 and call("POST", "/v1/connections/read", {"id": ["x"]})[0] in (400, 404)
    assert call("GET", "/v1/backups")[1]["on"] is False and call("POST", "/v1/backups", {"on": True})[0] == 409


@pytest.mark.skipif(not os.environ.get("ATLAS_TEST_DOCKER"), reason="ATLAS_TEST_DOCKER is not set (it needs Docker and the image python:3.12-slim)")
def test_a_real_container_keeps_the_project_in(tmp_path, monkeypatch):
    monkeypatch.undo()
    r = tmp_path / "job" / "repo"
    (r / "tests").mkdir(parents=True)
    sh(["git", "init", "-q", str(r)], tmp_path)
    (r / "tests" / "test_a.py").write_text(
        "import os, pathlib, socket\n\n\n"
        "def test_no_internet():\n    try:\n        socket.create_connection(('1.1.1.1', 443), 3)\n    except OSError:\n        return\n    raise AssertionError('reached the internet')\n\n\n"
        "def test_no_history_change():\n    try:\n        pathlib.Path('.git/hooks/x').write_text('evil')\n    except OSError:\n        return\n    raise AssertionError('wrote into .git')\n\n\n"
        f"def test_only_the_project():\n    assert not pathlib.Path({str(tmp_path)!r}).exists()\n\n\n"
        "def test_no_rights():\n    assert 'CapEff:\\t0000000000000000' in pathlib.Path('/proc/self/status').read_text()\n")
    res = box(tmp_path, "on").test(r, 60, lambda: False)
    assert res["passed"] and res["where"] == "sandbox", res["output_tail"]


# ---- found by the review of 2026-12-24
@pytest.mark.parametrize("text", ["https://learn.microsoft.com/en-us/aspnet/core/fundamentals/minimal-apis", "https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map", "https://pypi.org/project/flask-login/",
                                  "https://docs.github.com/en/actions/writing-workflows/workflow-syntax-for-github-actions", "https://supabase.com/docs/guides/database/postgres/row-level-security"])
def test_normal_pages_of_docs_are_open(text):
    assert claude_guard.check("WebFetch", {"url": text}, "/tmp") is None


@pytest.mark.parametrize("q", ["flask-login 0.7 user_loader", "celery task-queue docs"])
def test_normal_searches_are_open(q):
    assert claude_guard.check("WebSearch", {"query": q}, "/tmp") is None


def test_packages_never_hide_the_change(go, monkeypatch):  # noqa: F811
    real = sandbox.Box.test

    def with_packages(self, root, *a):
        for i in range(3000):
            f = root / "node_modules" / f"some-long-package-name-{i}" / "dist" / "esm" / "file.js"
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text("x")
        return real(self, root, *a)
    monkeypatch.setattr(sandbox.Box, "test", with_packages)
    j = go(second=False)
    assert j.status == "awaiting_approval" and j.files == ["calc.py"]


@pytest.mark.parametrize("file,text,kind,want", [("a/x.csproj", "<TargetFramework>net10.0</TargetFramework>", "dotnet", "sdk:10.0"), (".nvmrc", "v20.1", "npm", "node:20-slim"), ("go.mod", "module x\n\ngo 1.24\n", "go", "golang:1.24"),
                                                 ("pyproject.toml", 'requires-python = "==3.11.*"', "python", "python:3.11-slim"), ("pyproject.toml", 'requires-python = ">=3.9"', "python", "python:3.12-slim"), (".nvmrc", "$(evil)", "npm", "node:22-slim")])
def test_the_container_has_the_version_of_the_project(tmp_path, file, text, kind, want):
    (tmp_path / file).parent.mkdir(exist_ok=True)
    (tmp_path / file).write_text(text)
    assert sandbox.image(kind, tmp_path).endswith(want)


def test_packages_of_pyproject_and_a_changed_csproj(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(sandbox, "docker_runs", lambda: True)
    monkeypatch.setattr(sandbox.subprocess, "run", lambda *a, **k: None)
    monkeypatch.setattr(sandbox, "run", lambda args, *a, **k: (calls.append(args), (0, "", False))[1])
    p = tmp_path / "p"
    (p / "tests").mkdir(parents=True)
    (p / "tests" / "test_x.py").write_text("")
    (p / "pyproject.toml").write_text('[project]\nname = "x"\ndependencies = ["httpx>=0.27", "--index-url=evil"]\n[project.optional-dependencies]\ntest = ["respx"]\n')
    box(tmp_path, "auto").test(p, 30, lambda: False)
    pip = next(c for c in calls if "pip" in c)
    assert "httpx>=0.27" in pip and "respx" in pip and "--index-url=evil" not in pip
    calls.clear()
    d = tmp_path / "d"
    d.mkdir()
    (d / "x.csproj").write_text("<TargetFramework>net10.0</TargetFramework>")
    b = box(tmp_path, "auto")
    b.test(d, 30, lambda: False), b.test(d, 30, lambda: False)
    (d / "x.csproj").write_text("<TargetFramework>net10.0</TargetFramework><PackageReference/>")
    b.test(d, 30, lambda: False)
    assert sum("restore" in c for c in calls) == 2


@pytest.mark.parametrize("mode", ["auto", "on"])
def test_a_fault_of_docker_is_not_a_failed_test(tmp_path, demo_repo, monkeypatch, mode):
    calls = []
    monkeypatch.setattr(sandbox, "docker_runs", lambda: True)
    monkeypatch.setattr(sandbox.subprocess, "run", lambda *a, **k: None)
    monkeypatch.setattr(sandbox, "run", lambda args, *a, **k: (calls.append(args[0]), (125, "cannot pull image", False) if args[0] == "docker" else (0, "1 passed", False))[1])
    r = box(tmp_path, mode).test(demo_repo[1], 30, lambda: False)
    if mode == "auto":
        assert r["passed"] and r["where"] == "computer" and "cannot pull image" in r["output_tail"]
    else:
        assert not r["ran"] and "cannot pull image" in r["output_tail"] and set(calls) == {"docker"}


def test_a_slow_install_leaves_time_and_is_not_repeated(tmp_path, monkeypatch):
    waits = []
    monkeypatch.setattr(sandbox, "run", lambda args, cwd, env, timeout, *a, **k: (waits.append((args[1], timeout)), (None, "", True) if args[1] != "test" else (1, "x", False))[1])
    r, b = npm_repo(tmp_path, dependencies={"a": "1"}), box(tmp_path)
    b.deadline = time.monotonic() + 600
    b.test(r, 3000, lambda: False), b.test(r, 3000, lambda: False)
    assert [w for w, _ in waits] == ["install", "test", "test"] and waits[0][1] <= 200 and waits[1][1] <= 600


def test_without_docker_a_must_stops_before_it_costs(go):  # noqa: F811
    sandbox.save(go.m.cfg.home, True, "on")
    j = go()
    assert j.status == "error" and go.runs == [] and "Docker" in [d for _, k, d in j.events if k == "error"][0]["message"]


def test_a_private_project_starts_from_the_right_branch(tmp_path, monkeypatch):
    seen = []

    def git(args, cwd, home, timeout=120, cancelled=None, ok_codes=(0,), env=None, keep=0):
        seen.append(args)
        if not any("gh auth" in a for a in args):
            raise gitops.GitError("git_failed", "git ls-remote failed: fatal: could not read Username for 'https://github.com'")
        return "x"
    monkeypatch.setattr(gitops, "git", git)
    monkeypatch.setattr(gitops.shutil, "which", lambda n, **k: "gh")
    assert gitops.auto_base("https://github.com/me/private.git", tmp_path, tmp_path) == "develop01"
    monkeypatch.setattr(gitops.shutil, "which", lambda n, **k: None)
    with pytest.raises(gitops.GitError):
        gitops.auto_base("https://github.com/me/private.git", tmp_path, tmp_path)


def test_a_change_in_several_commits_is_never_half_undone(hub):
    hub.merge("squash")
    hub.state.update(additions=2, deletions=1)
    with pytest.raises(ValidationError) as e:
        hub.back()
    assert e.value.code == "several" and not hub.pushed
