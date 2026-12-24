"""Open a program or a folder for "Talk with Atlas". Only names that YOU wrote into apps.json, never anything from a request.

~/.atlas-fixer/apps.json, for example:
    {"notepad": ["C:\\\\Windows\\\\notepad.exe"], "reports": "D:\\\\Reports"}
A list starts that program with exactly those arguments. A text is a folder that is opened. The web page can only send a name.
The file does not exist at first, so nothing can be opened until you create it.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

MAX_APPS = 50
EVERY_S = 2.0
_SECRET = ("KEY", "TOKEN", "SECRET", "PASSWORD")
_lock = threading.Lock()
_last = [float("-inf")]


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def read_apps(home: Path) -> dict[str, list[str] | str]:
    """The allowed names (lower case). A missing file is an empty list; a broken one is an error, not a guess."""
    f = home / "apps.json"
    if not f.exists():
        return {}
    try:
        data = json.loads(f.read_text("utf-8-sig"))
    except (OSError, ValueError):
        raise AppError(500, "apps_broken", "apps.json could not be read. Check its commas and quotes.") from None
    out: dict[str, list[str] | str] = {}
    for name, what in (data.items() if isinstance(data, dict) else ()):
        ok = (isinstance(what, str) and what) or (isinstance(what, list) and what and all(isinstance(x, str) and x for x in what))
        if ok and 0 < len(name.strip()) <= 40 and len(out) < MAX_APPS:
            out[" ".join(name.lower().split())] = what
    return out


def open_app(home: Path, name) -> str:
    if not isinstance(name, str):
        raise AppError(400, "bad_request", "name must be a text")
    key = " ".join(name.lower().split())
    what = read_apps(home).get(key)
    if what is None:
        raise AppError(404, "not_allowed", "That name is not in your apps.json.")
    with _lock:
        if time.monotonic() - _last[0] < EVERY_S:
            raise AppError(429, "rate_limited", "One at a time. Try again in a moment.")
        _last[0] = time.monotonic()
    try:
        if isinstance(what, str):
            folder = Path(what)
            if not folder.is_dir():
                raise AppError(404, "no_folder", "That folder does not exist.")
            args = [{"win32": "explorer", "darwin": "open"}.get(sys.platform, "xdg-open"), str(folder)]
        else:
            args = what
        env = {k: v for k, v in os.environ.items() if not any(s in k.upper() for s in _SECRET)}
        flags = {"creationflags": 0x00000008 | 0x00000200} if os.name == "nt" else {"start_new_session": True}   # its own process group
        subprocess.Popen(args, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         close_fds=True, shell=False, **flags)
    except (OSError, ValueError):
        raise AppError(500, "could_not_open", "Windows could not open it. Check the path in apps.json." if os.name == "nt"
                       else "It could not be opened. Check the path in apps.json.") from None
    return key
