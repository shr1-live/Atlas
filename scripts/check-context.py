#!/usr/bin/env python3
"""Check that paths mentioned in CLAUDE.md and docs/context/*.md exist.

The check scans every CLAUDE.md in the repository and every markdown file in
docs/context/. It extracts path-like references from markdown links and
backtick spans. For each candidate it checks whether the path exists relative
to the markdown file, or relative to the repository root.

Exit 1 when any mentioned path does not exist. Exit 0 when all checks pass.
"""
from __future__ import annotations

import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LINK_RE = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")
CODE_SPAN_RE = re.compile(r"`([^`\n]+)`")
# Likely repo paths: has slash, or has known file extension, or is a known top dir/file.
PATH_EXTS = {
    ".md", ".py", ".ps1", ".json", ".toml", ".txt", ".cs", ".ts", ".tsx", ".js",
    ".yml", ".yaml", ".sln", ".csproj", ".sql", ".html", ".css", ".svg", ".png",
    ".http", ".env", ".example", ".ini", ".cfg", ".lock",
}
TOP_NAMES = {
    "ai", "api", "web", "contracts", "evals", "scripts", "docs", "data",
    "notebooks", "CLAUDE.md", "AGENTS.md", "TASKS.md", "README.md", "SECURITY.md",
    ".env.example", ".env.local", "opencode.json",
}
IGNORE_PREFIXES = ("http://", "https://", "mailto:", "file://")
COMMAND_PREFIXES = (
    "python ", "cd ", "npm ", "dotnet ", "git ", "set ", "powershell ", "pytest ",
    "D:/", "C:/",
)


def iter_target_files(root: Path) -> list[Path]:
    skip = {".git", "node_modules", ".venv", "venv", "bin", "obj", "dist", "__pycache__", ".worktrees"}
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in skip]
        if "CLAUDE.md" in filenames:
            files.append(Path(dirpath) / "CLAUDE.md")
    files = sorted(files)
    context_dir = root / "docs" / "context"
    if context_dir.is_dir():
        files.extend(sorted(context_dir.glob("*.md")))
    # Deduplicate while preserving order.
    seen = set()
    out = []
    for p in files:
        rp = p.resolve()
        if rp not in seen:
            seen.add(rp)
            out.append(p)
    return out


def strip_fences(text: str) -> str:
    """Remove fenced code blocks to avoid matching command examples as paths."""
    out = []
    in_fence = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_fence = not in_fence
            out.append("")
            continue
        out.append("" if in_fence else line)
    return "\n".join(out)


def normalize_candidate(raw: str) -> str | None:
    cand = raw.strip().strip("`'\"")
    if not cand or cand.startswith("#"):
        return None
    low = cand.lower()
    if any(low.startswith(p) for p in IGNORE_PREFIXES):
        return None
    if any(cand.startswith(p) for p in COMMAND_PREFIXES):
        return None
    if " " in cand and "/" not in cand and "\\" not in cand:
        return None
    # Strip markdown anchor and optional title remnants.
    cand = cand.split("#")[0].strip()
    # Strip surrounding punctuation but preserve leading dots in paths like .claude/.
    cand = cand.strip("()[]<>,'\"")
    cand = cand.rstrip(".,;:")
    if not cand:
        return None
    # Ignore wildcards/globs and template placeholders.
    if any(ch in cand for ch in "*?{}<>"):
        return None
    cand = cand.replace("\\", "/")
    while cand.startswith("./"):
        cand = cand[2:]
    if not cand:
        return None
    # Ignore API/HTTP route-like references, not filesystem paths.
    if cand.startswith("/api/") or cand.startswith("/health/") or cand.startswith("/v1/"):
        return None
    if re.match(r"^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+/", cand):
        return None
    name = cand.rstrip("/").split("/")[-1]
    suffix = Path(name).suffix.lower()
    has_sep = "/" in cand
    known_top = cand.split("/")[0] in TOP_NAMES or cand in TOP_NAMES
    looks_like_path = has_sep or suffix in PATH_EXTS or known_top or cand.startswith(".")
    if not looks_like_path:
        return None
    if cand in {"/", "v1"}:
        return None
    return cand


def extract_candidates(text: str) -> list[str]:
    clean = strip_fences(text)
    raw = []
    raw.extend(LINK_RE.findall(clean))
    raw.extend(CODE_SPAN_RE.findall(clean))
    out = []
    seen = set()
    for item in raw:
        cand = normalize_candidate(item)
        if cand and cand not in seen:
            seen.add(cand)
            out.append(cand)
    return out


# Paths mentioned by policy but not present as files/folders in every checkout.
ALLOW_MISSING = {
    ".env.local",          # git-ignored, created locally
    "evals/baseline.json", # owner-locked; may be absent in worktree
    "data/synthetic",      # data root may be created by seed tasks
    "data/synthetic/",     # normalized form
}
PLACEHOLDER_RE = re.compile(r"^ticket/[A-Z]-0xx$")


def exists_for(md_file: Path, cand: str, root: Path) -> bool:
    if cand in ALLOW_MISSING or cand.rstrip("/") in ALLOW_MISSING:
        return True
    if PLACEHOLDER_RE.match(cand):
        return True
    p = Path(cand)
    candidates = []
    if p.is_absolute():
        candidates.append(p)
    else:
        candidates.append((md_file.parent / p).resolve())
        candidates.append((root / p).resolve())
    for c in candidates:
        try:
            if c.exists():
                return True
        except OSError:
            continue
    # Fallback: references written relative to a subproject CLAUDE.md. Search only the files git knows
    # (tracked plus untracked, minus ignored), so node_modules and build folders are never walked.
    norm = cand.strip("/")
    for f in _repo_files(root):
        if f == norm or f.endswith("/" + norm) or f.startswith(norm + "/") or ("/" + norm + "/") in f:
            return True
        if "/" not in norm and f.rsplit("/", 1)[-1] == norm:
            return True
    return False


_FILES_CACHE: dict[str, list[str]] = {}


def _repo_files(root: Path) -> list[str]:
    key = str(root)
    if key not in _FILES_CACHE:
        import subprocess
        try:
            out = subprocess.run(
                ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
                cwd=root, capture_output=True, text=True, timeout=30, check=True,
            ).stdout
            _FILES_CACHE[key] = [line.strip() for line in out.splitlines() if line.strip()]
        except (OSError, subprocess.SubprocessError):
            _FILES_CACHE[key] = []
    return _FILES_CACHE[key]


def check_file(md_file: Path, root: Path) -> list[str]:
    text = md_file.read_text(encoding="utf-8")
    errors = []
    for cand in extract_candidates(text):
        if not exists_for(md_file, cand, root):
            rel = md_file.relative_to(root).as_posix()
            errors.append(f"{rel}: missing path: {cand}")
    return errors


def main(argv: list[str] | None = None) -> int:
    args = argv if argv is not None else sys.argv[1:]
    root = Path(args[0]).resolve() if args else ROOT
    files = iter_target_files(root)
    if not files:
        print("FAIL context-paths")
        print("  - no CLAUDE.md or docs/context/*.md files found")
        return 1
    errors = []
    for f in files:
        errors.extend(check_file(f, root))
    if errors:
        print("FAIL context-paths")
        for e in errors:
            print("  - " + e)
        return 1
    print(f"PASS context-paths ({len(files)} files checked)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
