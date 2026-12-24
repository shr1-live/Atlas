"""A copy of the database every day, on this computer. Made with pg_dump from the address on the setup page, then opened once to see that it is whole.

The copies are in "Atlas Backups" in the home folder. The newest 14 stay. Putting one back is never done by Atlas: it would overwrite the data.
"""
from __future__ import annotations

import os
import re
import tempfile
import threading
import time
from pathlib import Path

from .connections import ConnectionFailed, Connections, bad, pg_env, pg_tool
from .procs import run
from .security import clean_env, redact
from . import store

FILE = "backups.json"
KEEP, EVERY_S, LOOK_S, MAX_S = 14, 24 * 3600, 20 * 60, 1800
_NAME = re.compile(r"atlas-\d{8}-\d{6}\.dump")


class Backups:
    def __init__(self, home: Path, folder: Path, links: Connections, tell=lambda what, detail, ok: None) -> None:
        self.home, self.folder, self.links, self.tell = home, folder, links, tell
        self._stop, self._lock = threading.Event(), threading.Lock()
        self.thread: threading.Thread | None = None

    def _state(self) -> dict:
        try:
            d = store.read(self.home, FILE, lambda d: isinstance(d, dict)) or {}
        except store.Broken:
            d = {}
        return {"on": d.get("on") is True, "last_try": float(d.get("last_try") or 0), "trouble": str(d.get("trouble") or "")}

    def set(self, on) -> None:
        if not isinstance(on, bool):
            raise bad("on must be true or false")
        if on:
            self.links.get("database")
        store.write(self.home, FILE, {**self._state(), "on": on})

    def files(self) -> list[Path]:
        return sorted((f for f in self.folder.glob("atlas-*.dump") if _NAME.fullmatch(f.name) and f.is_file() and not f.is_symlink()), reverse=True) if self.folder.is_dir() else []

    def view(self) -> dict:
        s = self._state()
        return {"on": s["on"], "trouble": s["trouble"], "folder": str(self.folder), "busy": self._lock.locked(), "keep": KEEP, "connected": any(x["id"] == "database" and x["on"] for x in self.links.view()),
                "files": [{"name": f.name, "size": f.stat().st_size, "at": f.stat().st_mtime} for f in self.files()]}

    def make(self) -> dict:
        if not self._lock.acquire(blocking=False):
            raise bad("A backup is running already.", "busy", 409)
        try:
            trouble = ""
            try:
                self._make()
            except ConnectionFailed as e:
                trouble = e.message
                raise
            except OSError as e:
                trouble = f"The copy could not be written ({type(e).__name__}). Is the disk full?"
                raise bad(trouble, "disk", 500) from None
            finally:
                store.write(self.home, FILE, {**self._state(), "last_try": time.time(), "trouble": trouble})
                self.tell("Backup of the database", trouble or self.files()[0].name, not trouble)
        finally:
            self._lock.release()
        return self.view()

    def _make(self) -> None:
        c = self.links.get("database")
        dump, look = pg_tool("pg_dump"), pg_tool("pg_restore")
        if not dump or not look:
            raise bad("The program pg_dump is not on this computer. It comes with PostgreSQL (postgresql.org).", "no_pg_dump", 409)
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        to = self.folder / time.strftime("atlas-%Y%m%d-%H%M%S.dump")
        part = to.with_suffix(".part")
        try:
            with tempfile.TemporaryDirectory(prefix="atlas-pg-") as d:
                env = {**clean_env(home=d), **pg_env(c["key"])}
                os.close(os.open(part, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600))
                rc, out, late = run([dump, "-Fc", "--no-owner", "--no-password", "-f", str(part)], Path(d), env, MAX_S, self._stop.is_set)
                if rc != 0:
                    why = next((x for x in out.splitlines() if "error" in x.lower() or "mismatch" in x), out.strip()[-200:] or "no answer")
                    raise bad("The backup took too long." if late else f"The backup did not work: {redact(why)[:220]}", "dump", 502)
                rc, out, _ = run([look, "--list", str(part)], Path(d), clean_env(home=d), 120)
                if rc != 0 or "TABLE DATA" not in out:
                    raise bad("The copy could not be opened again, or it holds no table, so I did not keep it.", "damaged", 502)
            store.replace(part, to)
        finally:
            part.unlink(missing_ok=True)
        for old in self.files()[KEEP:]:
            old.unlink(missing_ok=True)

    # ---- every day
    def due(self, now: float) -> bool:
        s, have = self._state(), self.files()
        return s["on"] and (not have or now - have[0].stat().st_mtime >= EVERY_S) and now - s["last_try"] >= 3600      # after a failure: once an hour

    def run(self) -> None:
        while not self._stop.is_set():
            try:
                if self.due(time.time()):
                    self.make()
            except Exception:  # noqa: BLE001  the reason is kept in the state and shown; the next day must still come
                pass
            self._stop.wait(LOOK_S)

    def start(self) -> None:
        self.thread = threading.Thread(target=self.run, daemon=True, name="backups")
        self.thread.start()

    def stop(self) -> None:
        self._stop.set()
