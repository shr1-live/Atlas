"""The only tools a model can use. Code-defined and sandboxed to the clone folder."""
from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Callable

from .security import MAX_WRITE_BYTES, ValidationError, cap, is_risky_path, is_secret_path, redact, safe_path

SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", "dist", "build", ".next", "target", "bin", "obj", ".idea"}
TOOL_RESULT_CAP = 8000

TOOL_SPECS = [
    {"name": "list_tree", "description": "List files and folders under a folder (default repo root). Skips .git and build folders.",
     "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "depth": {"type": "integer"}}}},
    {"name": "search", "description": "Regex search over text files. Returns path:line:text, max 60 hits.",
     "parameters": {"type": "object", "properties": {"pattern": {"type": "string"}, "path": {"type": "string"}}, "required": ["pattern"]}},
    {"name": "read_file", "description": "Read a text file, optionally a 1-based inclusive line range (max 300 lines per call).",
     "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "start": {"type": "integer"}, "end": {"type": "integer"}}, "required": ["path"]}},
    {"name": "write_file", "description": "Create or overwrite a whole text file (max 200 KB).",
     "parameters": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}}, "required": ["path", "content"]}},
    {"name": "run_tests", "description": "Run the repository's own test command (detected by the program, not chosen by you).",
     "parameters": {"type": "object", "properties": {}}},
]


class Toolbox:
    def __init__(self, root: Path, emit: Callable[[str, dict], None], run_tests: Callable[[], dict]):
        self.root = root
        self.emit = emit
        self._run_tests = run_tests
        self.written: set[str] = set()

    def call(self, name: str, args: dict) -> str:
        if not isinstance(args, dict):
            return "ERROR: arguments must be an object"
        try:
            fn = {"list_tree": self.list_tree, "search": self.search, "read_file": self.read_file,
                  "write_file": self.write_file, "run_tests": self.run_tests}.get(name)
            if fn is None:
                return f"ERROR: unknown tool {name!r}. Available: list_tree, search, read_file, write_file, run_tests"
            return cap(redact(fn(**{k: v for k, v in args.items() if k in ("path", "depth", "pattern", "start", "end", "content")})), TOOL_RESULT_CAP)
        except ValidationError as e:
            return f"ERROR: {e.message}"
        except TypeError as e:
            return f"ERROR: bad arguments ({e})"
        except OSError as e:
            return f"ERROR: {type(e).__name__}"

    def list_tree(self, path: str = ".", depth: int = 3) -> str:
        base = self.root if path in (".", "", "/") else safe_path(self.root, path)
        if not base.is_dir():
            return "ERROR: not a folder"
        depth = max(1, min(int(depth), 6))
        lines: list[str] = []
        root_real = Path(os.path.realpath(self.root))

        def walk(d: Path, level: int) -> None:
            if len(lines) >= 400:
                return
            try:
                entries = sorted(d.iterdir(), key=lambda p: (p.is_file(), p.name.lower()))
            except OSError:
                return
            for e in entries:
                if e.name in SKIP_DIRS or e.is_symlink():
                    continue
                rel = Path(os.path.realpath(e)).relative_to(root_real).as_posix()
                lines.append(rel + ("/" if e.is_dir() else ""))
                if len(lines) >= 400:
                    lines.append("...[tree truncated at 400 entries]")
                    return
                if e.is_dir() and level < depth:
                    walk(e, level + 1)

        walk(base, 1)
        return "\n".join(lines) or "(empty)"

    def search(self, pattern: str, path: str = ".") -> str:
        if not isinstance(pattern, str) or not pattern or len(pattern) > 200:
            return "ERROR: pattern must be 1-200 characters"
        try:
            rx = re.compile(pattern)
        except re.error as e:
            return f"ERROR: bad regex ({e})"
        base = self.root if path in (".", "", "/") else safe_path(self.root, path)
        root_real = Path(os.path.realpath(self.root))
        hits: list[str] = []
        deadline = time.monotonic() + 8
        files = [base] if base.is_file() else self._iter_files(base)
        for f in files:
            if len(hits) >= 60 or time.monotonic() > deadline:
                break
            try:
                if f.stat().st_size > 1_000_000 or is_secret_path(f.name):
                    continue
                with open(f, "r", encoding="utf-8", errors="strict") as fh:
                    for i, line in enumerate(fh, 1):
                        if rx.search(line[:500]):
                            rel = Path(os.path.realpath(f)).relative_to(root_real).as_posix()
                            hits.append(f"{rel}:{i}:{line.rstrip()[:200]}")
                            if len(hits) >= 60:
                                break
            except (UnicodeDecodeError, OSError):
                continue
        return "\n".join(hits) or "(no matches)"

    def _iter_files(self, base: Path):
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS and not os.path.islink(os.path.join(dirpath, d))]
            for fn in sorted(filenames):
                p = Path(dirpath) / fn
                if not p.is_symlink():
                    yield p

    def read_file(self, path: str, start: int = 1, end: int | None = None) -> str:
        p = safe_path(self.root, path)
        if not p.is_file():
            return "ERROR: not a file"
        if p.stat().st_size > 2_000_000:
            return "ERROR: file too large to read whole; use search"
        data = p.read_bytes()
        if b"\x00" in data[:4096]:
            return "ERROR: binary file"
        lines = data.decode("utf-8", "replace").splitlines()
        start = max(1, int(start or 1))
        end = min(int(end) if end else start + 299, start + 299, len(lines))
        self.emit("file", {"path": path, "action": "read"})
        body = "\n".join(f"{n}: {lines[n - 1]}" for n in range(start, end + 1))
        return f"[{path} lines {start}-{end} of {len(lines)}]\n{body}"

    def write_file(self, path: str, content: str) -> str:
        if not isinstance(content, str):
            return "ERROR: content must be a string"
        if "\x00" in content:
            return "ERROR: binary content refused"
        if len(content.encode("utf-8")) > MAX_WRITE_BYTES:
            return "ERROR: file larger than 200 KB refused"
        refuse = (f"ERROR: you may not edit {path}: it chooses what the tests or the build run. "
                  "Change source files only; a person edits build and test configuration.")
        if is_risky_path(path):
            return refuse
        p = safe_path(self.root, path, for_write=True)
        if is_risky_path(p.relative_to(Path(os.path.realpath(self.root))).as_posix()):
            return refuse
        if p.exists() and not p.is_file():
            return "ERROR: target is not a file"
        if p.exists() and b"\x00" in p.read_bytes()[:4096]:
            return "ERROR: refusing to overwrite a binary file"
        p.parent.mkdir(parents=True, exist_ok=True)
        # re-check after mkdir: parents must still resolve inside the root
        safe_path(self.root, path, for_write=True)
        with open(p, "w", encoding="utf-8", newline="") as fh:
            fh.write(content)
        self.written.add(path.replace("\\", "/"))
        self.emit("file", {"path": path, "action": "write"})
        return f"OK: wrote {len(content)} chars to {path}"

    def run_tests(self) -> str:
        r = self._run_tests()
        return f"command: {r['command']}\npassed: {r['passed']}\n{r['output_tail']}"
