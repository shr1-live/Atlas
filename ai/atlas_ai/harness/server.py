"""Local HTTP server for the web Code page.

    python -m atlas_ai.harness serve --workspace D:\\path\\to\\project --port 8765

Security (this server can run commands on your machine):
- It listens on 127.0.0.1 only, unless you pass --host yourself.
- Every call needs `Authorization: Bearer <token>`. The token comes from ATLAS_CODE_TOKEN or is
  made at start-up and printed once in the console. It is never put in a URL.
- CORS allows only ATLAS_CODE_ORIGINS (default: the Vite dev server on port 5173 and 4173).
- The browser can switch between registered projects. If ATLAS_CODE_ROOTS is set, both adding and
  reading a project are limited to those folders (the start-up workspace always stays readable).
  With ATLAS_CODE_ROOTS unset, the browser cannot add a project at all, but the token can read any
  project already registered from the terminal, so treat the token as a key to all of them.
- Every tool call still goes through the same permission rules; "ask" prompts appear in the page.
"""
from __future__ import annotations

import hmac
from contextlib import asynccontextmanager
import json
import os
import queue
import secrets
import subprocess
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from .commands import list_commands, run_command
from .core_types import Event
from .loop import Agent, git_branch
from .permissions import PermissionPolicy
from .providers import Provider, ProviderError, pick_fast_provider, pick_provider
from .projects import ProjectRegistry, _within
from .session import SessionStore
from .settings import MODES, Settings, load_settings
from .tools import SKIP_DIRS, ToolContext, ToolError
from .tts import NeuralTTS, TTSError

PERMISSION_TIMEOUT_S = 15 * 60
MAX_FILE_VIEW = 400_000


class SessionIn(BaseModel):
    mode: str | None = None
    resume: str | None = Field(default=None, max_length=64)
    project: str | None = Field(default=None, max_length=64)


class ProjectIn(BaseModel):
    path: str = Field(min_length=1, max_length=1000)
    name: str | None = Field(default=None, max_length=80)


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, max_length=80)
    pinned: bool | None = None


class RewindIn(BaseModel):
    turns: int = Field(default=1, ge=1, le=100)
    code: bool = True
    conversation: bool = True


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=100_000)


class PermissionIn(BaseModel):
    decision: str = Field(pattern="^(allow|always|deny)$")


class ModeIn(BaseModel):
    mode: str


class CommandIn(BaseModel):
    line: str = Field(min_length=1, max_length=10_000)


class TTSIn(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)
    voice: str | None = Field(default=None, max_length=40)


@dataclass
class Live:
    agent: Agent
    events: "queue.Queue[dict | None] | None" = None
    pending: dict[str, tuple[threading.Event, list[str]]] = field(default_factory=dict)
    project_id: str = ""
    running: bool = False
    history: list[dict] = field(default_factory=list)  # events of this server process, for reconnects


class Hub:
    """Many projects, one server. `workspace` is the default project; others come from the project list
    (~/.atlas/projects.json). The browser may add a project only inside ATLAS_CODE_ROOTS (or `roots`)."""

    def __init__(self, workspace: Path, provider_factory: Callable[[], Provider], *, settings: Settings | None = None,
                 mode: str | None = None, verify: str | None = None, env: dict | None = None,
                 roots: list[Path] | None = None, fast_provider_factory: Callable[[], Provider | None] | None = None):
        self.workspace = workspace.resolve()
        self.provider_factory = provider_factory
        self.fast_provider_factory = fast_provider_factory
        self.settings = settings
        self.mode = mode
        self.verify = verify
        self.env = env
        self.sessions: dict[str, Live] = {}
        self.lock = threading.Lock()
        self.registry = ProjectRegistry(env, roots=(roots if roots is not None else ProjectRegistry.roots_from_env(env)))
        self.default_id = self.registry.add(self.workspace).id
        self.store = SessionStore(self.workspace, env)

    def path_of(self, pid: str | None) -> Path:
        if not pid or pid == self.default_id:
            return self.workspace
        proj = self.registry.get(pid)
        if proj is None or not Path(proj.path).is_dir():
            raise HTTPException(404, detail={"code": "no_project", "message": "No such project (or its folder is gone)"})
        path = Path(proj.path).resolve()
        if self.registry.roots and path != self.workspace and not _within(path, self.registry.roots):
            raise HTTPException(403, detail={"code": "outside_roots",
                                             "message": "That project is outside ATLAS_CODE_ROOTS"})
        return path

    def _settings(self, path: Path | None = None) -> Settings:
        return self.settings if self.settings is not None else load_settings(path or self.workspace, env=self.env)

    def create(self, mode: str | None, resume: str | None, project: str | None = None) -> Live:
        path = self.path_of(project)
        live_box: dict[str, Live] = {}

        def on_event(e: Event) -> None:
            lv = live_box.get("live")
            if lv is None:
                return
            d = e.to_dict()
            lv.history.append(d)
            if len(lv.history) > 2000:
                del lv.history[:500]
            q = lv.events
            if q is not None:
                q.put(d)

        def ask(req: dict) -> str:
            lv = live_box["live"]
            ev, box = threading.Event(), []
            lv.pending[req["request_id"]] = (ev, box)
            try:
                if not ev.wait(PERMISSION_TIMEOUT_S):
                    return "deny"
                return box[0] if box else "deny"
            finally:
                lv.pending.pop(req["request_id"], None)

        main = self.provider_factory()
        fast = self.fast_provider_factory() if self.fast_provider_factory else None
        agent = Agent(path, main, settings=self._settings(path), mode=mode or self.mode,
                      session_id=resume, resume=bool(resume), on_event=on_event, ask_permission=ask,
                      verify_command=self.verify, env=self.env, store=SessionStore(path, self.env),
                      subagent_provider=fast)
        live = Live(agent, project_id=self.registry.add(path).id if path != self.workspace else self.default_id)
        try:
            self.registry.update(live.project_id, touch=True)
        except KeyError:
            pass
        live_box["live"] = live
        with self.lock:
            self.sessions[agent.session_id] = live
        return live

    def get(self, sid: str) -> Live:
        live = self.sessions.get(sid)
        if live is None:
            raise HTTPException(404, detail={"code": "not_found", "message": "No such session"})
        return live


def _err(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status)


def create_app(hub: Hub, token: str, *, origins: list[str] | None = None, tts: NeuralTTS | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_app):
        yield
        for lv in list(hub.sessions.values()):  # stop background shells when the server stops
            lv.agent.ctx.kill_shells()

    app = FastAPI(title="Atlas Code local server", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=origins or [], allow_methods=["GET", "POST", "PATCH", "DELETE"],
                       allow_headers=["Authorization", "Content-Type"], allow_credentials=False, max_age=600)

    @app.exception_handler(HTTPException)
    async def http_error(_req: Request, exc: HTTPException):
        d = exc.detail if isinstance(exc.detail, dict) else {"code": "error", "message": str(exc.detail)}
        return _err(exc.status_code, d.get("code", "error"), d.get("message", "error"))

    def auth(authorization: str = Header(default="")) -> None:
        given = authorization[7:] if authorization.lower().startswith("bearer ") else ""
        if not given or not hmac.compare_digest(given.encode(), token.encode()):
            raise HTTPException(401, detail={"code": "unauthorized", "message": "Missing or wrong Atlas Code token"})

    guard = [Depends(auth)]

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.get("/v1/code/info", dependencies=guard)
    def info():
        try:
            p = hub.provider_factory()
            provider, model = p.name, p.model
        except ProviderError as e:
            provider, model = "none", str(e)
        return {"workspace": hub.workspace.name, "workspace_path": str(hub.workspace), "provider": provider,
                "model": model, "modes": list(MODES), "branch": git_branch(hub.workspace),
                "neural_tts": tts is not None, "commands": list_commands(hub.workspace, hub.env),
                "verify_command": hub.verify or hub._settings().verify_command,
                "default_project": hub.default_id, "projects": _projects(),
                "can_add_projects": bool(hub.registry.roots), "roots": [str(r) for r in hub.registry.roots]}

    def _projects() -> list[dict]:
        rows = []
        for p in hub.registry.list():
            path = Path(p.path)
            rows.append({**p.to_dict(), "exists": path.is_dir(), "branch": git_branch(path) if path.is_dir() else None,
                         "default": p.id == hub.default_id,
                         "live_sessions": sum(1 for lv in hub.sessions.values() if lv.project_id == p.id)})
        return rows

    @app.get("/v1/code/projects", dependencies=guard)
    def projects():
        return {"default": hub.default_id, "projects": _projects()}

    @app.post("/v1/code/projects", dependencies=guard, status_code=201)
    def add_project(body: ProjectIn):
        try:
            p = hub.registry.add(body.path, body.name, from_browser=True)
        except PermissionError as e:
            raise HTTPException(403, detail={"code": "outside_roots", "message": str(e)}) from None
        except ValueError as e:
            raise HTTPException(400, detail={"code": "bad_path", "message": str(e)}) from None
        return p.to_dict()

    @app.patch("/v1/code/projects/{pid}", dependencies=guard)
    def edit_project(pid: str, body: ProjectPatch):
        try:
            return hub.registry.update(pid, name=body.name, pinned=body.pinned).to_dict()
        except KeyError:
            raise HTTPException(404, detail={"code": "no_project", "message": "No such project"}) from None

    @app.delete("/v1/code/projects/{pid}", dependencies=guard)
    def remove_project(pid: str):
        if pid == hub.default_id:
            raise HTTPException(400, detail={"code": "default_project", "message": "The server's own project stays"})
        if any(lv.project_id == pid and lv.running for lv in hub.sessions.values()):
            raise HTTPException(409, detail={"code": "busy", "message": "A session in this project is still working"})
        if not hub.registry.remove(pid):
            raise HTTPException(404, detail={"code": "no_project", "message": "No such project"})
        return {"ok": True, "note": "Removed from the list. The folder and its history were not touched."}

    @app.get("/v1/code/projects/{pid}/sessions", dependencies=guard)
    def project_sessions(pid: str):
        return {"saved": SessionStore(hub.path_of(pid), hub.env).list(50)}

    @app.get("/v1/code/sessions", dependencies=guard)
    def sessions(project: str | None = None):
        pid = project or hub.default_id
        live = [{"id": sid, "running": lv.running, "messages": len(lv.agent.messages), "project": lv.project_id}
                for sid, lv in hub.sessions.items() if lv.project_id == pid]
        return {"live": live, "saved": SessionStore(hub.path_of(project), hub.env).list(30)}

    @app.post("/v1/code/sessions", dependencies=guard, status_code=201)
    def create(body: SessionIn):
        if body.mode and body.mode not in MODES:
            raise HTTPException(400, detail={"code": "bad_mode", "message": f"mode must be one of {', '.join(MODES)}"})
        live = hub.sessions.get(body.resume or "")
        if live is not None and live.project_id == (body.project or hub.default_id):
            lv = live
        else:
            try:
                lv = hub.create(body.mode, body.resume, body.project)
            except (FileNotFoundError, ValueError):
                raise HTTPException(404, detail={"code": "not_found", "message": "No such saved session"}) from None
            except ProviderError as e:
                raise HTTPException(503, detail={"code": "no_model", "message": str(e)}) from None
        return _state(lv)

    @app.get("/v1/code/sessions/{sid}", dependencies=guard)
    def state(sid: str):
        return _state(hub.get(sid))

    @app.patch("/v1/code/sessions/{sid}", dependencies=guard)
    def set_mode(sid: str, body: ModeIn):
        lv = hub.get(sid)
        try:
            lv.agent.set_mode(body.mode)
        except ValueError as e:
            raise HTTPException(400, detail={"code": "bad_mode", "message": str(e)}) from None
        return _state(lv)

    @app.post("/v1/code/sessions/{sid}/messages", dependencies=guard)
    def send(sid: str, body: MessageIn):
        lv = hub.get(sid)
        if not body.text.strip():
            raise HTTPException(400, detail={"code": "empty", "message": "Type a request first"})
        with hub.lock:
            if lv.running:
                raise HTTPException(409, detail={"code": "busy", "message": "This session is still working"})
            lv.running = True
            q: queue.Queue = queue.Queue()
            lv.events = q

        def work():
            try:
                lv.agent.run(body.text)
            except Exception as e:  # noqa: BLE001 report, never crash the server
                q.put(Event("error", {"message": f"{type(e).__name__}: {e}"}).to_dict())
            finally:
                lv.running = False
                q.put(None)

        threading.Thread(target=work, daemon=True, name=f"atlas-run-{sid}").start()

        def stream():
            yield ": connected\n\n"
            while True:
                try:
                    item = q.get(timeout=15)
                except queue.Empty:
                    yield ": keep-alive\n\n"
                    continue
                if item is None:
                    break
                yield f"event: {item['type']}\ndata: {json.dumps(item, ensure_ascii=False, default=str)}\n\n"
            yield "event: end\ndata: {}\n\n"

        return StreamingResponse(stream(), media_type="text/event-stream",
                                 headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})

    @app.post("/v1/code/sessions/{sid}/permissions/{rid}", dependencies=guard)
    def answer(sid: str, rid: str, body: PermissionIn):
        lv = hub.get(sid)
        pend = lv.pending.get(rid)
        if pend is None:
            raise HTTPException(404, detail={"code": "not_found", "message": "No such open question"})
        ev, box = pend
        box.append(body.decision)
        ev.set()
        return {"ok": True}

    @app.post("/v1/code/sessions/{sid}/interrupt", dependencies=guard)
    def interrupt(sid: str):
        lv = hub.get(sid)
        lv.agent.ctx.kill_shells()  # a dev server left running must stop too
        lv.agent.interrupt()
        for ev, box in list(lv.pending.values()):
            box.append("deny")
            ev.set()
        return {"ok": True, "running": lv.running}

    @app.post("/v1/code/sessions/{sid}/command", dependencies=guard)
    def command(sid: str, body: CommandIn):
        lv = hub.get(sid)
        if lv.running:
            raise HTTPException(409, detail={"code": "busy", "message": "Wait for the run to finish"})
        if not body.line.startswith("/"):
            raise HTTPException(400, detail={"code": "bad_command", "message": "Commands start with /"})
        res = run_command(lv.agent, body.line)
        return {"text": res.text, "prompt": res.prompt, "cleared": res.cleared, "state": _state(lv)}

    def _ctx(project: str | None) -> ToolContext:
        path = hub.path_of(project)
        return ToolContext(path, PermissionPolicy(hub._settings(path)))

    @app.get("/v1/code/files", dependencies=guard)
    def files(path: str = ".", project: str | None = None):
        ctx = _ctx(project)
        try:
            root = ctx.resolve(path)
        except ToolError as e:
            raise HTTPException(400, detail={"code": "bad_path", "message": str(e)}) from None
        if not root.is_dir():
            raise HTTPException(404, detail={"code": "not_found", "message": "Not a folder"})
        rows = []
        for child in sorted(root.iterdir(), key=lambda c: (not c.is_dir(), c.name.lower()))[:500]:
            if child.name in SKIP_DIRS:
                continue
            rel = ctx.rel(child)
            if child.is_file() and ctx.policy.is_secret_read(rel):
                continue
            rows.append({"name": child.name, "path": rel, "dir": child.is_dir(),
                         "size": child.stat().st_size if child.is_file() else None})
        return {"path": ctx.rel(root), "entries": rows}

    @app.get("/v1/code/file", dependencies=guard)
    def file(path: str, project: str | None = None):
        ctx = _ctx(project)
        try:
            p = ctx.resolve(path)
        except ToolError as e:
            raise HTTPException(400, detail={"code": "bad_path", "message": str(e)}) from None
        rel = ctx.rel(p)
        if ctx.policy.is_secret_read(rel):
            raise HTTPException(403, detail={"code": "secret", "message": "This file may hold secrets"})
        if not p.is_file():
            raise HTTPException(404, detail={"code": "not_found", "message": "No such file"})
        with p.open("rb") as fh:
            data = fh.read(MAX_FILE_VIEW)
        if b"\x00" in data[:8000]:
            return {"path": rel, "binary": True, "content": ""}
        return {"path": rel, "binary": False, "content": data.decode("utf-8", errors="replace"),
                "truncated": p.stat().st_size > MAX_FILE_VIEW}

    @app.get("/v1/code/git", dependencies=guard)
    def git(project: str | None = None):
        where = hub.path_of(project)

        def run(*args: str) -> str:
            try:
                r = subprocess.run(["git", *args], cwd=str(where), capture_output=True, text=True, timeout=20)
            except (OSError, subprocess.TimeoutExpired):
                return ""
            return r.stdout if r.returncode == 0 else ""
        status = run("status", "--porcelain=v1")
        changes = [{"status": ln[:2].strip() or "?", "path": ln[3:]} for ln in status.splitlines() if ln.strip()]
        return {"branch": git_branch(where), "changes": changes[:500], "stat": run("diff", "--stat")[-8000:]}

    @app.post("/v1/code/tts", dependencies=guard)
    def speak(body: TTSIn):
        if tts is None:
            raise HTTPException(404, detail={"code": "no_tts", "message": "Neural voice is not set up on the server"})
        try:
            audio = tts.speak(body.text, body.voice)
        except TTSError as e:
            raise HTTPException(502, detail={"code": "tts_failed", "message": str(e)}) from None
        return Response(audio, media_type="audio/mpeg", headers={"Cache-Control": "no-store"})

    @app.post("/v1/code/sessions/{sid}/rewind", dependencies=guard)
    def rewind(sid: str, body: RewindIn):
        lv = hub.get(sid)
        if lv.running:
            raise HTTPException(409, detail={"code": "busy", "message": "Stop the run first"})
        try:
            out = lv.agent.rewind(body.turns, code=body.code, conversation=body.conversation)
        except ValueError as e:
            raise HTTPException(400, detail={"code": "nothing", "message": str(e)}) from None
        return {"rewound": out, "state": _state(lv)}

    def _state(lv: Live) -> dict:
        a = lv.agent
        return {"id": a.session_id, "mode": a.mode, "project": lv.project_id, "checkpoints": a.checkpoints(),
                "shells": [{"id": s.id, "command": s.command[:200], "status": s.status()} for s in a.ctx.shells.values()], "running": lv.running, "todos": a.todos,
                "usage": a.usage.to_dict(), "context_tokens": a.context_tokens(), "transcript": a.transcript(),
                "provider": a.provider.name, "model": a.provider.model,
                "pending": [rid for rid in lv.pending]}

    return app


def serve(workspace: Path, *, host: str = "127.0.0.1", port: int = 8765, provider: str | None = None,
          model: str | None = None, mode: str | None = None, verify: str | None = None) -> int:
    import uvicorn

    token = os.environ.get("ATLAS_CODE_TOKEN") or secrets.token_urlsafe(24)
    origins = [o.strip() for o in (os.environ.get("ATLAS_CODE_ORIGINS") or
               "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173").split(",")
               if o.strip()]
    try:
        pick_provider(provider=provider, model=model)
    except ProviderError as e:
        print(f"Warning: {e}. Sessions will fail until a model is set up.")
    def fast():
        try:
            return pick_fast_provider(pick_provider(provider=provider, model=model))
        except ProviderError:
            return None
    hub = Hub(workspace, lambda: pick_provider(provider=provider, model=model), mode=mode, verify=verify,
              fast_provider_factory=fast)
    app = create_app(hub, token, origins=origins, tts=NeuralTTS.from_env())
    print(f"Atlas Code server. Default project: {workspace}")
    if hub.registry.roots:
        print("  The page may add projects inside: " + ", ".join(str(r) for r in hub.registry.roots))
    else:
        print("  To add projects from the page, set ATLAS_CODE_ROOTS (or use: python -m atlas_ai.harness projects add <folder>)")
    print(f"  URL:   http://{host}:{port}")
    if not os.environ.get("ATLAS_CODE_TOKEN"):
        print(f"  Token: {token}   (paste it into the Code page once; it stays in this browser tab only)")
    if host not in ("127.0.0.1", "localhost", "::1"):
        print("  WARNING: listening beyond this computer. Anyone who has the token can run commands here.")
    time.sleep(0.05)
    uvicorn.run(app, host=host, port=port, log_level="warning")
    return 0
