from __future__ import annotations

import hmac
import json
import os
import secrets
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from . import __version__
from . import gitops
from .config import Config
from .engines import claude_available
from . import lookup, sandbox, undo, watch
from .backup import Backups
from .connections import ConnectionFailed, Connections
from .journal import Journal
from .chat import KEY_FILE, ChatError, ChatLink, read_config
from .quality import QualityLink
from . import build, frameworks
from . import columns
from . import computer
from .jobs import JobManager
from .apps import AppError, open_app, read_apps
from .laptop import BadRequest, OllamaStarter, Slots, find_ollama, generate, parse_generate
from . import agenda
from .agenda import Calendar, CalendarError
from .desk import Desk
from .phone import Phone
from . import voice
from .voice import Voice, VoiceError
from .sites import SiteError, Sites
from .autopilot import Autopilot, AutopilotError
from .doctor import Doctor
from .setup_page import CSP, MAX_FORM, SetupPage
from . import keep
from .budget import BudgetError
from .editor import open_editor
from .memory import MemoryError_
from .understand import understand
from .security import ValidationError, add_live_secret, redact, validate_repo

MAX_BODY = 64 * 1024
MAX_GENERATE_BODY = 512 * 1024      # 60000 + 8000 characters, up to 4 bytes each, plus JSON escapes
_JOB_RE = __import__("re").compile(r"^/v1/jobs/([0-9a-f]{12})(/events|/approve|/cancel|/vscode|/back)?$")


def load_or_create_token(home: Path, name: str = "token") -> tuple[str, Path]:
    home.mkdir(parents=True, exist_ok=True)
    f = home / name
    if f.exists() and f.read_text("utf-8").strip():
        return f.read_text("utf-8").strip(), f
    tok = secrets.token_urlsafe(32)
    fd = os.open(f, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        fh.write(tok)
    try:
        os.chmod(f, 0o600)
        if os.name == "nt":  # best effort: drop inherited ACLs, keep the current user only
            import subprocess
            subprocess.run(["icacls", str(f), "/inheritance:r", "/grant:r", f"{os.environ.get('USERNAME', '')}:F"],
                           capture_output=True, timeout=10, shell=False)
    except OSError:
        pass
    return tok, f


def is_offline(host: str, port: int, timeout: float = 1.5) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return False
    except OSError:
        return True


MAX_CONNECTIONS = 32
SOCKET_TIMEOUT = 30


class FixerServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, cfg: Config, token: str):
        if cfg.host != "127.0.0.1":
            raise ValueError("Atlas Fixer binds to 127.0.0.1 only")
        super().__init__((cfg.host, cfg.port), Handler)
        self.cfg, self.token = cfg, token
        self.computer = computer.Computer(cfg.home)
        self.sites = Sites(cfg.home)
        self.agenda = Calendar(cfg.home)
        self.voice = Voice(cfg.home)
        self.journal = Journal(cfg.home)
        self.links = Connections(cfg.home)
        self.backups = Backups(cfg.home, cfg.backups, self.links, lambda what, detail, ok: self.journal.add(what, detail, by="Atlas", ok=ok))
        self.prs: tuple[float, dict] | None = None
        self.prs_lock = threading.Lock()
        self._slots = threading.BoundedSemaphore(MAX_CONNECTIONS)
        try:
            self.manager = JobManager(cfg, token)
            self.manager.links, self.manager.journal = self.links, self.journal
            self.desk = Desk(self.computer, self.manager, cfg.workdir)
            self.slots, self.starter = Slots(), OllamaStarter()
            self.chat: ChatLink | None = None
            self.chat_trouble = ""
            self.closing = False
            self.autopilot = Autopilot(cfg, self.manager, self.sites)
            self.doctor = Doctor(self)
            self.setup = SetupPage(self)
        except Exception:
            self.server_close()
            raise

    def start_chat(self) -> None:
        """Teams, Slack and the phone, from chat.json. Called again when the setup page changed it."""
        if self.chat is not None:
            self.chat.stop.set()
            self.chat = None
        self.chat_trouble = ""
        try:
            c = read_config(self.cfg.home)
        except ChatError as e:
            self.chat_trouble = str(e)
            return
        if c:
            key, _ = load_or_create_token(self.cfg.home, KEY_FILE)
            add_live_secret(key)
            self.chat = ChatLink(c, key, self.manager, phone=Phone(c["phone"], self.manager, self.computer, self.sites, self.agenda, self.cfg.projects))
            self.chat.start()
            self.quality = QualityLink(self.chat, self.cfg)        # ends with the link it belongs to
            self.quality.start()

    def start_parts(self) -> None:
        self.start_chat()
        for x in (self.sites, self.autopilot, self.backups, self.doctor):
            x.start()

    def process_request(self, request, client_address):
        if not self._slots.acquire(blocking=False):   # too many open connections: refuse instead of piling up threads
            try:
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            except OSError:
                pass
            self.shutdown_request(request)
            return
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()


class Handler(BaseHTTPRequestHandler):
    server: FixerServer
    protocol_version = "HTTP/1.1"
    timeout = SOCKET_TIMEOUT   # a client that stops talking does not hold a thread forever

    def log_message(self, fmt, *args):  # no request logging: paths can hold ids, headers hold the token
        pass

    # ---- helpers
    def _origin_ok(self) -> bool:
        o = self.headers.get("Origin")
        return o is None or o.rstrip("/") in self.server.cfg.allowed_origins

    def _host_ok(self) -> bool:
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        return host in ("127.0.0.1", "localhost")

    def _cors(self) -> dict[str, str]:
        o = self.headers.get("Origin")
        if o and o.rstrip("/") in self.server.cfg.allowed_origins:
            h = {"Access-Control-Allow-Origin": o, "Vary": "Origin",
                 "Access-Control-Allow-Headers": "Content-Type, X-Atlas-Local-Token",
                 "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Max-Age": "600"}
            if self.headers.get("Access-Control-Request-Private-Network", "").lower() == "true":
                h["Access-Control-Allow-Private-Network"] = "true"
            return h
        return {}

    def _send(self, code: int, obj=None, extra: dict | None = None) -> None:
        self.answered = code
        body = b"" if obj is None else json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in {**self._cors(), **(extra or {})}.items():
            self.send_header(k, v)
        self.end_headers()
        if body:
            self.wfile.write(body)

    def _sound(self, data: bytes) -> None:
        self.send_response(200)
        for k, v in {"Content-Type": "audio/mpeg", "Content-Length": str(len(data)), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", **self._cors()}.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _err(self, code: int, err: str, message: str) -> None:
        self._send(code, {"error": {"code": err, "message": message}})

    def _auth(self) -> bool:
        got = self.headers.get("X-Atlas-Local-Token", "")
        return bool(got) and hmac.compare_digest(got.encode(), self.server.token.encode())

    def _body(self, limit: int = MAX_BODY) -> dict | None:
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            n = -1
        if n < 0 or n > limit:
            self._err(413, "too_large", "body too large")
            return None
        try:
            data = json.loads(self.rfile.read(n) or b"{}")
        except ValueError:
            self._err(400, "bad_json", "invalid JSON")
            return None
        if not isinstance(data, dict):
            self._err(400, "bad_json", "JSON object expected")
            return None
        self.said = data
        return data

    # ---- routes
    def do_OPTIONS(self):
        if not self._host_ok() or not self._origin_ok() or not self.headers.get("Origin"):
            return self._err(403, "origin_not_allowed", "origin not allowed")
        self._send(204)

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self.said: dict | None = None
        self.answered = 0
        try:
            self._post()
        finally:
            path = urlparse(self.path).path
            m = _JOB_RE.match(path)
            if self.answered and self.answered not in (401, 403) and path != "/setup":
                self.server.journal.request((m.group(2) or "/")[1:] if m else path, self.said, self.answered)

    def _post(self):
        self._route("POST")

    def _route(self, method: str):
        if not self._host_ok():
            return self._err(403, "bad_host", "bad Host header")
        path = urlparse(self.path).path
        if method == "GET" and path == "/health":
            if urlparse(self.path).query == "quick=1":
                return self._send(200, {"ok": True, "version": __version__})      # "is it there?": no look at Claude or Ollama, those can take seconds
            return self._health()
        if method == "GET" and path == "/pair":
            return self._pair()
        if path == "/setup":
            return self._setup(method)
        if not self._origin_ok():
            return self._err(403, "origin_not_allowed", "origin not allowed")
        if not self._auth():
            return self._err(401, "unauthorized", "missing or wrong X-Atlas-Local-Token")
        mgr = self.server.manager
        try:
            if method == "GET" and path == "/v1/jobs":
                return self._send(200, {"jobs": [{"id": j.id, "status": j.status, "title": " ".join((j.spec.get("title") or j.spec.get("task") or "").split())[:120]} for j in list(mgr.jobs.values()) if not j.finished()]})
            if method == "POST" and path == "/v1/estimate":
                body = self._body()
                if body is None:
                    return
                task = body.get("task")
                if not isinstance(task, str) or len(task) > 4000:
                    return self._err(400, "bad_task", "task must be a text of at most 4000 characters")
                return self._send(200, mgr.budget.estimate(task, body.get("build") is True))
            if method == "GET" and path == "/v1/log":
                return self._send(200, {"rows": self.server.journal.last()})
            if path == "/v1/work":
                if method == "POST":
                    body = self._body()
                    if body is None:
                        return
                    try:
                        sandbox.save(self.server.cfg.home, body.get("web"), body.get("sandbox"))
                    except ValueError as e:
                        return self._err(400, "bad_request", str(e))
                return self._send(200, {**sandbox.settings(self.server.cfg.home), "docker": sandbox.docker_runs()})
            if path == "/v1/undo" and method == "POST":
                body = self._body()
                if body is None:
                    return
                try:
                    return self._send(200, undo.take_back(body.get("pr"), self.server.cfg.workdir))
                except gitops.GitError as e:
                    return self._err(502, e.code, e.message)
            if path == "/v1/understand" and method == "POST":
                body = self._body()
                if body is None:
                    return
                try:
                    return self._send(200, understand(mgr, body.get("said"), self.server.cfg.projects, self.server.autopilot.settings()["projects"], body.get("repo"), body.get("local") is True))
                except lookup.LookupFailed as e:
                    return self._err(e.status, e.code, e.message)
            if path in ("/v1/lookup", "/v1/connections", "/v1/connections/read", "/v1/database", "/v1/backups", "/v1/backups/now"):
                links = self.server.links
                try:
                    if method == "GET":
                        if path == "/v1/connections":
                            return self._send(200, {"accounts": links.view()})
                        return self._send(200, self.server.backups.view()) if path == "/v1/backups" else self._err(405, "method_not_allowed", "method not allowed")
                    body = self._body()
                    if body is None:
                        return
                    if path == "/v1/lookup":
                        if not sandbox.settings(self.server.cfg.home)["web"]:
                            return self._err(409, "web_off", "Looking things up on the internet is switched off. You can change that in Atlas under Health.")
                        return self._send(200, lookup.ask(mgr, body.get("question")))
                    if path == "/v1/database":
                        return self._send(200, links.ask_database(mgr, body.get("question")))
                    if path == "/v1/connections/read":
                        return self._send(200, links.read(body.get("id")))
                    if path == "/v1/backups/now":
                        return self._send(200, self.server.backups.make())
                    if path == "/v1/backups":
                        self.server.backups.set(body.get("on"))
                        return self._send(200, self.server.backups.view())
                    return self._err(405, "method_not_allowed", "method not allowed")
                except (lookup.LookupFailed, ConnectionFailed) as e:
                    return self._err(e.status, e.code, e.message)
            if method == "POST" and path == "/v1/jobs":
                body = self._body()
                if body is None:
                    return
                job = mgr.submit(body)
                return self._send(202, {"id": job.id})
            if method == "POST" and path == "/v1/generate":
                return self._generate()
            if method == "POST" and path == "/v1/ollama/start":
                res = self.server.starter.start(mgr.ollama)
                if res is None:
                    return self._send(429, {"error": {"code": "rate_limited",
                                                      "message": "Ollama was started a moment ago. Wait 20 seconds."}},
                                      {"Retry-After": "20"})
                return self._send(200, res)
            if path in ("/v1/builds", "/v1/projects/open", "/v1/projects/undo") and method == "POST":
                body = self._body()
                if body is None:
                    return
                if path == "/v1/builds":
                    said = ""
                    if body.get("file") is not None:       # a file that "find-file" found: only its name and its column names are used
                        try:
                            said = columns.note(self.server.computer.file(body["file"]))
                        except computer.ComputerError as e:
                            return self._err(e.status, e.code, e.message)
                    job = mgr.submit_build(body, said)
                    return self._send(202, {"id": job.id, "document": bool(job.spec.get("document"))})      # the page sees that this version reads documents
                if path == "/v1/projects/undo":
                    if any(j.spec.get("kind") == "build" and not j.finished() for j in list(mgr.jobs.values())):
                        return self._err(409, "build_running", "an app is being built. Wait until it is ready")
                    return self._send(200, {"title": build.go_back(self.server.cfg.projects, body.get("name"))})
                return self._send(200, {"opened": build.open_project(self.server.cfg.projects, body.get("name"), folder=body.get("folder") is True)})
            if method == "GET" and path == "/v1/projects":
                running = next((j.id for j in list(mgr.jobs.values()) if j.spec.get("kind") == "build" and not j.finished()), None)
                return self._send(200, {"folder": str(self.server.cfg.projects), "running": running,
                                        "projects": [{k: p[k] for k in ("name", "title", "at", "checks", "problems", "summary", "stack")} for p in build.projects(self.server.cfg.projects)[:100]]})
            if method == "GET" and path == "/v1/builds/place":
                return self._send(200, frameworks.place(self.server.cfg))
            if method == "GET" and path.startswith("/v1/projects/") and path.endswith("/picture"):
                return self._send(200, {"png": build.picture(self.server.cfg.projects, path[len("/v1/projects/"):-len("/picture")])})
            if path == "/v1/computer":
                pc = self.server.computer
                if method == "GET":
                    on = computer.is_on(self.server.cfg.home)
                    return self._send(200, {"on": on, "works": pc.sys.works, "programs": sorted(pc.programs()) if on else []})
                body = self._body()
                if body is None:
                    return
                try:
                    return self._send(200, pc.do(body.get("action"), body.get("name", ""), body.get("yes") is True))
                except computer.ComputerError as e:
                    return self._err(e.status, e.code, e.message)
            if path == "/v1/doctor" and method == "GET":
                return self._send(200, self.server.doctor.report())
            if path == "/v1/doctor/heal" and method == "POST":
                self.server.doctor.heal()
                return self._send(200, self.server.doctor.report())
            if path in ("/v1/autopilot", "/v1/autopilot/look"):
                pilot = self.server.autopilot
                try:
                    if method == "POST":
                        body = self._body()
                        if body is None:
                            return
                        if path.endswith("/look"):
                            pilot.look_now()
                        else:
                            pilot.save(body)
                    return self._send(200, pilot.view())
                except AutopilotError as e:
                    return self._err(e.status, e.code, e.message)
            if path in ("/v1/memory", "/v1/memory/change", "/v1/memory/remove", "/v1/budget"):
                try:
                    if method == "POST":
                        body = self._body()
                        if body is None:
                            return
                        if path == "/v1/budget":
                            mgr.budget.set(body.get("limit"), body.get("route", True))
                        elif path == "/v1/memory":
                            mgr.memory.add(body.get("text"), body.get("scope", "all"))
                        elif path.endswith("/change"):
                            mgr.memory.change(body.get("id"), body.get("text"))
                        else:
                            mgr.memory.remove(body.get("id"))
                    return self._send(200, mgr.budget.view() if path == "/v1/budget" else {"lines": mgr.memory.all()[::-1]})
                except (MemoryError_, BudgetError) as e:
                    return self._err(e.status, e.code, e.message)
            if path == "/v1/voice":
                try:
                    if method == "GET":
                        return self._send(200, self.server.voice.info())
                    body = self._body()
                    if body is None:
                        return
                    return self._sound(self.server.voice.say(body.get("text"), body.get("voice"), body.get("speed", 1.0)))
                except VoiceError as e:
                    return self._err(e.status, e.code, e.message)
            if method == "GET" and path in ("/v1/day", "/v1/day/tomorrow"):
                try:
                    return self._send(200, self.server.agenda.day(1 if path.endswith("tomorrow") else 0))
                except CalendarError as e:
                    return self._err(e.status, e.code, e.message)
            if method == "POST" and path in ("/v1/screen", "/v1/type", "/v1/draft"):
                body = self._body()
                if body is None:
                    return
                desk = self.server.desk
                try:
                    if path == "/v1/screen":
                        return self._send(200, {"say": desk.look(body.get("question"), body.get("yes"))})
                    if path == "/v1/draft":
                        return self._send(200, desk.draft(body.get("what")))
                    return self._send(200, {"say": desk.type(body.get("text"), body.get("where"), body.get("yes"))})
                except computer.ComputerError as e:
                    return self._err(e.status, e.code, e.message)
            if method == "POST" and path == "/v1/files/columns":
                body = self._body()
                if body is None:
                    return
                try:
                    return self._send(200, {"columns": columns.columns(self.server.computer.file(body.get("file")))})
                except computer.ComputerError as e:
                    return self._err(e.status, e.code, e.message)
            if path in ("/v1/sites", "/v1/sites/remove", "/v1/sites/check"):
                try:
                    if method == "GET":
                        return self._send(200, {"sites": self.server.sites.view()}) if path == "/v1/sites" else self._err(405, "method_not_allowed", "method not allowed")
                    body = self._body()
                    if body is None:
                        return
                    if path == "/v1/sites/check":
                        return self._send(200, {"sites": self.server.sites.check_now(body.get("name"))})
                    if path == "/v1/sites":
                        self.server.sites.add(body.get("name"), body.get("url"))
                    else:
                        self.server.sites.remove(body.get("name"))
                    return self._send(200, {"sites": self.server.sites.view()})
                except SiteError as e:
                    return self._err(e.status, e.code, e.message)
            if method == "GET" and path == "/v1/apps":
                try:
                    return self._send(200, {"apps": sorted(read_apps(self.server.cfg.home))})
                except AppError as e:
                    return self._err(e.status, e.code, e.message)
            if method == "POST" and path == "/v1/apps/open":
                body = self._body()
                if body is None:
                    return
                try:
                    return self._send(200, {"opened": open_app(self.server.cfg.home, body.get("name"))})
                except AppError as e:
                    return self._err(e.status, e.code, e.message)
            if method == "GET" and path == "/v1/github/prs":
                return self._send(200, self._open_prs())
            if method == "GET" and path == "/v1/github/status":
                return self._github_status()
            if method == "POST" and path == "/v1/github/switch":
                body = self._body()
                if body is None:
                    return
                login = body.get("login")
                if not isinstance(login, str):
                    return self._err(400, "bad_request", "login must be a string")
                self.server.cfg.workdir.mkdir(parents=True, exist_ok=True)
                try:
                    gitops.gh_switch(login, self.server.cfg.workdir, self.server.cfg.home)
                except gitops.GitError as e:
                    return self._err(400, e.code, e.message)
                return self._send(200, {"active": gitops.gh_active_login(self.server.cfg.workdir, self.server.cfg.home)})
            m = _JOB_RE.match(path)
            if not m:
                return self._err(404, "not_found", "not found")
            job = mgr.get(m.group(1))
            if job is None:
                return self._err(404, "not_found", "job not found")
            sub = m.group(2)
            if method == "GET" and sub is None:
                return self._send(200, job.view())
            if method == "GET" and sub == "/events":
                return self._events(job)
            if method == "POST" and sub == "/approve":
                body = self._body()
                if body is None:
                    return
                if not all(isinstance(body.get(k, False), bool) for k in ("open_pr", "update_task", "confirm_risky", "allow_fork")):
                    return self._err(400, "bad_request", "open_pr, update_task, confirm_risky and allow_fork must be booleans")
                mgr.approve(job, body.get("open_pr", False), body.get("update_task", False), body.get("confirm_risky", False),
                            body.get("allow_fork", False))
                return self._send(202, {"id": job.id, "status": job.status})
            if method == "POST" and sub == "/back":
                return self._send(200, {"name": mgr.back(job)})
            if method == "POST" and sub == "/vscode":
                open_editor(self.server.cfg.projects / job.spec["project"] if job.spec.get("kind") == "build" else job.repo_dir)
                return self._send(200, {"opened": True})
            if method == "POST" and sub == "/cancel":
                mgr.cancel(job)
                return self._send(202, {"id": job.id, "status": job.status})
            return self._err(405, "method_not_allowed", "method not allowed")
        except ValidationError as e:
            code = 409 if e.code in ("bad_state", "risky_files", "diff_too_large", "no_remote", "build_running", "no_version", "closed", "not_mine", "conflict", "several", "no_commit") else 429 if e.code == "queue_full" else 404 if e.code in ("no_project", "no_editor") else 402 if e.code == "budget" else 400
            return self._err(code, e.code, e.message)

    def _setup(self, method: str) -> None:
        """The page for keys and switches. No answer here ever allows another origin, so no web page can read it."""
        page, say, bad = self.server.setup, "", False
        if method == "POST":
            here = f"http://{self.headers.get('Host', '')}"
            if self.headers.get("Origin") != here or self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin":
                return self._err(403, "origin_not_allowed", "origin not allowed")
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            if not 0 < n <= MAX_FORM:
                self.close_connection = True
                return self._err(413, "too_large", "the form is too large")
            say, bad = page.take(self.rfile.read(n))
            if not bad:
                self.server.journal.add("Setup page", say)
        data = page.show(say, bad)
        self.send_response(400 if bad else 200)
        for k, v in {"Content-Type": "text/html; charset=utf-8", "Content-Length": str(len(data)), "Cache-Control": "no-store", "Content-Security-Policy": CSP,
                     "X-Frame-Options": "DENY", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cross-Origin-Opener-Policy": "same-origin"}.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def _open_prs(self) -> dict:
        """Open pull requests of the projects in chat.json: nothing else is asked for. Kept for a minute."""
        srv = self.server
        with srv.prs_lock:               # one look at a time; the others wait for its result
            if srv.prs and time.monotonic() - srv.prs[0] < 60:
                return srv.prs[1]
            try:
                projects = (read_config(srv.cfg.home) or {"projects": {}})["projects"].values()
            except ChatError:
                projects = []
            items: list[dict] = []
            known = bool(projects)
            stop_at = time.monotonic() + 20
            srv.cfg.workdir.mkdir(parents=True, exist_ok=True)
            for p in list(projects)[:10]:
                try:
                    kind, slug = validate_repo(p["repo"], srv.cfg.local_roots)
                    if kind != "github":
                        continue
                    out = gitops.gh(["pr", "list", "--repo", str(slug), "--state", "open", "--limit", "50", "--json", "number,title,url"],
                                    srv.cfg.workdir, srv.cfg.home, timeout=max(1.0, stop_at - time.monotonic()))
                    items += [{"repo": str(slug), "number": x["number"], "title": redact(str(x["title"]))[:200], "url": x["url"]} for x in json.loads(out)]
                except (gitops.GitError, ValidationError, ValueError, KeyError, TypeError):
                    known = False        # a number that leaves a project out would be wrong: say "not known"
            srv.prs = (time.monotonic(), {"open": len(items) if known else None, "items": items})
            return srv.prs[1]

    def _github_status(self):
        """Which GitHub account gh uses on this laptop, which others are signed in, and what the active one may do on a repo."""
        cfg = self.server.cfg
        cfg.workdir.mkdir(parents=True, exist_ok=True)
        repo = (parse_qs(urlparse(self.path).query).get("repo") or [""])[0]
        slug = gitops.parse_github_remote(repo) if repo else None
        out = {"active": gitops.gh_active_login(cfg.workdir, cfg.home), "accounts": gitops.gh_accounts(cfg.workdir, cfg.home),
               "repo": slug, "owner": slug.split("/")[0] if slug else None, "permission": None, "can_push": None}
        if slug:
            try:
                perm = gitops.gh(["repo", "view", slug, "--json", "viewerPermission", "-q", ".viewerPermission"],
                                 cfg.workdir, cfg.home, timeout=30).strip()
                out["permission"] = perm
                out["can_push"] = perm in ("ADMIN", "MAINTAIN", "WRITE")
            except gitops.GitError:
                pass
        self._send(200, out)

    def _pair(self):
        """One-click connect: send the browser back to an ALLOWED web origin with the token in the #fragment.
        The fragment is never sent over the network or logged; the redirect can only go to an allow-listed origin."""
        ret = (parse_qs(urlparse(self.path).query).get("return") or [""])[0]
        u = urlparse(ret)
        origin = f"{u.scheme}://{u.netloc}"
        if not u.scheme or not u.netloc or origin not in self.server.cfg.allowed_origins:
            return self._err(403, "origin_not_allowed", "origin not allowed")
        self.send_response(302)
        self.send_header("Location", f"{origin}/#atlas-pair={self.server.token}")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _health(self):
        s = self.server
        ollama = s.manager.ollama.probe()
        ollama["installed"] = find_ollama() is not None
        engines = [ollama, {"id": "claude", "available": claude_available()}]
        body = {"ok": True, "version": __version__, "offline": is_offline(*s.cfg.offline_probe), "engines": engines}
        if self._auth():
            body["token_ok"] = True
        self._send(200, body)

    def _generate(self):
        """Laptop answers: one local-model generation as SSE. No tools, no files; closing the connection cancels."""
        body = self._body(MAX_GENERATE_BODY)
        if body is None:
            return
        try:
            system, prompt, max_tokens = parse_generate(body)
        except BadRequest as e:
            return self._err(400, "bad_request", e.message)
        slots = self.server.slots
        if not slots.try_enter():
            return self._err(429, "busy", "The local model is busy. Try again in a moment.")
        try:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            for k, v in self._cors().items():
                self.send_header(k, v)
            self.end_headers()
            self.close_connection = True

            def write(raw: bytes) -> bool:
                try:
                    self.wfile.write(raw)
                    self.wfile.flush()
                    return True
                except (BrokenPipeError, ConnectionResetError, OSError):
                    return False

            def emit(kind: str, data: dict) -> bool:
                return write(f"event: {kind}\ndata: {json.dumps(data)}\n\n".encode())

            generate(self.server.manager.ollama, system, prompt, max_tokens, emit,
                     lambda: write(b": keepalive\n\n"))
        finally:
            slots.leave()

    def _events(self, job):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        for k, v in self._cors().items():
            self.send_header(k, v)
        self.end_headers()
        self.close_connection = True
        i = 0
        try:
            while True:
                with job.cond:
                    while i >= len(job.events) and not (job.finished()):
                        if not job.cond.wait(timeout=15):
                            break
                    batch = job.events[i:]
                    done = job.finished() and i + len(batch) >= len(job.events)
                if not batch:
                    if done:
                        return
                    self.wfile.write(b": keepalive\n\n")
                    self.wfile.flush()
                    continue
                for idx, kind, data in batch:
                    self.wfile.write(f"id: {idx}\nevent: {kind}\ndata: {json.dumps(data)}\n\n".encode())
                i += len(batch)
                self.wfile.flush()
                if done and i >= len(job.events):
                    return
        except (BrokenPipeError, ConnectionResetError, OSError):
            return


def main() -> int:
    cfg = Config.from_env()
    if sys.argv[1:] == ["keep"]:
        return keep.keep(cfg.home, cfg.port)
    if sys.argv[1:] == ["watch"]:
        return watch.command(cfg.home, cfg.port)
    if sys.argv[1:2] == ["voice"]:
        return voice.command(cfg.home, sys.argv[2:])
    if sys.argv[1:2] == ["calendar"]:
        return agenda.command(cfg.home, sys.argv[2:])
    if sys.argv[1:2] == ["computer"]:
        return computer.command(cfg.home, sys.argv[2:])
    for a in sys.argv[1:]:
        if a.startswith("--host="):
            cfg.host = a.split("=", 1)[1]
        if a.startswith("--port="):
            cfg.port = int(a.split("=", 1)[1])
    try:
        token, tfile = load_or_create_token(cfg.home)
        srv = FixerServer(cfg, token)
    except ValueError as e:
        print(f"refusing to start: {e}", file=sys.stderr)
        return 2
    print(f"Atlas Fixer {__version__} listening on http://{cfg.host}:{cfg.port}")
    print(f"Token file (send its content in X-Atlas-Local-Token): {tfile}")
    print(f"Allowed origins: {', '.join(cfg.allowed_origins)}")
    print("Voice control of this computer: " + ("on" if computer.is_on(cfg.home) else "off (switch it on with: python -m atlas_fixer computer on)"))
    srv.start_parts()
    if srv.chat:
        print(f"Chat fixes: on for {', '.join(sorted(srv.chat.cfg['projects']))}. The value for ATLAS_FIXER_KEY in Render is on the setup page")
    elif srv.chat_trouble:
        print(f"Chat fixes are off: {srv.chat_trouble}", file=sys.stderr)
    print(f"Keys, calendar and switches: http://{cfg.host}:{cfg.port}/setup")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0
