"""Subprocess helper (list args only, never a shell) and repo test detection."""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Callable

from .security import cap, clean_env, redact

MAX_OUTPUT_BYTES = 5 * 1024 * 1024


class Cancelled(Exception):
    pass


def popen_extra() -> dict:
    """Own process group on POSIX so kill_tree can stop the whole tree."""
    return {} if os.name == "nt" else {"start_new_session": True}


def run(args: list[str], cwd: Path, env: dict[str, str], timeout: float,
        is_cancelled: Callable[[], bool] = lambda: False, stdin_text: str | None = None,
        keep: int = 200_000) -> tuple[int | None, str, bool]:
    """Run args (a list) and return (returncode or None on timeout, output, timed_out). Output is stderr+stdout merged."""
    assert isinstance(args, list) and all(isinstance(a, str) for a in args)
    exe = shutil.which(args[0], path=env.get("PATH"))
    if not exe:
        return 127, f"{args[0]}: command not found", False
    with tempfile.TemporaryFile() as out:
        p = subprocess.Popen([exe, *args[1:]], cwd=str(cwd), env=env, stdout=out, stderr=subprocess.STDOUT,
                             stdin=subprocess.PIPE if stdin_text is not None else subprocess.DEVNULL, shell=False,
                             **popen_extra())
        if stdin_text is not None and p.stdin:
            try:
                p.stdin.write(stdin_text.encode())
                p.stdin.close()
            except OSError:
                pass
        start = time.monotonic()
        timed_out = False
        while p.poll() is None:
            if is_cancelled():
                kill_tree(p)
                raise Cancelled()
            if time.monotonic() - start > timeout:
                kill_tree(p)
                timed_out = True
                break
            if out.tell() > MAX_OUTPUT_BYTES:
                kill_tree(p)
                break
            time.sleep(0.1)
        out.seek(0)
        data = out.read()[-keep:]
    return (None if timed_out else p.returncode), data.decode("utf-8", "replace"), timed_out


def kill_tree(p: subprocess.Popen) -> None:
    try:
        if os.name == "nt":
            subprocess.run(["taskkill", "/F", "/T", "/PID", str(p.pid)], capture_output=True, timeout=10, shell=False)
        else:
            _killpg(p, signal.SIGTERM)
            try:
                p.wait(timeout=2)
            except Exception:
                pass
            _killpg(p, signal.SIGKILL)
    except Exception:
        pass
    try:
        p.wait(timeout=5)
    except Exception:
        pass


def _killpg(p: subprocess.Popen, sig: int) -> None:
    try:
        os.killpg(os.getpgid(p.pid), sig)  # type: ignore[attr-defined]
    except (ProcessLookupError, PermissionError, OSError):
        try:
            p.send_signal(sig)
        except Exception:
            pass


def detect_test_command(root: Path) -> list[str] | None:
    """Pick the test command from the repo. The model never chooses it."""
    pj = root / "package.json"
    if pj.is_file():
        try:
            scripts = json.loads(pj.read_text("utf-8", "replace")).get("scripts", {})
        except (ValueError, OSError):
            scripts = {}
        test = scripts.get("test") if isinstance(scripts, dict) else None
        if isinstance(test, str) and test.strip() and not re.search(r"no test specified", test, re.I):
            return ["npm", "test", "--silent"]
    pytest_cfg = any((root / n).is_file() for n in ("pytest.ini", "conftest.py"))
    for n, marker in (("pyproject.toml", "[tool.pytest"), ("setup.cfg", "[tool:pytest"), ("tox.ini", "[pytest")):
        f = root / n
        if f.is_file() and marker in f.read_text("utf-8", "replace"):
            pytest_cfg = True
    if not pytest_cfg and (root / "tests").is_dir():
        pytest_cfg = any((root / "tests").glob("test_*.py"))
    if pytest_cfg:
        return [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider"]
    if any(root.glob("*.sln")) or any(root.glob("*.csproj")):
        return ["dotnet", "test", "--nologo"]
    if (root / "go.mod").is_file():
        return ["go", "test", "./..."]
    return None


def run_repo_tests(root: Path, home: Path, timeout: int, is_cancelled: Callable[[], bool]) -> dict:
    cmd = detect_test_command(root)
    if cmd is None:
        return {"command": "(none detected)", "passed": True, "output_tail": "No test command detected; nothing was run.", "ran": False}
    home.mkdir(parents=True, exist_ok=True)
    env = clean_env(home=str(home))
    rc, out, timed_out = run(cmd, root, env, timeout, is_cancelled)
    tail = cap_tail(redact(out), 4000)
    if timed_out:
        tail = f"[timed out after {timeout}s]\n" + tail
    shown = " ".join(["python" if a == sys.executable else a for a in cmd])
    return {"command": shown, "passed": rc == 0 and not timed_out, "output_tail": tail, "ran": True}


def cap_tail(text: str, limit: int) -> str:
    return text if len(text) <= limit else "...[truncated]\n" + text[-limit:]
