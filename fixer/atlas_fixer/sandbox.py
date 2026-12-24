"""Where the tests of a project run, and what they need before.

A fresh copy of a project has no packages in it, so its tests could not start. They are installed first: npm without install scripts, pip into a
folder of this job. Then the tests run, in one of two places:
- the sandbox, when Docker runs on this computer: a container that sees only the copy of the project, has no internet while the tests run, no
  rights, and limited memory. The packages are installed in a container too.
- else directly on this computer, with a small set of environment variables, like before. That is said in the result, never hidden.
Atlas never installs Docker. "on" in the settings means: no tests without the sandbox.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Callable

from . import store
from .procs import detect_test_command, cap_tail, run
from .security import clean_env, redact

FILE = "work.json"
MODES = ("auto", "on", "off")
INSTALL_S = 900
IMAGES = {"npm": "node:22-slim", "python": "python:3.12-slim", "dotnet": "mcr.microsoft.com/dotnet/sdk:8.0", "go": "golang:1.23"}
_seen: tuple[float, bool] = (0.0, False)
_lock = threading.Lock()


def settings(home: Path) -> dict:
    """{"web": may look things up, "sandbox": auto|on|off}"""
    try:
        d = store.read(home, FILE, lambda d: isinstance(d, dict)) or {}
    except store.Broken:
        return {"web": False, "sandbox": "on"}            # a lost setting must not open anything
    return {"web": d.get("web") is not False, "sandbox": d["sandbox"] if d.get("sandbox") in MODES else "auto"}


def save(home: Path, web, sandbox) -> None:
    if not isinstance(web, bool) or sandbox not in MODES:
        raise ValueError("web must be true or false, sandbox one of auto, on, off")
    store.write(home, FILE, {"web": web, "sandbox": sandbox})


def docker_runs() -> bool:
    global _seen
    with _lock:
        if time.monotonic() - _seen[0] < 60 and _seen[0]:
            return _seen[1]
        exe, ok = shutil.which("docker"), False
        if exe:
            try:
                r = subprocess.run([exe, "info", "--format", "{{.OSType}}"], capture_output=True, text=True, timeout=15, shell=False)
                ok = r.returncode == 0 and r.stdout.strip() == "linux"
            except (OSError, subprocess.SubprocessError):
                ok = False
        _seen = (time.monotonic(), ok)
        return ok


def container(kind: str, root: Path, deps: Path, args: list[str], net: bool, name: str) -> list[str]:
    """The project is the only folder it sees. The history (.git) can be read, not changed. No internet unless packages are installed."""
    cmd = ["docker", "run", "--rm", "--init", "--name", name, "--network", "bridge" if net else "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "512", "--memory", "3g", "--cpus", "2",
           "-v", f"{root}:/work", "-v", f"{deps}:/deps", "-w", "/work", "-e", "HOME=/tmp", "-e", "CI=1", "-e", "npm_config_cache=/deps/npm-cache", "-e", "PIP_CACHE_DIR=/deps/pip-cache",
           "-e", "NUGET_PACKAGES=/deps/nuget", "-e", "GOPATH=/deps/go", "-e", "GOCACHE=/deps/go-build", "-e", "DOTNET_CLI_TELEMETRY_OPTOUT=1", "-e", "PYTHONDONTWRITEBYTECODE=1"]
    if (root / ".git").is_dir():
        cmd += ["-v", f"{root / '.git'}:/work/.git:ro"]
    if os.name != "nt":
        cmd += ["--user", f"{os.getuid()}:{os.getgid()}"]
    return [*cmd, IMAGES[kind], *args]


def needs(root: Path) -> tuple[str, list[Path]]:
    """Which kind of project, and the files that say what to install."""
    cmd = detect_test_command(root)
    if not cmd:
        return "", []
    kind = "python" if cmd[0] == sys.executable else cmd[0]
    names = {"npm": ("package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"), "python": ("requirements.txt", "requirements-dev.txt", "requirements-test.txt"), "dotnet": (), "go": ("go.mod", "go.sum")}.get(kind, ())
    return kind, [root / n for n in names if (root / n).is_file() and not (root / n).is_symlink()]


class Box:
    """The tests of one job. `prepare` runs again only when the list of packages changed."""

    def __init__(self, folder: Path, home: Path, cache: Path, mode: str = "auto") -> None:
        self.deps, self.home, self.cache, self.mode = folder / "deps", home, cache, mode
        self.done = ""
        self.trouble = ""
        self.name = f"atlas-{folder.name}"

    @property
    def inside(self) -> bool:
        return self.mode != "off" and docker_runs()

    def _run(self, kind: str, root: Path, args: list[str], net: bool, timeout: float, cancelled: Callable[[], bool], inside: bool) -> tuple[int | None, str, bool]:
        if not inside:
            env = {**clean_env(home=str(self.home)), "npm_config_cache": str(self.cache / "npm"), "PIP_CACHE_DIR": str(self.cache / "pip")}
            return run(args, root, env, timeout, cancelled)
        name = f"{self.name}-{'i' if net else 't'}"
        try:
            return run(container(kind, root, self.deps, args, net, name), root, dict(os.environ), timeout, cancelled)
        finally:                                        # stopping the docker program does not stop the container
            subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=60, shell=False)

    def _python(self, inside: bool) -> str:
        if inside:
            return "/deps/venv/bin/python"
        return str(self.deps / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python"))

    def prepare(self, root: Path, cancelled: Callable[[], bool], inside: bool) -> None:
        kind, files = needs(root)
        mark = kind + str(inside) + "".join(hashlib.sha256(f.read_bytes()).hexdigest() for f in files)
        if mark == self.done or not kind:
            return
        self.done, self.trouble = mark, ""
        self.deps.mkdir(parents=True, exist_ok=True)
        steps: list[list[str]] = []
        names = {f.name for f in files}
        if kind == "npm" and _has_packages(root / "package.json"):
            quiet = ["--ignore-scripts", "--no-audit", "--no-fund"]
            if "pnpm-lock.yaml" in names or "yarn.lock" in names and "package-lock.json" not in names:
                tool = "pnpm" if "pnpm-lock.yaml" in names else "yarn"
                steps = [["npx", "--yes", tool, "install", "--frozen-lockfile", "--ignore-scripts"]]
            elif "package-lock.json" in names:
                steps = [["npm", "ci", *quiet]]
            else:
                steps = [["npm", "install", "--no-package-lock", *quiet]]
        elif kind == "python" and (names or inside):
            py = self._python(inside)
            steps = [["python" if inside else sys.executable, "-m", "venv", "/deps/venv" if inside else str(self.deps / "venv")],
                     [py, "-m", "pip", "install", "-q", "--disable-pip-version-check", "pytest", *[x for f in files for x in ("-r", f.name)]]]
        elif kind == "dotnet" and inside:
            steps = [["dotnet", "restore"]]
        elif kind == "go" and inside:
            steps = [["go", "mod", "download"]]
        end = time.monotonic() + INSTALL_S
        for i, s in enumerate(steps):
            rc, out, late = self._run(kind, root, s, True, max(5, end - time.monotonic()), cancelled, inside)
            if rc != 0 and s[:2] == ["npm", "ci"]:      # the change added a package: the lock file does not fit yet
                rc, out, late = self._run(kind, root, ["npm", "install", "--no-package-lock", *s[2:]], True, max(5, end - time.monotonic()), cancelled, inside)
            if rc != 0:
                self.trouble = f"The packages of the project could not be installed ({'too slow' if late else s[0] if i or kind != 'python' else 'venv'}):\n{cap_tail(redact(out), 1200)}\n"
                self.done = ""                          # try again at the next run
                return

    def test(self, root: Path, timeout: int, cancelled: Callable[[], bool]) -> dict:
        cmd = detect_test_command(root)
        if cmd is None:
            return {"command": "(none detected)", "passed": True, "output_tail": "No test command detected; nothing was run.", "ran": False, "where": ""}
        inside = self.inside
        if self.mode == "on" and not inside:
            return {"command": "(not run)", "passed": False, "output_tail": "The tests may run only in the sandbox, and Docker does not run on this computer. Start Docker, or change it in Atlas under Health.", "ran": False, "where": ""}
        self.home.mkdir(parents=True, exist_ok=True)
        self.prepare(root, cancelled, inside)
        kind = "python" if cmd[0] == sys.executable else cmd[0]
        shown = " ".join(["python" if a == sys.executable else a for a in cmd])
        if kind == "python" and not self.trouble and (inside or Path(self._python(False)).is_file()):
            cmd = [self._python(inside), *cmd[1:]]
        elif kind == "python" and inside:
            cmd = ["python", *cmd[1:]]
        if kind == "dotnet" and inside:
            cmd = [*cmd, "--no-restore"]
        rc, out, late = self._run(kind, root, cmd, False, timeout, cancelled, inside)
        tail = cap_tail(redact(out), 4000)
        if late:
            tail = f"[timed out after {timeout}s]\n" + tail
        if rc != 0 and self.trouble:
            tail = cap_tail(self.trouble + tail, 4000) if len(tail) < 2600 else self.trouble + tail[-2600:]
        return {"command": shown, "passed": rc == 0 and not late, "output_tail": tail, "ran": True, "where": "sandbox" if inside else "computer"}


def _has_packages(f: Path) -> bool:
    import json
    try:
        d = json.loads(f.read_text("utf-8", "replace"))
        return isinstance(d, dict) and any(d.get(k) for k in ("dependencies", "devDependencies", "optionalDependencies"))
    except (OSError, ValueError):
        return False
