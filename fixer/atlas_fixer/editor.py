"""Opens the folder of a running job in VS Code, so that every change shows there at once, green and red (Source Control, Ctrl+Shift+G)."""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from .security import ValidationError

_SECRET = ("KEY", "TOKEN", "SECRET", "PASSWORD")


def find_code() -> str | None:
    found = shutil.which("code")
    if found or os.name != "nt":
        return found
    for k, rest in (("LOCALAPPDATA", "Programs/Microsoft VS Code/bin/code.cmd"), ("PROGRAMFILES", "Microsoft VS Code/bin/code.cmd")):
        f = Path(os.environ.get(k, "")) / rest
        if os.environ.get(k) and f.is_file():
            return str(f)
    return None


def open_editor(folder: Path) -> None:
    """The folder comes from the job itself, never from a request."""
    exe = find_code()
    if not exe:
        raise ValidationError("no_editor", "VS Code was not found on this computer.")
    if not (folder / ".git").exists():
        raise ValidationError("not_ready", "The project is not copied yet, or the job is over. Try again in a moment.")
    env = {k: v for k, v in os.environ.items() if not any(s in k.upper() for s in _SECRET)}
    flags = {"creationflags": 0x08000000} if os.name == "nt" else {"start_new_session": True}        # no black window
    try:
        subprocess.Popen([exe, "--new-window", str(folder)], env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, shell=False, **flags)       # type: ignore[call-overload]
    except OSError:
        raise ValidationError("no_editor", "VS Code could not be opened.") from None
