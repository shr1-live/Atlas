"""Atlas Code CLI: headless runs, output formats, printer."""
from __future__ import annotations

import io
import json

import pytest

from atlas_ai.harness import cli
from atlas_ai.harness.core_types import Event
from atlas_ai.harness.providers import ScriptedProvider, text, tool_use

from harness_util import make_ws


@pytest.fixture
def ws(tmp_path, monkeypatch):
    monkeypatch.setenv("ATLAS_HOME", str(tmp_path / "home"))
    monkeypatch.delenv("ATLAS_TRUST_PROJECT", raising=False)
    return make_ws(tmp_path)


def fake_provider(monkeypatch, steps):
    monkeypatch.setattr(cli, "pick_provider", lambda **kw: ScriptedProvider(steps))
    monkeypatch.setattr(cli, "pick_fast_provider", lambda main: None)


def test_headless_json(ws, monkeypatch, capsys):
    fake_provider(monkeypatch, [[tool_use("Read", file_path="calc.py")], [text("add subtracts")]])
    code = cli.main(["-p", "explain add", "-w", str(ws), "--output-format", "json"])
    out = json.loads(capsys.readouterr().out)
    assert code == 0 and out["result"] == "add subtracts" and out["turns"] == 2 and out["stop_reason"] == "end_turn"


def test_headless_stream_json_and_denied_write(ws, monkeypatch, capsys):
    fake_provider(monkeypatch, [[tool_use("Write", file_path="x.txt", content="x")], [text("could not write")]])
    cli.main(["-p", "write x", "-w", str(ws), "--output-format", "stream-json"])
    lines = [json.loads(ln) for ln in capsys.readouterr().out.splitlines()]
    assert lines[0]["type"] == "session" and lines[-1]["type"] == "done"
    assert not (ws / "x.txt").exists()


def test_allowed_tools_and_continue(ws, monkeypatch, capsys):
    fake_provider(monkeypatch, [[tool_use("Write", file_path="x.txt", content="x")], [text("ok")]])
    cli.main(["-p", "write x", "-w", str(ws), "--allowedTools", "Write", "--output-format", "json"])
    first = json.loads(capsys.readouterr().out)
    assert (ws / "x.txt").read_text() == "x"
    fake_provider(monkeypatch, [[text("continued")]])
    cli.main(["-p", "and now?", "-w", str(ws), "--continue", "--output-format", "json"])
    second = json.loads(capsys.readouterr().out)
    assert second["session_id"] == first["session_id"]


def test_missing_model_is_a_clear_exit(ws, monkeypatch, capsys):
    from atlas_ai.harness.providers import ProviderError

    def boom(**kw):
        raise ProviderError("ANTHROPIC_API_KEY is not set")
    monkeypatch.setattr(cli, "pick_provider", boom)
    assert cli.main(["-p", "x", "-w", str(ws)]) == 2
    assert "cannot start" in capsys.readouterr().err


def test_printer_renders_the_claude_code_style_lines():
    buf = io.StringIO()
    p = cli.Printer(out=buf, verbose=True)
    p(Event("assistant_text", {"text": "Looking"}))
    p(Event("tool_use", {"name": "Bash", "summary": "npm test"}))
    p(Event("tool_result", {"content": "1\n2\n3", "is_error": False, "meta": {}}))
    p(Event("tool_result", {"content": "", "meta": {"diff": "--- a\n+++ b\n-x\n+y", "added": 1, "removed": 1, "path": "a.py"}}))
    p(Event("todos", {"todos": [{"content": "Fix", "status": "in_progress"}, {"content": "Test", "status": "pending"}]}))
    p(Event("verify", {"command": "npm test", "ok": True, "attempt": 1}))
    p(Event("done", {"total_usage": {"input_tokens": 10, "output_tokens": 2, "cost_usd": 0.0}}))
    out = buf.getvalue()
    for s in ("● Looking", "⏺ Bash(npm test)", "⎿ 1", "+1 -1 in a.py", "Fix", "Verify `npm test`", "10 in / 2 out"):
        assert s in out


def test_projects_command(ws, tmp_path, capsys):
    assert cli.main(["projects", "add", str(ws), "My app"]) == 0
    assert "Added My app" in capsys.readouterr().out
    assert cli.main(["projects"]) == 0
    out = capsys.readouterr().out
    assert "My app" in out and str(ws) in out
    pid = out.split()[0] if not out.startswith("*") else out.split()[1]
    assert cli.main(["projects", "pin", pid]) == 0
    assert cli.main(["projects", "add", str(tmp_path / "missing")]) == 2
    assert cli.main(["projects", "nonsense"]) == 2
    assert cli.main(["projects", "remove", pid]) == 0
    assert ws.exists()


def test_project_flag_opens_a_saved_project(ws, monkeypatch, capsys):
    cli.main(["projects", "add", str(ws), "demo"])
    capsys.readouterr()
    fake_provider(monkeypatch, [[tool_use("LS")], [text("listed")]])
    assert cli.main(["-p", "list it", "--project", "demo", "--output-format", "json"]) == 0
    assert json.loads(capsys.readouterr().out)["result"] == "listed"
    assert cli.main(["-p", "x", "--project", "nope"]) == 2


def test_printer_shows_a_streamed_reply_once():
    buf = io.StringIO()
    p = cli.Printer(out=buf)
    for piece in ("Fix", "ed ", "it."):
        p(Event("assistant_delta", {"text": piece}))
    p(Event("assistant_text", {"text": "Fixed it."}))
    out = buf.getvalue()
    assert out.count("Fixed it.") == 1 and out.count("●") == 1
