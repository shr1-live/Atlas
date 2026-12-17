"""Projects: Atlas Code's own folder layout, for many projects on one machine.

    ~/.atlas/                      (ATLAS_HOME)
      settings.json                your settings for every project
      ATLAS.md                     your notes for every project
      commands/<name>.md           your slash commands for every project
      projects.json                the project list (name, path, pinned, last opened)
      projects/<name>-<hash>/
        project.json               the project's name and path
        sessions/<id>.jsonl        conversations (redacted)
        checkpoints/<session>.jsonl  file snapshots taken before each edit (for /rewind)

Your code stays where it is: a project is only a pointer to a folder. The id is the folder name plus
a short hash of its full path, so two folders with the same name never mix.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import threading
from contextlib import contextmanager
import time
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .settings import atlas_home

_LOCK = threading.Lock()

try:  # one lock file, so a terminal and the server cannot lose each other's edits
    import fcntl

    def _lock_file(f):
        fcntl.flock(f.fileno(), fcntl.LOCK_EX)
except ImportError:  # Windows
    import msvcrt

    def _lock_file(f):
        try:
            msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
        except OSError:
            pass


@contextmanager
def _file_lock(path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with _LOCK:
        try:
            with open(path, "a+b") as f:
                _lock_file(f)
                yield
        except OSError:
            yield
_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9-]{0,60}$")


def project_id(path: Path) -> str:
    ws = Path(path).resolve()
    slug = re.sub(r"[^A-Za-z0-9]+", "-", ws.name).strip("-")[:40] or "workspace"
    digest = hashlib.sha256(str(ws).encode()).hexdigest()[:10]
    return f"{slug}-{digest}"


def project_home(path: Path, env: dict | None = None) -> Path:
    """The project's own folder inside ATLAS_HOME (sessions, checkpoints)."""
    return atlas_home(env) / "projects" / project_id(path)


@dataclass
class Project:
    id: str
    name: str
    path: str
    added: float = field(default_factory=time.time)
    last_opened: float = 0.0
    pinned: bool = False

    def to_dict(self) -> dict:
        return asdict(self)


def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _within(path: Path, roots: list[Path]) -> bool:
    for r in roots:
        try:
            path.relative_to(r)
            return True
        except ValueError:
            continue
    return False


class ProjectRegistry:
    def __init__(self, env: dict | None = None, *, roots: list[Path] | None = None):
        self.env = env
        self.file = atlas_home(env) / "projects.json"
        # Folders in which the browser may add a project (the CLI may add any folder you name).
        self.roots = [Path(r).resolve() for r in (roots or [])]

    @staticmethod
    def roots_from_env(env: dict | None = None) -> list[Path]:
        env = os.environ if env is None else env
        raw = env.get("ATLAS_CODE_ROOTS") or ""
        parts = [p for p in re.split(r"[;\n]" if os.name == "nt" else r"[:;\n]", raw) if p.strip()]
        return [Path(p.strip()).expanduser() for p in parts]

    def _load(self) -> dict[str, Project]:
        try:
            data = json.loads(self.file.read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError, NotADirectoryError):
            return {}
        out: dict[str, Project] = {}
        for row in data.get("projects", []) if isinstance(data, dict) else []:
            try:
                p = Project(**{k: row[k] for k in ("id", "name", "path") if k in row},
                            added=float(row.get("added", 0)), last_opened=float(row.get("last_opened", 0)),
                            pinned=bool(row.get("pinned", False)))
            except (TypeError, KeyError, ValueError):
                continue
            out[p.id] = p
        return out

    def _save(self, projects: dict[str, Project]) -> None:
        rows = [p.to_dict() for p in projects.values()]
        _atomic_write(self.file, json.dumps({"version": 1, "projects": rows}, indent=2))

    def list(self) -> list[Project]:
        rows = list(self._load().values())
        rows.sort(key=lambda p: (not p.pinned, -p.last_opened, p.name.lower()))
        return rows

    def get(self, pid: str) -> Project | None:
        if not _ID.match(pid or ""):
            return None
        return self._load().get(pid)

    def add(self, path: str | Path, name: str | None = None, *, from_browser: bool = False) -> Project:
        p = Path(path).expanduser()
        if not p.is_absolute():
            raise ValueError("give the full path of the project folder")
        p = p.resolve()
        if not p.is_dir():
            raise ValueError(f"{p} is not a folder")
        if p == Path(p.anchor) or p == Path.home().resolve():
            raise ValueError("choose a project folder, not a whole drive or your home folder")
        if from_browser and not _within(p, self.roots):
            raise PermissionError("this folder is outside the folders the server allows (ATLAS_CODE_ROOTS)")
        pid = project_id(p)
        with _file_lock(self.file.with_suffix(".lock")):
            projects = self._load()
            proj = projects.get(pid) or Project(pid, (name or p.name).strip()[:80] or p.name, str(p))
            if name:
                proj.name = name.strip()[:80]
            projects[pid] = proj
            self._save(projects)
        home = project_home(p, self.env)
        (home / "sessions").mkdir(parents=True, exist_ok=True)
        _atomic_write(home / "project.json", json.dumps({"id": pid, "name": proj.name, "path": str(p)}, indent=2))
        return proj

    def update(self, pid: str, *, name: str | None = None, pinned: bool | None = None, touch: bool = False) -> Project:
        with _file_lock(self.file.with_suffix(".lock")):
            projects = self._load()
            proj = projects.get(pid)
            if proj is None:
                raise KeyError(pid)
            if name is not None and name.strip():
                proj.name = name.strip()[:80]
            if pinned is not None:
                proj.pinned = pinned
            if touch:
                proj.last_opened = time.time()
            self._save(projects)
            return proj

    def remove(self, pid: str) -> bool:
        """Forget a project. Its folder and its history are left on disk."""
        with _file_lock(self.file.with_suffix(".lock")):
            projects = self._load()
            if projects.pop(pid, None) is None:
                return False
            self._save(projects)
            return True
