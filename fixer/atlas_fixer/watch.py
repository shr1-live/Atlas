"""python -m atlas_fixer watch: the change of the running job in the terminal, while it is made. It only looks. Ctrl+C ends it."""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.request
from pathlib import Path

SEEN_EVERY_S = 3
_CTRL = {c: None for c in [*range(0, 9), *range(11, 32), 127, *range(128, 160)]}       # a file could hold codes that steer the terminal


def paint(line: str, color: bool) -> str:
    line = line.translate(_CTRL)
    if not color:
        return line
    code = "1" if line.startswith(("diff ", "+++", "---")) else "1;36" if line.startswith("+") else "2;9" if line.startswith("-") else "34" if line.startswith("@@") else ""
    return f"\x1b[{code}m{line}\x1b[0m" if code else line


def files_of(patch: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for part in ("\n" + patch).split("\ndiff --git ")[1:]:
        out[part.split("\n", 1)[0]] = "diff --git " + part.rstrip("\n")
    return out


def show(kind: str, d: dict, old: dict[str, str], say, color: bool) -> dict[str, str]:
    """Only the files that changed since the last look are printed again."""
    if kind == "diff":
        new = files_of(str(d.get("patch") or ""))
        for f, text in new.items():
            if old.get(f) != text:
                for line in text.split("\n"):
                    say(paint(line, color))
        for f in old.keys() - new.keys():
            say(paint(f"diff {f}: back to how it was", color))
        return new
    if kind == "step" and d.get("status") == "running":
        say(f"\n[{str(d.get('name')).translate(_CTRL)}]")
    elif kind == "page":
        say(f"[looked up] {str(d.get('url') or d.get('search')).translate(_CTRL)}")
    elif kind == "test":
        say(f"[tests] {'passed' if d.get('passed') else 'FAILED'}: {str(d.get('command')).translate(_CTRL)}")
    elif kind == "awaiting_approval":
        say("[ready] The change waits for you in Atlas.")
    elif kind == "error":
        say(f"[stopped] {str(d.get('message')).translate(_CTRL)}")
    elif kind == "done":
        say(f"[done] {str(d.get('pr_url') or '').translate(_CTRL)}")
    return old


def command(home: Path, port: int, say=print, once: bool = False, wait=time.sleep) -> int:
    f = home / "token"
    if not f.is_file():
        say("Atlas Fixer has not run on this computer yet.")
        return 1
    head = {"X-Atlas-Local-Token": f.read_text("utf-8").strip()}
    color = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
    if color and os.name == "nt":
        try:                                           # switches the colours on in the old Windows terminal
            import ctypes
            k = ctypes.WinDLL("kernel32")                                                          # type: ignore[attr-defined]
            k.GetStdHandle.restype, k.SetConsoleMode.argtypes = ctypes.c_void_p, [ctypes.c_void_p, ctypes.c_uint32]
            color = bool(k.SetConsoleMode(k.GetStdHandle(-11), 7))
        except (OSError, AttributeError):
            color = False
    get = lambda path, timeout=10: urllib.request.build_opener(urllib.request.ProxyHandler({})).open(urllib.request.Request(f"http://127.0.0.1:{port}{path}", headers=head), timeout=timeout)      # noqa: E731
    told, seen = False, set()
    try:
        while True:
            try:
                with get("/v1/jobs") as r:
                    jobs = [j for j in json.loads(r.read())["jobs"] if j["id"] not in seen]
            except OSError:
                say("Atlas Fixer does not answer. Start it, then try again.")
                return 1
            if not jobs:
                if once:
                    return 0
                if not told:
                    say("I wait for the next job. Ctrl+C ends this.")
                    told = True
                wait(SEEN_EVERY_S)
                continue
            job = jobs[-1]
            told = False
            seen.add(job["id"])
            say(f"\n=== {str(job['title']).translate(_CTRL)}")
            kind, old = "", {}
            try:
                with get(f"/v1/jobs/{job['id']}/events", 120) as r:
                    for raw in r:
                        line = raw.decode("utf-8", "replace").rstrip("\r\n")
                        if line.startswith("event:"):
                            kind = line[6:].strip()
                        elif line.startswith("data:"):
                            old = show(kind, json.loads(line[5:]), old, say, color)
            except (OSError, ValueError):
                say("[the connection was lost]")
    except KeyboardInterrupt:
        return 0
