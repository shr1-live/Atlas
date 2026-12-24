"""Atlas Fixer looks after itself. A list of what works and what does not, in plain words; what it can repair it repairs by itself.

By itself, every few minutes: a part that stopped is started again; a settings file that cannot be read any more is put back from the last
good copy (the broken one is kept as NAME.broken); old working folders are deleted. It never changes a program, a setting of Windows, or
a project.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
from pathlib import Path

from . import computer, connections, gitops, sandbox
from .engines import claude_available
from .jobs import _JOB_DIR, JOB_MARKER, rm_tree
from .laptop import find_ollama
from .security import redact

FILES = ("sites.json", "chat.json", "autopilot.json", "autopilot-state.json", "apps.json", "voice.json", "calendar.json", "memory.json", "spend.json", "connections.json", "backups.json", "work.json")
EVERY_S = 5 * 60
LOW_BYTES = 2 * 1024 ** 3
OLD_S = 3 * 60 * 60


class Doctor:
    def __init__(self, server) -> None:
        self.srv, self.home = server, server.cfg.home
        self.healed: list[dict] = []              # what was repaired since the start, newest last
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self.thread: threading.Thread | None = None

    def _note(self, text: str) -> None:
        self.healed = [*self.healed, {"at": time.time(), "text": text}][-20:]

    # ---- repairs that need nobody
    def heal(self) -> None:
        with self._lock:
            for work in (self._files, self._parts, self._folders):
                try:
                    work()
                except Exception as e:  # noqa: BLE001  one repair that fails must not stop the others
                    self._note(f"A repair did not work ({type(e).__name__}).")

    def _files(self) -> None:
        good = self.home / "good"
        for name in FILES:
            f, copy = self.home / name, good / name
            if not f.is_file():
                continue
            raw = f.read_bytes()
            try:
                fine = isinstance(json.loads(raw.decode("utf-8-sig")), (dict, list))
            except (ValueError, UnicodeDecodeError):
                fine = False
            if fine:
                if not copy.is_file() or copy.read_bytes() != raw:
                    good.mkdir(parents=True, exist_ok=True)
                    self._private(copy, raw)
            elif copy.is_file() and time.time() - f.stat().st_mtime > 60:     # not while somebody is writing in it
                os.replace(f, self.home / f"{name}.broken")
                self._private(f, copy.read_bytes())
                self._note(f"{name} could not be read. I put the last good copy back; yours is kept as {name}.broken.")

    @staticmethod
    def _private(f: Path, raw: bytes) -> None:
        with os.fdopen(os.open(f, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as out:      # some of them hold a key
            out.write(raw)

    def parts(self) -> list[tuple[str, object]]:
        s = self.srv
        return [(n, x) for n, x in (("watching your sites", s.sites), ("orders from a chat or phone", s.chat), ("self-repair of projects", s.autopilot), ("backups", s.backups)) if x is not None and x.thread is not None]

    def _parts(self) -> None:
        for name, x in self.parts():
            if not x.thread.is_alive() and not self.srv.closing:       # type: ignore[attr-defined]
                x.start()                                              # type: ignore[attr-defined]
                self._note(f"The part for {name} had stopped. I started it again.")

    def _folders(self) -> None:
        work = self.srv.cfg.workdir
        busy = {j.id for j in list(self.srv.manager.jobs.values()) if not j.finished()}
        n = 0
        for d in list(work.iterdir()) if work.is_dir() else []:
            if d.is_dir() and not d.is_symlink() and _JOB_DIR.match(d.name) and d.name not in busy and (d / JOB_MARKER).is_file() and time.time() - d.stat().st_mtime > OLD_S:
                rm_tree(d)
                n += 1
        if n:
            self._note(f"I deleted {n} old working {'folder' if n == 1 else 'folders'}.")

    # ---- the list
    def report(self) -> dict:
        """[{id, name, ok, say, fix}]. ok: true, false, or null for "not set up". fix: "setup" (the page on this computer), "ollama" or ""."""
        s, rows = self.srv, []

        def row(id: str, name: str, ok: bool | None, say: str, fix: str = "") -> None:
            rows.append({"id": id, "name": name, "ok": ok, "say": redact(say)[:240], "fix": fix})
        row("git", "Git", bool(shutil.which("git")), "Ready." if shutil.which("git") else "Git is not installed. Get it from git-scm.com, then start Atlas Fixer again.")
        if not shutil.which("gh"):
            row("github", "GitHub", False, "The GitHub program is not installed. Get it from cli.github.com, then run: gh auth login")
        else:
            s.cfg.workdir.mkdir(parents=True, exist_ok=True)
            who = gitops.gh_active_login(s.cfg.workdir, self.home)
            row("github", "GitHub", who is not None, f"Signed in as {who}." if who else "Nobody is signed in, or GitHub cannot be reached. In a terminal run: gh auth login")
        claude, model = claude_available(), s.manager.ollama.probe()
        row("claude", "Claude Code", claude, "Ready." if claude else "Not found. It writes the best code. Install it and sign in once.")
        if model.get("available"):
            row("ollama", "AI model on this computer", True, f"Ready: {model.get('model')}.")
        elif find_ollama():
            row("ollama", "AI model on this computer", None, "Ollama is installed but does not run.", "ollama")
        else:
            row("ollama", "AI model on this computer", None, "Not installed. You need it only to work without internet.")
        free = shutil.disk_usage(s.cfg.workdir if s.cfg.workdir.exists() else self.home if self.home.exists() else Path.home()).free
        row("disk", "Free disk space", free > LOW_BYTES, f"{free / 1024 ** 3:.0f} GB free." if free > LOW_BYTES else f"Only {free / 1024 ** 3:.1f} GB free where Atlas works. Free some space, or builds and repairs will fail.")
        bad = [n for n in FILES if (self.home / n).is_file() and not _reads(self.home / n)]
        row("files", "Settings files", not bad, "All can be read." if not bad else f"{', '.join(bad)} cannot be read. I put a good copy back if I have one.")
        dead = [n for n, x in self.parts() if not x.thread.is_alive()]       # type: ignore[attr-defined]
        row("parts", "Parts of Atlas Fixer", not dead, "All run." if not dead else f"Stopped: {', '.join(dead)}. I start it again.")
        on = computer.is_on(self.home)
        row("computer", "Control of this computer", True if on else None, "On." if on else "Off. Switch it on to open programs and type by voice.", "" if on else "setup")
        row("voice", "Real voice", True if s.voice.key() else None, "The key is there." if s.voice.key() else "No ElevenLabs key yet.", "" if s.voice.key() else "setup")
        cal = (self.home / "calendar.json").is_file()
        row("calendar", "Your calendar", True if cal else None, "Connected." if cal else "Not connected yet.", "" if cal else "setup")
        try:
            on = [x["name"] for x in s.links.view() if x["on"]]
            row("accounts", "Your other accounts", True if on else None, f"Connected: {', '.join(on)}." if on else "Gmail, Jira, Figma, a database, Render or Vercel: none is connected yet.", "setup")
        except connections.ConnectionFailed as e:
            row("accounts", "Your other accounts", False, e.message, "setup")
        b = s.backups.view()
        row("backups", "Backups of the database", None if not b["on"] else not b["trouble"], b["trouble"] if b["on"] and b["trouble"] else f"On. {len(b['files'])} kept." if b["on"] else "Off.")
        box = sandbox.settings(self.home)["sandbox"]
        if box == "off":
            row("sandbox", "Sandbox for tests", None, "Switched off. Tests of your projects run directly on this computer.")
        else:
            runs = sandbox.docker_runs()
            row("sandbox", "Sandbox for tests", True if runs else False if box == "on" else None, "Docker runs. Tests run in a container without internet." if runs else "Docker does not run, so tests of your projects run directly on this computer." if box == "auto" else "Docker does not run, and you allow tests only in the sandbox. Start Docker.")
        if s.chat is None:
            row("chat", "Teams, Slack and phone", None, s.chat_trouble or "Not set up yet.", "setup")
        else:
            row("chat", "Teams, Slack and phone", s.chat.state == "connected", "Connected." if s.chat.state == "connected" else f"{s.chat.state[:1].upper()}{s.chat.state[1:]}.", "" if s.chat.state == "connected" else "setup")
        return {"items": rows, "healed": self.healed[::-1]}

    def run(self) -> None:
        while not self._stop.is_set():
            self.heal()
            self._stop.wait(EVERY_S)

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, daemon=True, name="doctor")
        self.thread.start()

    def stop(self) -> None:
        self._stop.set()


def _reads(f: Path) -> bool:
    try:
        json.loads(f.read_text("utf-8-sig"))
        return True
    except (OSError, ValueError):
        return False
