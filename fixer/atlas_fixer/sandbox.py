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
import re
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
IMAGES = {"npm": ("node:{}-slim", "22"), "python": ("python:{}-slim", "3.12"), "dotnet": ("mcr.microsoft.com/dotnet/sdk:{}.0", "8"), "go": ("golang:{}", "1.23")}
_NO_BOX = 125                   # docker itself could not start the container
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


def _text(f: Path) -> str:
    try:
        return f.read_text("utf-8", "replace")[:100_000] if f.is_file() and not f.is_symlink() else ""
    except OSError:
        return ""


def image(kind: str, root: Path) -> str:
    """The version that the project asks for, else a common one."""
    name, usual = IMAGES[kind]
    if kind == "npm":
        m = re.match(r"\s*v?(\d{2})\b", _text(root / ".nvmrc") or _text(root / ".node-version")) or re.search(r'"node"\s*:\s*"[^\d"]*(\d{2})', _text(root / "package.json"))
    elif kind == "python":
        m = re.match(r"\s*(3\.\d{1,2})\b", _text(root / ".python-version")) or re.search(r"requires-python\s*=\s*[\"'](?:==|~=)\s*(3\.\d{1,2})", _text(root / "pyproject.toml"))
    elif kind == "go":
        m = re.search(r"^go (1\.\d{1,2})", _text(root / "go.mod"), re.MULTILINE)
    else:
        found = [int(x) for f in _dotnet(root) for x in re.findall(r"<TargetFrameworks?>[^<]*?net(\d{1,2})\.0", _text(f))]
        m = re.match(r"(\d+)", str(max(found))) if found else None
    return name.format(m.group(1) if m else usual)


def _dotnet(root: Path) -> list[Path]:
    return sorted(f for p in ("*.csproj", "Directory.*.props", "packages.lock.json", "global.json") for f in root.rglob(p) if not any(x in ("bin", "obj", "node_modules") for x in f.parts))[:200]


def _python_wants(root: Path) -> list[str]:
    """The packages that pyproject.toml names. The project itself is not built: that would write into the copy."""
    try:
        import tomllib
        d = tomllib.loads(_text(root / "pyproject.toml")).get("project") or {}
        more = d.get("optional-dependencies") or {}
        out = [*(d.get("dependencies") or []), *[x for k in ("test", "tests", "dev") for x in more.get(k) or []]]
        return [x for x in out if isinstance(x, str) and re.match(r"[A-Za-z0-9]", x)]
    except (ImportError, ValueError, AttributeError, TypeError):
        return []


def container(kind: str, root: Path, deps: Path, args: list[str], net: bool, name: str) -> list[str]:
    """The project is the only folder it sees. The history (.git) can be read, not changed. No internet unless packages are installed."""
    cmd = ["docker", "run", "--rm", "--init", "--name", name, "--network", "bridge" if net else "none", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--pids-limit", "512", "--memory", "3g", "--cpus", "2",
           "-v", f"{root}:/work", "-v", f"{deps}:/deps", "-w", "/work", "-e", "HOME=/tmp", "-e", "CI=1", "-e", "npm_config_cache=/deps/npm-cache", "-e", "PIP_CACHE_DIR=/deps/pip-cache",
           "-e", "NUGET_PACKAGES=/deps/nuget", "-e", "GOPATH=/deps/go", "-e", "GOCACHE=/deps/go-build", "-e", "DOTNET_CLI_TELEMETRY_OPTOUT=1", "-e", "PYTHONDONTWRITEBYTECODE=1"]
    if (root / ".git").is_dir():
        cmd += ["-v", f"{root / '.git'}:/work/.git:ro"]
    if os.name != "nt":
        cmd += ["--user", f"{os.getuid()}:{os.getgid()}"]
    return [*cmd, image(kind, root), *args]


def needs(root: Path) -> tuple[str, list[Path]]:
    """Which kind of project, and the files that say what to install."""
    cmd = detect_test_command(root)
    if not cmd:
        return "", []
    kind = "python" if cmd[0] == sys.executable else cmd[0]
    names = {"npm": ("package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"), "python": ("pyproject.toml", "requirements.txt", "requirements-dev.txt", "requirements-test.txt"), "dotnet": (), "go": ("go.mod", "go.sum")}.get(kind, ())
    if kind == "dotnet":
        return kind, _dotnet(root)
    return kind, [root / n for n in names if (root / n).is_file() and not (root / n).is_symlink()]


class Box:
    """The tests of one job. `prepare` runs again only when the list of packages changed."""

    def __init__(self, folder: Path, home: Path, cache: Path, mode: str = "auto") -> None:
        self.deps, self.home, self.cache, self.mode = folder / "deps", home, cache, mode
        self.done = ""
        self.trouble = ""
        self.name = f"atlas-{folder.name}"
        self.deadline: float | None = None
        self.no_box = ""                                # why the container could not be used

    @property
    def inside(self) -> bool:
        return self.mode != "off" and not (self.no_box and self.mode == "auto") and docker_runs()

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
        elif kind == "python" and (wants := _python_wants(root), reqs := sorted(n for n in names if n.startswith("requirements"))) and (wants or reqs or inside):
            py = self._python(inside)
            steps = [["python" if inside else sys.executable, "-m", "venv", *([] if inside else ["--system-site-packages"]), "/deps/venv" if inside else str(self.deps / "venv")],
                     [py, "-m", "pip", "install", "-q", "--disable-pip-version-check", "pytest", *wants, *[x for n in reqs for x in ("-r", n)]]]
        elif kind == "dotnet" and inside:
            steps = [["dotnet", "restore"]]
        elif kind == "go" and inside:
            steps = [["go", "mod", "download"]]
        end = time.monotonic() + (INSTALL_S if self.deadline is None else max(30.0, min(INSTALL_S, (self.deadline - time.monotonic()) / 3)))
        for i, s in enumerate(steps):
            rc, out, late = self._run(kind, root, s, True, max(5, end - time.monotonic()), cancelled, inside)
            if rc != 0 and s[:2] == ["npm", "ci"]:      # the change added a package: the lock file does not fit yet
                rc, out, late = self._run(kind, root, ["npm", "install", "--no-package-lock", *s[2:]], True, max(5, end - time.monotonic()), cancelled, inside)
            if rc == _NO_BOX and inside:
                self.no_box = cap_tail(redact(out).strip(), 300) or "docker could not start it"
                self.done = ""
                return
            if rc != 0:
                self.trouble = f"The packages of the project could not be installed ({'too slow' if late else s[0] if i or kind != 'python' else 'venv'}):\n{cap_tail(redact(out), 1200)}\n"
                self.done = mark if late else ""        # one that was too slow would be too slow again
                return

    def test(self, root: Path, timeout: int, cancelled: Callable[[], bool]) -> dict:
        cmd = detect_test_command(root)
        if cmd is None:
            return {"command": "(none detected)", "passed": True, "output_tail": "No test command detected; nothing was run.", "ran": False, "where": "", "why": "no test command was found"}
        self.home.mkdir(parents=True, exist_ok=True)
        said = ""
        if self.inside:
            res = self._once(root, cmd, timeout, cancelled, True)
            # "auto": when the container cannot be used for this project, the computer does it, as without Docker. A test that fails is a result, not a reason.
            if res is not None and (self.mode == "on" or not self.trouble):
                return res
            self.no_box = self.no_box or "the packages could not be installed in it"
            said = f"[the sandbox could not be used: {self.no_box}]\n"
            self.done, self.trouble = "", ""
        if self.mode == "on":
            why = self.no_box or "Docker does not run on this computer"
            return {"command": "(not run)", "passed": False, "output_tail": f"The tests may run only in the sandbox, and that did not work: {why}. You can change it in Atlas under Health.", "ran": False, "where": "", "why": "the sandbox could not be used"}
        res = self._once(root, cmd, timeout, cancelled, False)
        assert res is not None
        res["output_tail"] = said + res["output_tail"]
        return res

    def _once(self, root: Path, cmd: list[str], timeout: int, cancelled: Callable[[], bool], inside: bool) -> dict | None:
        """None: the container could not be started."""
        self.prepare(root, cancelled, inside)
        if inside and self.no_box or inside and self.trouble and self.mode == "auto":
            return None
        kind = "python" if cmd[0] == sys.executable else cmd[0]
        shown = " ".join(["python" if a == sys.executable else a for a in cmd])
        if kind == "python" and not self.trouble and (inside or Path(self._python(False)).is_file()):
            cmd = [self._python(inside), *cmd[1:]]
        elif kind == "python" and inside:
            cmd = ["python", *cmd[1:]]
        if kind == "dotnet" and inside:
            cmd = [*cmd, "--no-restore"]
        if self.deadline is not None:
            timeout = int(min(timeout, max(60, self.deadline - time.monotonic())))
        rc, out, late = self._run(kind, root, cmd, False, timeout, cancelled, inside)
        if inside and rc == _NO_BOX:
            self.no_box = cap_tail(redact(out).strip(), 300) or "docker could not start it"
            return None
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
