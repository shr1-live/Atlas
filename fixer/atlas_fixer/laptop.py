"""Laptop answers: two small helpers for the web app, with no tools and no file access.

- `generate`: one chat turn with the local Ollama model, streamed as events (token, stats, done, error).
  The text goes in, text comes out. The prompt is never logged or stored.
- `start_ollama`: start `ollama serve` detached when it is not running. A fixed argument list, no shell,
  no user-supplied arguments, a minimal environment. It never stops Ollama.
"""
from __future__ import annotations

import json
import os
import queue
import shutil
import subprocess
import threading
import time
import urllib.error
import urllib.request
from typing import Callable
from urllib.parse import urlsplit

from .engines import _OPENER, OllamaEngine
from .security import cap, redact

MAX_SYSTEM = 8000
MAX_PROMPT = 60000
MAX_TOKENS = 4096
MAX_GENERATIONS = 2             # at the same time, beyond the job queue limits
GENERATE_TIMEOUT_S = 600.0      # whole generation; also the socket timeout
STATS_EVERY_S = 0.5
KEEPALIVE_S = 5.0
START_WAIT_S = 20.0
START_EVERY_S = 20.0
NO_MODELS_HINT = "No models installed: run: ollama pull qwen2.5:7b-instruct"


class BadRequest(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


def parse_generate(body: dict) -> tuple[str, str, int | None]:
    system, prompt, mt = body.get("system"), body.get("prompt"), body.get("max_tokens")
    if not isinstance(system, str) or not isinstance(prompt, str):
        raise BadRequest("system and prompt must be strings")
    if len(system) > MAX_SYSTEM:
        raise BadRequest(f"system is longer than {MAX_SYSTEM} characters")
    if not prompt.strip() or len(prompt) > MAX_PROMPT:
        raise BadRequest(f"prompt must be 1 to {MAX_PROMPT} characters")
    if mt is not None and (isinstance(mt, bool) or not isinstance(mt, int) or not 1 <= mt <= MAX_TOKENS):
        raise BadRequest(f"max_tokens must be null or a whole number from 1 to {MAX_TOKENS}")
    return system, prompt, mt


class Slots:
    """How many generations run now. try_enter() is False when the limit is reached."""

    def __init__(self, limit: int = MAX_GENERATIONS):
        self._n, self._limit, self._lock = 0, limit, threading.Lock()

    def try_enter(self) -> bool:
        with self._lock:
            if self._n >= self._limit:
                return False
            self._n += 1
            return True

    def leave(self) -> None:
        with self._lock:
            self._n = max(0, self._n - 1)


def generate(engine: OllamaEngine, system: str, prompt: str, max_tokens: int | None,
             emit: Callable[[str, dict], bool], keepalive: Callable[[], bool]) -> None:
    """Runs one generation. `emit(kind, data)` and `keepalive()` return False when the client is gone:
    then the Ollama connection is closed (which stops the model) and this returns. Never raises."""
    t0 = time.monotonic()
    info = engine.probe()
    model = info.get("model")
    if not info["available"] or not model:
        emit("error", {"code": "ollama_unavailable", "message": "Ollama is not running or has no model."})
        return
    options: dict = {"num_ctx": engine.num_ctx, "temperature": 0}
    if max_tokens:
        options["num_predict"] = max_tokens
    body = {"model": model, "stream": True, "options": options,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]}
    req = urllib.request.Request(engine.url + "/api/chat", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    q: queue.Queue = queue.Queue()
    holder: dict = {"stop": False}

    def reader() -> None:
        try:
            resp = _OPENER.open(req, timeout=GENERATE_TIMEOUT_S)
            holder["resp"] = resp
            if holder["stop"]:
                resp.close()
                return
            for raw in resp:
                q.put(("line", raw))
            q.put(("end", None))
        except BaseException as e:   # handed to the caller thread
            q.put(("exc", e))

    threading.Thread(target=reader, daemon=True).start()
    text, pieces, t_first, last_stats, last_beat = [], 0, None, 0.0, time.monotonic()
    final: dict = {}
    deadline = t0 + GENERATE_TIMEOUT_S
    try:
        while True:
            if time.monotonic() > deadline:
                emit("error", {"code": "timeout", "message": "The local model took too long."})
                return
            try:
                kind, val = q.get(timeout=1.0)
            except queue.Empty:
                if time.monotonic() - last_beat >= KEEPALIVE_S:
                    last_beat = time.monotonic()
                    if not keepalive():
                        return
                continue
            if kind == "exc":
                if isinstance(val, urllib.error.HTTPError):
                    emit("error", {"code": "ollama_error", "message": f"Ollama answered HTTP {val.code}."})
                else:
                    emit("error", {"code": "ollama_unavailable",
                                   "message": f"Ollama request failed: {type(val).__name__}"})
                return
            if kind == "end":
                break
            if not val.strip():
                continue
            try:
                chunk = json.loads(val)
            except ValueError:
                emit("error", {"code": "ollama_error", "message": "Ollama sent an unreadable reply."})
                return
            if isinstance(chunk, dict) and chunk.get("error"):
                emit("error", {"code": "ollama_error", "message": cap(redact(str(chunk["error"])), 200)})
                return
            piece = (chunk.get("message") or {}).get("content") or ""
            if piece:
                now = time.monotonic()
                text.append(piece)
                pieces += 1
                t_first = now if t_first is None else t_first
                last_beat = now
                if not emit("token", {"text": piece}):
                    return
                if now - last_stats >= STATS_EVERY_S:
                    last_stats = now
                    tps = round(pieces / (now - t_first), 1) if now - t_first > 0.05 else None
                    if not emit("stats", {"tokens": pieces, "tokens_per_s": tps, "model": model}):
                        return
            if chunk.get("done"):
                final = chunk
        n = int(final.get("eval_count") or pieces)
        d = final.get("eval_duration") or 0
        elapsed = time.monotonic() - t0
        tps = round(n / (d / 1e9), 1) if d else (round(n / elapsed, 1) if elapsed > 0 and n else 0.0)
        if not emit("stats", {"tokens": n, "tokens_per_s": tps, "model": model}):
            return
        emit("done", {"text": "".join(text), "tokens_out": n, "tokens_per_s": tps, "model": model,
                      "seconds": round(elapsed, 2)})
    finally:
        holder["stop"] = True
        r = holder.get("resp")
        if r is not None:
            try:
                r.close()          # closing the stream makes Ollama stop writing
            except Exception:
                pass


# ---------------------------------------------------------------- start Ollama
def find_ollama() -> str | None:
    # On Windows shutil.which also looks in the current folder first, so a planted ollama.exe there would run.
    # Search PATH only, and skip empty or relative entries (they mean "the current folder").
    cwd = os.path.normcase(os.path.abspath(os.getcwd()))
    for d in os.environ.get("PATH", "").split(os.pathsep):
        if not d or not os.path.isabs(d) or os.path.normcase(os.path.abspath(d)) == cwd:
            continue
        exe = shutil.which("ollama", path=d)
        if exe:
            return exe
    local = os.environ.get("LOCALAPPDATA")
    if os.name == "nt" and local:
        p = os.path.join(local, "Programs", "Ollama", "ollama.exe")
        if os.path.isfile(p):
            return p
    return None


def _start_env(engine: OllamaEngine) -> dict[str, str]:
    keep = ("PATH", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "SYSTEMROOT", "SystemRoot",
            "SystemDrive", "ProgramData", "ALLUSERSPROFILE", "ProgramFiles", "ProgramW6432", "COMSPEC", "PATHEXT", "WINDIR")
    env = {k: os.environ[k] for k in keep if k in os.environ}
    for k in ("OLLAMA_MODELS", "OLLAMA_KEEP_ALIVE", "OLLAMA_MAX_LOADED_MODELS", "OLLAMA_CONTEXT_LENGTH", "OLLAMA_NUM_PARALLEL"):
        if k in os.environ:         # settings, not secrets: lets a custom models folder (for example D:\Ollama\models) be found
            env[k] = os.environ[k]
    sp = urlsplit(engine.url)       # already checked as loopback; only a non-default port is passed on
    if sp.port and sp.port != 11434:
        env["OLLAMA_HOST"] = f"{sp.hostname}:{sp.port}"
    return env


class OllamaStarter:
    """One start attempt per START_EVERY_S. Never stops or restarts a running Ollama."""

    def __init__(self) -> None:
        self._last = -1e9
        self._lock = threading.Lock()

    def _result(self, models: list[str] | None, started: bool, hint: str | None = None) -> dict:
        models = models or []
        if hint is None and not models:
            hint = NO_MODELS_HINT
        return {"available": bool(models), "models": models, "started": started, "hint": hint}

    def start(self, engine: OllamaEngine) -> dict | None:
        """The answer for POST /v1/ollama/start, or None when called again too soon (the route sends 429)."""
        models = engine.tags()
        if models is not None:
            return self._result(models, False)
        exe = find_ollama()
        if not exe:
            return self._result(None, False, "Ollama is not installed")
        with self._lock:
            now = time.monotonic()
            if now - self._last < START_EVERY_S:
                return None
            self._last = now
        kw: dict = {}
        if os.name == "nt":
            kw["creationflags"] = (getattr(subprocess, "DETACHED_PROCESS", 0x8)
                                   | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x200)
                                   | getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000))
        else:
            kw["start_new_session"] = True
        try:
            subprocess.Popen([exe, "serve"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, env=_start_env(engine), close_fds=True,
                             shell=False, **kw)
        except OSError:
            return self._result(None, False, "Ollama could not be started. Start it by hand: ollama serve")
        end = time.monotonic() + START_WAIT_S
        while time.monotonic() < end:
            models = engine.tags()
            if models is not None:
                return self._result(models, True)
            time.sleep(0.25)
        return self._result(None, True, "Ollama did not answer in time. Start it by hand: ollama serve")
