"""Project memory: instruction files loaded into the system prompt at the start of a session.

Read in this order (all that exist): $ATLAS_HOME/ATLAS.md (yours, every project), then in the
workspace ATLAS.md, CLAUDE.md, AGENTS.md and ATLAS.local.md. `/init` writes a starter ATLAS.md.
"""
from __future__ import annotations

from pathlib import Path

from .settings import atlas_home

MEMORY_FILES = ("ATLAS.md", "CLAUDE.md", "AGENTS.md", "ATLAS.local.md")
MAX_CHARS_PER_FILE = 20_000


def load_memory(workspace: Path, env: dict | None = None) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    candidates = [atlas_home(env) / "ATLAS.md"] + [workspace / n for n in MEMORY_FILES]
    for p in candidates:
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except (FileNotFoundError, IsADirectoryError, PermissionError, NotADirectoryError):
            continue
        if text.strip():
            label = "~/.atlas/ATLAS.md" if p.parent != workspace else p.name
            if len(text) > MAX_CHARS_PER_FILE:
                text = text[:MAX_CHARS_PER_FILE] + "\n... (cut)"
            found.append((label, text))
    return found


INIT_TEMPLATE = """# {name}: notes for Atlas Code

Atlas Code reads this file at the start of every session. Keep it short and true.

## Build and test
{commands}

## Layout
{layout}

## Rules
- Never push. Never commit unless asked.
- Never write a secret into a file; secrets come from environment variables.
- Run the tests before saying work is done, and give the exact counts.
"""


def init_memory(workspace: Path) -> Path:
    """Write a starter ATLAS.md from what the folder holds. Never overwrites."""
    target = workspace / "ATLAS.md"
    if target.exists():
        raise FileExistsError("ATLAS.md already exists")
    cmds = []
    if (workspace / "package.json").exists():
        cmds += ["- `npm install`", "- `npm test`", "- `npm run build`"]
    if (workspace / "pyproject.toml").exists() or (workspace / "requirements.txt").exists() or any(workspace.glob("*/requirements*.txt")):
        cmds += ["- `python -m pytest -q`"]
    if any(workspace.glob("*.sln")) or any(workspace.glob("*/*.sln")):
        cmds += ["- `dotnet test`"]
    if (workspace / "Cargo.toml").exists():
        cmds += ["- `cargo test`"]
    if (workspace / "go.mod").exists():
        cmds += ["- `go test ./...`"]
    dirs = sorted(p.name + "/" for p in workspace.iterdir() if p.is_dir() and not p.name.startswith("."))[:20]
    target.write_text(INIT_TEMPLATE.format(
        name=workspace.name,
        commands="\n".join(cmds) or "- (add the commands here)",
        layout="\n".join(f"- `{d}`" for d in dirs) or "- (describe the folders here)",
    ), encoding="utf-8")
    return target
