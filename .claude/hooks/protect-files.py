#!/usr/bin/env python3
"""Claude Code PreToolUse hook: protect governance files (owner unlock, D-098).

Ticket A-101, decisions D-075 and D-098 in docs/plan/00-master-plan.md.

Blocks Write/Edit/MultiEdit/NotebookEdit to .claude/, .githooks/, .github/, evals/baseline.json,
any CODEOWNERS file and docs/AI-USAGE-POLICY.md, unless the owner unlock file
%USERPROFILE%\\.atlas-owner\\unlock exists and is less than 2 hours old.
Writing anything under %USERPROFILE%\\.atlas-owner (the unlock file itself) is ALWAYS blocked:
only the owner creates or deletes it, by hand.

Input: the hook JSON on stdin. Exit 0 = no objection. Exit 2 = block (reason on stderr).
Fails CLOSED (exit 2) on bad input for the tools it guards. Other tools: exit 0.
Python 3.12, standard library only.
"""
from __future__ import annotations

import json
import os
import sys
import time

GUARDED_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
PROTECTED_DIRS = {".claude", ".githooks", ".github"}
PROTECTED_FILES = {"evals/baseline.json", "docs/ai-usage-policy.md"}
PROTECTED_NAMES = {"codeowners"}
UNLOCK_DIR_NAME = ".atlas-owner"
UNLOCK_MAX_AGE_SECONDS = 2 * 60 * 60
CLOCK_SKEW_SECONDS = 300


def block(reason: str) -> None:
    sys.stderr.write(f"BLOCKED by protect-files: {reason}\n")
    sys.exit(2)


def home_dir() -> str:
    return os.environ.get("USERPROFILE") or os.path.expanduser("~")


def unlock_path() -> str:
    return os.path.join(home_dir(), UNLOCK_DIR_NAME, "unlock")


def unlock_is_fresh() -> bool:
    p = unlock_path()
    try:
        if not os.path.isfile(p) or os.path.islink(p):
            return False
        age = time.time() - os.stat(p).st_mtime
    except OSError:
        return False
    # A timestamp far in the future is not trusted (it would never expire).
    return -CLOCK_SKEW_SECONDS <= age < UNLOCK_MAX_AGE_SECONDS


def norm(p: str) -> str:
    return os.path.normcase(os.path.normpath(p))


def resolve(path: str, base: str) -> str:
    p = os.path.expanduser(path.replace("\\", os.sep).replace("/", os.sep))
    if not os.path.isabs(p):
        p = os.path.join(base, p)
    return os.path.abspath(p)


def is_unlock_area(abs_path: str, raw: str) -> bool:
    if UNLOCK_DIR_NAME in raw.lower().replace("\\", "/"):
        return True
    area = norm(os.path.join(home_dir(), UNLOCK_DIR_NAME))
    for cand in {norm(abs_path), norm(os.path.realpath(abs_path))}:
        if cand == area or cand.startswith(area + os.sep):
            return True
    return False


def protected_rel(abs_path: str, root: str) -> str | None:
    """Return the repo-relative path if it is protected under this root, else None."""
    if not root:
        return None
    try:
        rel = os.path.relpath(norm(abs_path), norm(os.path.abspath(root)))
    except ValueError:  # another drive on Windows
        return None
    rel = rel.replace("\\", "/")
    if rel == ".." or rel.startswith("../") or rel == ".":
        return None
    parts = rel.lower().split("/")
    # A worker worktree (.worktrees/<id>/...) has the same layout as the repo.
    if len(parts) > 2 and parts[0] == ".worktrees":
        parts = parts[2:]
    if parts[0] in PROTECTED_DIRS or "/".join(parts) in PROTECTED_FILES or parts[-1] in PROTECTED_NAMES:
        return rel
    return None


def main() -> None:
    try:
        data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    except Exception:
        block("hook error: could not read the hook input as JSON (failing closed).")
    if not isinstance(data, dict) or not isinstance(data.get("tool_name"), str):
        block("hook error: hook input has no tool_name (failing closed).")
    if data["tool_name"] not in GUARDED_TOOLS:
        sys.exit(0)
    ti = data.get("tool_input")
    if not isinstance(ti, dict):
        block("hook error: tool_input is missing or not an object (failing closed).")
    raw = ti.get("file_path") or ti.get("notebook_path")
    if not isinstance(raw, str) or not raw.strip():
        block("hook error: tool_input has no file_path (failing closed).")
    try:
        project = os.environ.get("CLAUDE_PROJECT_DIR", "")
        cwd = data.get("cwd") if isinstance(data.get("cwd"), str) else ""
        base = cwd or project or os.getcwd()
        abs_path = resolve(raw, base)
        if is_unlock_area(abs_path, raw):
            block("the owner unlock folder (%USERPROFILE%\\.atlas-owner) is owner-only. "
                  "Claude may never create, change or delete the unlock file (D-098).")
        hits = [r for r in (protected_rel(abs_path, project), protected_rel(abs_path, base)) if r]
    except SystemExit:
        raise
    except Exception as exc:
        block(f"hook error: {type(exc).__name__}: {exc} (failing closed).")
    if hits and not unlock_is_fresh():
        block(f"'{hits[0]}' is a protected file (.claude/, .githooks/, .github/, evals/baseline.json, "
              "CODEOWNERS, docs/AI-USAGE-POLICY.md). Put the proposed change in the PR description; "
              "the owner applies it, or unlocks for 2 hours (D-098).")
    sys.exit(0)


if __name__ == "__main__":
    main()
