#!/usr/bin/env python3
"""Count characters and estimate tokens of the context files.

Files: every CLAUDE.md in the repository and every markdown file in
docs/context/. Tokens are an ESTIMATE: characters divided by 4 (rounded up).
This is not a real tokenizer count. Prints a markdown table.

Usage: python scripts/context_size.py
"""
from __future__ import annotations

import math
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {"node_modules", ".git", ".venv", "bin", "obj", "dist", ".worktrees"}


def context_files() -> list[Path]:
    found = []
    for p in ROOT.rglob("CLAUDE.md"):
        rel = p.relative_to(ROOT)
        if SKIP_DIRS.intersection(rel.parts):
            continue
        found.append(p)
    found.extend((ROOT / "docs" / "context").glob("*.md"))
    return sorted(set(found))


def measure(path: Path) -> tuple[int, int, int]:
    text = path.read_text(encoding="utf-8")
    chars = len(text)
    lines = text.count("\n") + (0 if text.endswith("\n") or not text else 1)
    return lines, chars, math.ceil(chars / 4)


def main() -> int:
    rows = [(p.relative_to(ROOT).as_posix(), *measure(p)) for p in context_files()]
    print("| File | Lines | Chars | Est. tokens (chars/4) |")
    print("|---|---|---|---|")
    for name, lines, chars, tokens in rows:
        print(f"| `{name}` | {lines} | {chars} | {tokens} |")
    print(f"| **Total ({len(rows)} files)** | {sum(r[1] for r in rows)} | "
          f"{sum(r[2] for r in rows)} | {sum(r[3] for r in rows)} |")
    print("\nTokens are an estimate (chars / 4), not a tokenizer count.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
