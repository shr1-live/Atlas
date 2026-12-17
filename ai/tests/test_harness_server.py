"""Atlas Code local server: token auth, sessions, SSE stream, permission answers, files, TTS."""
from __future__ import annotations

import json
import sys
import threading
import time

import pytest
from fastapi.testclient import TestClient

from atlas_ai.harness import ScriptedProvider
from atlas_ai.harness.providers import text, tool_use
from atlas_ai.harness.server import Hub, create_app
from atlas_ai.harness.settings import Settings
from atlas_ai.harness.projects import ProjectRegistry, project_id
from atlas_ai.harness.tools import build_tools, run_tool
from atlas_ai.harness.tts import NeuralTTS

from harness_util import home_env, make_ws

TOKEN = "test-token-123"
H = {"Authorization": f"Bearer {TOKEN}"}


def sse_events(resp) -> list[dict]:
    out = []
    for chunk in resp.text.split("\n\n"):
        for line in chunk.splitlines():
            if line.startswith("data: ") and line != "data: {}":
                out.append(json.loads(line[6:]))
    return out


@pytest.fixture
def setup(tmp_path):
    ws = make_ws(tmp_path)
    steps: list = []
    hub = Hub(ws, lambda: ScriptedProvider(steps), settings=Settings(), env=home_env(tmp_path))
    fetched = []

    def fake_fetch(url, headers, body, timeout):
        fetched.append((url, headers, json.loads(body)))
        return 200, b"ID3-mp3-bytes"
    tts = NeuralTTS("tts-key", fetch=fake_fetch)
    app = create_app(hub, TOKEN, origins=["http://localhost:5173"], tts=tts)
    return TestClient(app), steps, ws, fetched


@pytest.mark.threat
def test_every_route_needs_the_token(setup):
    c, *_ = setup
    assert c.get("/health").status_code == 200
    for method, url in [("get", "/v1/code/info"), ("post", "/v1/code/sessions"), ("get", "/v1/code/files"),
                        ("get", "/v1/code/git"), ("post", "/v1/code/tts")]:
        r = getattr(c, method)(url, headers={"Authorization": "Bearer wrong"})
        assert r.status_code == 401 and r.json()["error"]["code"] == "unauthorized"
        assert getattr(c, method)(url).status_code == 401


@pytest.mark.threat
def test_cors_only_for_the_configured_origin(setup):
    c, *_ = setup
    ok = c.options("/v1/code/info", headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET"})
    assert ok.headers.get("access-control-allow-origin") == "http://localhost:5173"
    bad = c.options("/v1/code/info", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"})
    assert bad.headers.get("access-control-allow-origin") is None


def test_info_session_and_stream(setup):
    c, steps, ws, _ = setup
    info = c.get("/v1/code/info", headers=H).json()
    assert info["workspace"] == "ws" and info["provider"] == "scripted" and "plan" in info["modes"]
    assert any(cmd["name"] == "compact" for cmd in info["commands"])
    steps += [[tool_use("Read", file_path="calc.py")], [text("It subtracts.")]]
    s = c.post("/v1/code/sessions", json={"mode": "auto"}, headers=H).json()
    r = c.post(f"/v1/code/sessions/{s['id']}/messages", json={"text": "what does add do?"}, headers=H)
    assert r.headers["content-type"].startswith("text/event-stream")
    ev = sse_events(r)
    kinds = [e["type"] for e in ev]
    assert kinds[0] == "session" and "tool_use" in kinds and "tool_result" in kinds and kinds[-1] == "done"
    assert [e for e in ev if e["type"] == "assistant_text"][-1]["data"]["text"] == "It subtracts."
    st = c.get(f"/v1/code/sessions/{s['id']}", headers=H).json()
    assert st["running"] is False and len(st["transcript"]) == 4 and st["mode"] == "auto"
    assert c.get("/v1/code/sessions", headers=H).json()["saved"][0]["title"] == "what does add do?"


def test_permission_prompt_answered_over_http(setup):
    c, steps, ws, _ = setup
    steps += [[tool_use("Write", file_path="new.txt", content="hello")], [text("written")]]
    s = c.post("/v1/code/sessions", json={}, headers=H).json()
    sid = s["id"]
    box = {}

    def answer_when_asked():
        for _ in range(200):
            st = c.get(f"/v1/code/sessions/{sid}", headers=H).json()
            if st["pending"]:
                box["r"] = c.post(f"/v1/code/sessions/{sid}/permissions/{st['pending'][0]}",
                                  json={"decision": "allow"}, headers=H)
                return
            time.sleep(0.02)
    th = threading.Thread(target=answer_when_asked)
    th.start()
    ev = sse_events(c.post(f"/v1/code/sessions/{sid}/messages", json={"text": "write it"}, headers=H))
    th.join()
    assert box["r"].status_code == 200 and (ws / "new.txt").read_text() == "hello"
    perm = [e for e in ev if e["type"] == "permission_request"][0]["data"]
    assert perm["tool"] == "Write" and perm["always_rule"] == "Write"
    assert c.post(f"/v1/code/sessions/{sid}/permissions/perm_nope", json={"decision": "allow"}, headers=H).status_code == 404
    assert c.post(f"/v1/code/sessions/{sid}/permissions/x", json={"decision": "maybe"}, headers=H).status_code == 422


def test_mode_command_and_errors(setup):
    c, steps, *_ = setup
    sid = c.post("/v1/code/sessions", json={}, headers=H).json()["id"]
    assert c.patch(f"/v1/code/sessions/{sid}", json={"mode": "plan"}, headers=H).json()["mode"] == "plan"
    assert c.patch(f"/v1/code/sessions/{sid}", json={"mode": "yolo"}, headers=H).status_code == 400
    r = c.post(f"/v1/code/sessions/{sid}/command", json={"line": "/todos"}, headers=H).json()
    assert "No todos" in r["text"]
    assert c.post(f"/v1/code/sessions/{sid}/command", json={"line": "todos"}, headers=H).status_code == 400
    assert c.get("/v1/code/sessions/nope", headers=H).status_code == 404
    assert c.post(f"/v1/code/sessions/{sid}/messages", json={"text": "   "}, headers=H).status_code == 400
    assert c.post("/v1/code/sessions", json={"mode": "yolo"}, headers=H).status_code == 400
    assert c.post("/v1/code/sessions", json={"resume": "20990101-000000-abcdef"}, headers=H).status_code == 404
    assert c.post(f"/v1/code/sessions/{sid}/interrupt", headers=H).json()["ok"] is True


@pytest.mark.threat
def test_files_api_stays_in_the_workspace_and_hides_secrets(setup):
    c, _, ws, _ = setup
    names = [e["name"] for e in c.get("/v1/code/files", headers=H).json()["entries"]]
    assert "src" in names and "calc.py" in names and ".env" not in names and ".env.example" in names
    assert c.get("/v1/code/file", params={"path": "calc.py"}, headers=H).json()["content"].startswith("def add")
    assert c.get("/v1/code/file", params={"path": ".env"}, headers=H).status_code == 403
    assert c.get("/v1/code/file", params={"path": "../../etc/passwd"}, headers=H).status_code == 400
    assert c.get("/v1/code/files", params={"path": ".."}, headers=H).status_code == 400
    assert c.get("/v1/code/file", params={"path": "missing.py"}, headers=H).status_code == 404


def test_git_endpoint_without_a_repo_is_empty(setup):
    c, *_ = setup
    g = c.get("/v1/code/git", headers=H).json()
    assert g["changes"] == [] and g["branch"] is None


def test_tts_uses_the_server_key_only(setup):
    c, _, _, fetched = setup
    r = c.post("/v1/code/tts", json={"text": "Hello there", "voice": "nova"}, headers=H)
    assert r.status_code == 200 and r.headers["content-type"] == "audio/mpeg" and r.content == b"ID3-mp3-bytes"
    url, headers, body = fetched[0]
    assert url.endswith("/audio/speech") and headers["Authorization"] == "Bearer tts-key"
    assert body["voice"] == "nova" and body["input"] == "Hello there"
    assert "tts-key" not in r.text


def test_tts_absent_is_a_clear_404(tmp_path):
    ws = make_ws(tmp_path)
    app = create_app(Hub(ws, lambda: ScriptedProvider([]), settings=Settings(), env=home_env(tmp_path)), TOKEN)
    r = TestClient(app).post("/v1/code/tts", json={"text": "hi"}, headers=H)
    assert r.status_code == 404 and r.json()["error"]["code"] == "no_tts"


def test_tts_from_env():
    assert NeuralTTS.from_env({}) is None
    t = NeuralTTS.from_env({"ATLAS_TTS_API_KEY": "k", "ATLAS_TTS_VOICE": "sage"})
    assert t.voice == "sage" and t.model == "gpt-4o-mini-tts"


def test_projects_api_multi_project_sessions_and_rewind(tmp_path):
    ws = make_ws(tmp_path)
    code_root = tmp_path / "code"
    other = code_root / "other-app"
    other.mkdir(parents=True)
    (other / "main.py").write_text("print('other')\n")
    secret = tmp_path / "private"
    secret.mkdir()
    steps = [[tool_use("Read", file_path="main.py")],
             [tool_use("Edit", file_path="main.py", old_string="other", new_string="changed")], [text("done")]]
    hub = Hub(ws, lambda: ScriptedProvider(list(steps)), settings=Settings(), env=home_env(tmp_path), roots=[code_root])
    c = TestClient(create_app(hub, TOKEN))
    info = c.get("/v1/code/info", headers=H).json()
    assert info["default_project"] == hub.default_id and info["can_add_projects"] is True
    assert [p["default"] for p in info["projects"]] == [True]
    added = c.post("/v1/code/projects", json={"path": str(other), "name": "Other"}, headers=H)
    assert added.status_code == 201 and added.json()["name"] == "Other"
    pid = added.json()["id"]
    assert c.post("/v1/code/projects", json={"path": str(secret)}, headers=H).status_code == 403
    assert c.post("/v1/code/projects", json={"path": "relative"}, headers=H).status_code == 400
    assert len(c.get("/v1/code/projects", headers=H).json()["projects"]) == 2
    names = [e["name"] for e in c.get("/v1/code/files", params={"project": pid}, headers=H).json()["entries"]]
    assert names == ["main.py"]
    s = c.post("/v1/code/sessions", json={"project": pid, "mode": "auto"}, headers=H).json()
    assert s["project"] == pid
    sse_events(c.post(f"/v1/code/sessions/{s['id']}/messages", json={"text": "change it"}, headers=H))
    assert "changed" in (other / "main.py").read_text()
    st = c.get(f"/v1/code/sessions/{s['id']}", headers=H).json()
    assert st["checkpoints"][0]["files"] == ["main.py"]
    r = c.post(f"/v1/code/sessions/{s['id']}/rewind", json={"turns": 1}, headers=H).json()
    assert r["rewound"]["files"] == ["main.py"] and "other" in (other / "main.py").read_text()
    assert c.post(f"/v1/code/sessions/{s['id']}/rewind", json={}, headers=H).status_code == 400
    assert c.get(f"/v1/code/projects/{pid}/sessions", headers=H).json()["saved"][0]["title"] == "change it"
    assert c.patch(f"/v1/code/projects/{pid}", json={"pinned": True}, headers=H).json()["pinned"] is True
    assert c.delete(f"/v1/code/projects/{hub.default_id}", headers=H).status_code == 400
    assert c.delete(f"/v1/code/projects/{pid}", headers=H).json()["ok"] is True
    assert other.exists()
    assert c.post("/v1/code/sessions", json={"project": pid}, headers=H).status_code == 404
    assert c.get("/v1/code/files", params={"project": "../x"}, headers=H).status_code == 404


def test_without_roots_the_page_cannot_add_projects(tmp_path):
    ws = make_ws(tmp_path)
    hub = Hub(ws, lambda: ScriptedProvider([]), settings=Settings(), env=home_env(tmp_path), roots=[])
    c = TestClient(create_app(hub, TOKEN))
    assert c.get("/v1/code/info", headers=H).json()["can_add_projects"] is False
    assert c.post("/v1/code/projects", json={"path": str(tmp_path)}, headers=H).status_code == 403


# --------------------------------------------------- review round 2: regression tests

def test_a_project_outside_the_allowed_roots_cannot_be_read(tmp_path):
    """The terminal can register any folder. With ATLAS_CODE_ROOTS set, the page may not read it."""
    ws = make_ws(tmp_path)
    code_root = tmp_path / "code"
    code_root.mkdir()
    private = tmp_path / "private-notes"
    private.mkdir()
    (private / "secrets.txt").write_text("my bank code\n")
    env = home_env(tmp_path)
    ProjectRegistry(env).add(private)  # as `atlas-code projects add` would
    hub = Hub(ws, lambda: ScriptedProvider([]), settings=Settings(), env=env, roots=[code_root])
    c = TestClient(create_app(hub, TOKEN))
    pid = project_id(private)
    assert c.get("/v1/code/files", params={"project": pid}, headers=H).status_code == 403
    r = c.get("/v1/code/file", params={"path": "secrets.txt", "project": pid}, headers=H)
    assert r.status_code == 403 and "my bank code" not in r.text


def test_resume_does_not_hand_back_a_session_from_another_project(tmp_path):
    ws = make_ws(tmp_path)
    code_root = tmp_path / "code"
    other = code_root / "other-app"
    other.mkdir(parents=True)
    hub = Hub(ws, lambda: ScriptedProvider([]), settings=Settings(), env=home_env(tmp_path), roots=[code_root])
    c = TestClient(create_app(hub, TOKEN))
    pid = c.post("/v1/code/projects", json={"path": str(other)}, headers=H).json()["id"]
    a = c.post("/v1/code/sessions", json={}, headers=H).json()          # default project
    # Asking for project B while resuming a session of project A must not hand back A's session.
    b = c.post("/v1/code/sessions", json={"project": pid, "resume": a["id"]}, headers=H)
    assert b.status_code == 404 or b.json()["project"] == pid
    again = c.post("/v1/code/sessions", json={"resume": a["id"]}, headers=H).json()
    assert again["id"] == a["id"]  # resuming inside its own project still works


def test_stopping_a_run_also_stops_background_commands(tmp_path):
    ws = make_ws(tmp_path)
    hub = Hub(ws, lambda: ScriptedProvider([]), settings=Settings(), env=home_env(tmp_path))
    c = TestClient(create_app(hub, TOKEN))
    sid = c.post("/v1/code/sessions", json={"mode": "auto"}, headers=H).json()["id"]
    agent = hub.sessions[sid].agent
    out = run_tool(build_tools()["Bash"], agent.ctx,
                   {"command": f"{sys.executable.replace(chr(92), "/")} -c \"import time; time.sleep(30)\"", "run_in_background": True})
    assert not out.is_error and agent.ctx.shells
    assert c.post(f"/v1/code/sessions/{sid}/interrupt", headers=H).status_code == 200
    time.sleep(0.5)
    assert all(sh.proc.poll() is not None for sh in agent.ctx.shells.values())
