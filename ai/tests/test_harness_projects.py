"""Atlas Code: the ~/.atlas folder layout, the project list, checkpoints and /rewind, background shells,
parallel read-only tools, streaming events, ripgrep."""
from __future__ import annotations

import json
import sys
import time

import pytest

from atlas_ai.harness import Agent, ScriptedProvider
from atlas_ai.harness.commands import run_command
from atlas_ai.harness.projects import ProjectRegistry, project_home, project_id
from atlas_ai.harness.providers import text, tool_use
from atlas_ai.harness.settings import Settings
from atlas_ai.harness.tools import build_tools, run_tool

from harness_util import ctx_for, home_env, make_ws


@pytest.fixture
def env(tmp_path):
    return home_env(tmp_path)


def test_folder_layout_and_registry(tmp_path, env):
    a, b = tmp_path / "one" / "app", tmp_path / "two" / "app"
    a.mkdir(parents=True)
    b.mkdir(parents=True)
    reg = ProjectRegistry(env)
    pa, pb = reg.add(str(a)), reg.add(str(b), name="Second app")
    assert pa.id != pb.id and pa.id.startswith("app-") and pb.name == "Second app"
    home = tmp_path / "atlas_home"
    assert (home / "projects.json").exists()
    assert (project_home(a, env) / "sessions").is_dir()
    assert json.loads((project_home(a, env) / "project.json").read_text())["path"] == str(a.resolve())
    reg.update(pb.id, pinned=True)
    reg.update(pa.id, touch=True)
    assert [p.id for p in reg.list()] == [pb.id, pa.id]  # pinned first, then recently opened
    assert reg.add(str(a)).id == pa.id and len(reg.list()) == 2  # adding twice keeps one entry
    assert reg.remove(pa.id) and not reg.remove(pa.id)
    assert a.exists()  # removing a project never touches its folder
    assert reg.get("../../etc") is None


@pytest.mark.threat
def test_browser_can_add_projects_only_inside_allowed_roots(tmp_path, env):
    inside, outside = tmp_path / "code" / "x", tmp_path / "private"
    inside.mkdir(parents=True)
    outside.mkdir()
    reg = ProjectRegistry(env, roots=[tmp_path / "code"])
    assert reg.add(str(inside), from_browser=True).name == "x"
    with pytest.raises(PermissionError):
        reg.add(str(outside), from_browser=True)
    with pytest.raises(PermissionError):
        reg.add(str(inside / ".." / ".." / "private"), from_browser=True)
    with pytest.raises(ValueError):
        reg.add("relative/path")
    with pytest.raises(ValueError):
        reg.add(str(tmp_path / "missing"))
    reg.add(str(outside))  # the CLI (you, on your machine) may add any folder


def test_roots_from_env(tmp_path):
    import os
    raw = os.pathsep.join([str(tmp_path / "a"), str(tmp_path / "b")])
    assert ProjectRegistry.roots_from_env({"ATLAS_CODE_ROOTS": raw}) == [tmp_path / "a", tmp_path / "b"]


def test_sessions_live_in_the_project_folder(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider([[text("hi")]]), env=env, settings=Settings())
    ag.run("hello")
    assert ag.store.path(ag.session_id).parent == project_home(ws, env) / "sessions"
    assert project_id(ws) in str(ag.store.path(ag.session_id))


def edit_steps():
    return [
        [tool_use("Read", file_path="calc.py")],
        [tool_use("Edit", file_path="calc.py", old_string="a - b", new_string="a + b"),
         tool_use("Write", file_path="new.py", content="x = 1\n")],
        [text("done one")],
        [tool_use("Read", file_path="calc.py")],
        [tool_use("Edit", file_path="calc.py", old_string="a + b", new_string="a * b")],
        [text("done two")],
    ]


def test_rewind_restores_files_and_conversation(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider(edit_steps()), env=env, settings=Settings(), mode="auto")
    ag.run("fix add")
    ag.run("now multiply")
    assert "a * b" in (ws / "calc.py").read_text()
    cps = ag.checkpoints()
    assert [c["files"] for c in cps] == [["calc.py", "new.py"], ["calc.py"]]
    out = ag.rewind(1)
    assert out["files"] == ["calc.py"] and "a + b" in (ws / "calc.py").read_text()
    assert ag.messages[-1]["content"][0]["text"] == "done one"
    out = ag.rewind(1)
    assert "a - b" in (ws / "calc.py").read_text() and not (ws / "new.py").exists()  # a new file is removed again
    assert ag.messages == [] and ag.checkpoints() == []
    with pytest.raises(ValueError):
        ag.rewind(1)


def test_rewind_code_only_and_after_resume(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider(edit_steps()[:3]), env=env, settings=Settings(), mode="auto")
    ag.run("fix add")
    again = Agent(ws, ScriptedProvider([]), env=env, settings=Settings(), session_id=ag.session_id, resume=True)
    assert again.checkpoints()[0]["files"] == ["calc.py", "new.py"]
    res = run_command(again, "/rewind code")
    assert "Put back 2 files" in res.text and "a - b" in (ws / "calc.py").read_text()
    assert len(again.messages) == len(ag.messages)  # the conversation is kept
    assert "Nothing" in run_command(Agent(ws, ScriptedProvider([]), env=env, settings=Settings()), "/rewind").text


def test_rewind_list_command(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider(edit_steps()[:3]), env=env, settings=Settings(), mode="auto")
    ag.run("fix add")
    assert "1. fix add (calc.py, new.py)" in run_command(ag, "/checkpoints").text


@pytest.mark.skipif(sys.platform == "win32", reason="posix shell commands")
def test_background_shell_output_and_kill(tmp_path):
    ws = make_ws(tmp_path)
    T = build_tools()
    ctx = ctx_for(ws)
    out = run_tool(T["Bash"], ctx, {"command": "echo ready; sleep 30", "run_in_background": True})
    sid = out.meta["bash_id"]
    assert out.meta["background"] and sid == "bash_1"
    time.sleep(0.5)
    first = run_tool(T["BashOutput"], ctx, {"bash_id": sid})
    assert "ready" in first.content and "running" in first.content
    assert "(no new output)" in run_tool(T["BashOutput"], ctx, {"bash_id": sid}).content
    run_tool(T["KillShell"], ctx, {"shell_id": sid})
    time.sleep(0.2)
    assert "exited" in run_tool(T["BashOutput"], ctx, {"bash_id": sid}).content
    assert run_tool(T["BashOutput"], ctx, {"bash_id": "nope"}).is_error
    ctx.kill_shells()


@pytest.mark.threat
def test_background_command_still_needs_permission(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider([[tool_use("Bash", command="git push", run_in_background=True)], [text("ok")]]),
               env=env, settings=Settings(), mode="auto")
    ev = []
    ag.on_event = ev.append
    ag.run("go")
    r = [e.data for e in ev if e.type == "tool_result"][0]
    assert r["is_error"] and "denied" in r["content"].lower() and not ag.ctx.shells


def test_read_only_tools_run_in_parallel(tmp_path, env, monkeypatch):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider([[tool_use("Read", file_path="calc.py"), tool_use("Grep", pattern="add"),
                                      tool_use("Glob", pattern="*.py"), tool_use("LS")], [text("ok")]]),
               env=env, settings=Settings())
    import threading
    seen = set()
    orig = ag._handle_tool

    def spy(u):
        seen.add(threading.current_thread().name)
        time.sleep(0.2)
        return orig(u)
    monkeypatch.setattr(ag, "_handle_tool", spy)
    t0 = time.monotonic()
    ag.run("look")
    assert time.monotonic() - t0 < 0.6 and len(seen) > 1
    ids = [b["id"] for b in ag.messages[1]["content"] if b["type"] == "tool_use"]
    assert [b["tool_use_id"] for b in ag.messages[2]["content"]] == ids  # order kept


def test_calls_that_need_a_prompt_stay_in_order(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider([[tool_use("Read", file_path="calc.py"), tool_use("Bash", command="echo hi")],
                                     [text("ok")]]), env=env, settings=Settings())
    assert not all(ag._parallel_ok(u) for u in [{"name": "Read", "input": {"file_path": "calc.py"}},
                                                 {"name": "Bash", "input": {"command": "echo hi"}}])


def test_streamed_reply_arrives_in_pieces(tmp_path, env):
    ws = make_ws(tmp_path)
    ev = []
    ag = Agent(ws, ScriptedProvider([[text("fixed it now")]], stream=True), env=env, settings=Settings(),
               on_event=ev.append)
    ag.run("go")
    deltas = [e.data["text"] for e in ev if e.type == "assistant_delta"]
    assert "".join(deltas).strip() == "fixed it now" and len(deltas) == 3
    assert [e.data["text"] for e in ev if e.type == "assistant_text"] == ["fixed it now"]


@pytest.mark.parametrize("use_rg", [True, False])
def test_grep_and_glob_give_the_same_answers_with_and_without_ripgrep(tmp_path, use_rg):
    ws = make_ws(tmp_path)
    (ws / "node_modules").mkdir()
    (ws / "node_modules" / "dep.py").write_text("def add(): pass\n")
    T = build_tools()
    ctx = ctx_for(ws)
    ctx.use_rg = use_rg
    files = run_tool(T["Grep"], ctx, {"pattern": "def add"}).content.splitlines()
    assert files == ["calc.py"]
    content = run_tool(T["Grep"], ctx, {"pattern": "ADD", "-i": True, "output_mode": "content"}).content
    assert "calc.py:1:def add(a, b):" in content
    assert "test_calc.py:" in run_tool(T["Grep"], ctx, {"pattern": "add", "output_mode": "count"}).content
    secret = run_tool(T["Grep"], ctx, {"pattern": "SECRET", "output_mode": "content"}).content
    assert "do-not-read" not in secret and ".env.example:1:" in secret and "\n.env:" not in "\n" + secret
    assert set(run_tool(T["Glob"], ctx, {"pattern": "**/*.py"}).content.splitlines()) == {"calc.py", "test_calc.py"}
    assert run_tool(T["Grep"], ctx, {"pattern": "nothing-here"}).content == "No matches found"


# --------------------------------------------------- review round 2: regression tests

def test_rewind_puts_files_back_after_the_agent_changed_folder(tmp_path, env):
    """A `cd` inside a Bash call must not move where /rewind writes the old file back."""
    ws = make_ws(tmp_path)
    steps = [
        [tool_use("Read", file_path="src/app.ts")],
        [tool_use("Edit", file_path="src/app.ts", old_string="hi ", new_string="hello ")],
        [tool_use("Bash", command="cd src")],
        [text("done")],
    ]
    ag = Agent(ws, ScriptedProvider(steps), env=env, settings=Settings(), mode="auto")
    ag.run("change the greeting")
    assert "hello " in (ws / "src" / "app.ts").read_text()
    ag.rewind(1)
    assert "hi " in (ws / "src" / "app.ts").read_text()
    assert not (ws / "src" / "src").exists()  # never written one folder deeper


def test_rewind_says_which_files_it_cannot_put_back(tmp_path, env):
    ws = make_ws(tmp_path)
    big = ws / "big.txt"
    big.write_text("x" * 50, encoding="utf-8")
    steps = [[tool_use("Read", file_path="big.txt")],
             [tool_use("Write", file_path="big.txt", content="new")], [text("done")]]
    ag = Agent(ws, ScriptedProvider(steps), env=env, settings=Settings(), mode="auto")
    ag.MAX_SNAPSHOT_BYTES = 10  # pretend the old file was too big to keep
    ag.run("replace it")
    assert ag.checkpoints()[0]["skipped"] == ["big.txt"]
    out = ag.rewind(1)
    assert out["skipped"] == ["big.txt"] and out["files"] == []
    assert big.read_text() == "new"  # unchanged, and the user is told


def test_code_only_rewind_is_not_replayed_after_a_resume(tmp_path, env):
    ws = make_ws(tmp_path)
    ag = Agent(ws, ScriptedProvider(edit_steps()[:3]), env=env, settings=Settings(), mode="auto")
    ag.run("fix add")
    run_command(ag, "/rewind code")
    assert "a - b" in (ws / "calc.py").read_text()
    (ws / "calc.py").write_text("def add(a, b):\n    return a + b  # my later work\n", encoding="utf-8")
    again = Agent(ws, ScriptedProvider([]), env=env, settings=Settings(), session_id=ag.session_id, resume=True)
    assert again.checkpoints() == [] or all(c["files"] == [] for c in again.checkpoints())
    assert "Put back 0 files" in run_command(again, "/rewind code").text
    assert "my later work" in (ws / "calc.py").read_text()


def test_registry_survives_writes_from_two_processes(tmp_path, env):
    import threading
    reg = ProjectRegistry(env)
    folders = []
    for i in range(8):
        d = tmp_path / f"p{i}"
        d.mkdir()
        folders.append(d)
    threads = [threading.Thread(target=ProjectRegistry(env).add, args=(f,)) for f in folders]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len({p.id for p in reg.list()}) >= 8  # no project lost to a last-writer-wins race
