"""One list of everything Atlas did on this computer: when, what, who asked, and if it worked. log.jsonl in the Fixer folder.

Written are the kind of action and its short name ("open program: chrome"), never the text that was typed, a question, a mail or a key.
"""
from __future__ import annotations

import json
import threading
import time
from pathlib import Path

from .security import redact

FILE, MAX = "log.jsonl", 5000
# What the web page can order, in words. A path that is not here is a look, not an action.
WORDS = {"/v1/jobs": "Code job started", "/v1/builds": "App build started", "/v1/projects/open": "App opened", "/v1/projects/undo": "App put back one version", "/v1/computer": "Computer",
         "/v1/screen": "Looked at the screen", "/v1/type": "Typed a text", "/v1/draft": "Wrote a mail draft", "/v1/apps/open": "Program opened", "/v1/sites": "Watches a site", "/v1/sites/remove": "Stopped watching a site",
         "/v1/memory": "Memory: line added", "/v1/memory/change": "Memory: line changed", "/v1/memory/remove": "Memory: line deleted", "/v1/budget": "Cost settings changed", "/v1/autopilot": "Self-repair settings changed",
         "/v1/github/switch": "GitHub account changed", "/v1/work": "Work settings changed", "/v1/undo": "Took a pull request back", "/v1/backups": "Backup settings changed", "/v1/lookup": "Looked something up", "/v1/database": "Read the database",
         "/v1/ollama/start": "Started Ollama", "approve": "Change approved", "cancel": "Job stopped", "back": "Job put back one step", "vscode": "Opened VS Code"}
_LOOKS = {"health", "find-file", "time"}               # actions of /v1/computer that change nothing


class Journal:
    def __init__(self, home: Path) -> None:
        self.file = home / FILE
        self._lock = threading.Lock()

    def add(self, what: str, detail: str = "", by: str = "you", ok: bool = True, url: str = "") -> None:
        row = {"at": time.time(), "what": what[:80], "detail": redact(" ".join(str(detail).split()))[:160], "by": by, "ok": ok, **({"url": url} if url.startswith("https://") else {})}
        try:
            with self._lock:
                self.file.parent.mkdir(parents=True, exist_ok=True)
                with open(self.file, "a", encoding="utf-8") as f:
                    f.write(json.dumps(row, ensure_ascii=False) + "\n")
                if self.file.stat().st_size > MAX * 260:
                    lines = self.file.read_text("utf-8", "replace").splitlines()[-MAX // 2:]
                    tmp = self.file.with_suffix(".new")
                    tmp.write_text("\n".join(lines) + "\n", "utf-8")
                    tmp.replace(self.file)
        except OSError:
            pass                                       # a full disk must not stop the action itself

    def request(self, path: str, body: dict | None, status: int) -> None:
        """One order of the web page. Only the fields that are safe to keep."""
        body = body if isinstance(body, dict) else {}
        what = WORDS.get(path)
        if not what:
            return
        detail = ""
        if path == "/v1/computer":
            if body.get("action") in _LOOKS:
                return
            detail = f"{body.get('action')} {body.get('name') or ''}"
        elif path in ("/v1/apps/open", "/v1/projects/open", "/v1/projects/undo", "/v1/sites", "/v1/sites/remove"):
            detail = str(body.get("name") or "")
        elif path == "/v1/jobs":
            detail = str(body.get("repo") or "")
        elif path == "/v1/type":
            detail = f"into {body.get('where') or ''}"
        elif path == "/v1/undo":
            detail = str(body.get("pr") or "")
        self.add(what, detail, ok=status < 400)

    def last(self, n: int = 200) -> list[dict]:
        try:
            with self._lock:
                lines = self.file.read_text("utf-8", "replace").splitlines()[-n:]
        except OSError:
            return []
        out = []
        for x in reversed(lines):
            try:
                r = json.loads(x)
                if isinstance(r, dict) and isinstance(r.get("at"), (int, float)):
                    out.append(r)
            except ValueError:
                continue
        return out
