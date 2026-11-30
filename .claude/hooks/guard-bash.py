#!/usr/bin/env python3
"""Claude Code PreToolUse hook: block dangerous shell commands.

Ticket A-101, decisions D-075 and D-098 in docs/plan/00-master-plan.md.
A second line behind the deny list in .claude/settings.json (deny patterns can be dodged
with odd spacing, '&&' chains or 'git -c').

Blocks: force push; any push to main or develop; 'git config'; '--no-verify' (and
'git commit -n'); 'git -c core.hooksPath=...'; 'rm -r' on /, ~ or the repo root; any command
that names ATLAS_OWNER_OVERRIDE or the owner unlock path (.atlas-owner); curl/wget piped to a shell.

Input: the hook JSON on stdin. Exit 0 = no objection. Exit 2 = block (reason on stderr).
Fails CLOSED (exit 2) on bad input for the tools it guards. Other tools: exit 0.
Python 3.12, standard library only.
"""
from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys

GUARDED_TOOLS = {"Bash", "PowerShell"}
PROTECTED_BRANCHES = {"main", "develop"}
SEPARATORS = {";", "&", "&&", "|", "||", "(", ")", "|&", ";;", "\n"}
SHELLS = {"sh", "bash", "zsh", "dash", "ksh", "pwsh", "powershell", "cmd"}
MAX_DEPTH = 4

DOWNLOAD_TO_SHELL = [
    # curl ... | sh   /   wget -qO- ... | sudo bash   /   iwr ... | iex
    re.compile(
        r"(?i)\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]*?\|\s*"
        r"(?:sudo\s+)?(?:env\s+)?(?:\S*/)?(?:ba|z|da|k)?sh\b"
    ),
    re.compile(
        r"(?i)\b(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n]*?\|\s*"
        r"(?:sudo\s+)?(?:python3?|pwsh|powershell|iex|invoke-expression|node|perl|ruby)\b"
    ),
    # bash <(curl ...)   /   sh -c "$(curl ...)"
    re.compile(r"(?i)\b(?:ba|z|da|k)?sh\b[^\n]*?<\(\s*(?:curl|wget)\b"),
    re.compile(r"(?i)\b(?:ba|z|da|k)?sh\b[^\n]*?\$\(\s*(?:curl|wget)\b"),
]


class Blocked(Exception):
    pass


def deny(reason: str) -> None:
    raise Blocked(reason)


def tokenize(cmd: str) -> list[str]:
    """Split a command into tokens; separators (; && | ( ) newline) are their own tokens."""
    text = cmd.replace("`", " ; ").replace("\r", "")
    text = text.replace("\n", " ; ")
    # Drop redirections (2>&1, >>, <) so they are not read as push refspecs.
    text = re.sub(r"\d*(?:>>|>|<)&?\d*", " ", text)
    try:
        lex = shlex.shlex(text, posix=True, punctuation_chars=";&|()")
        lex.whitespace_split = True
        lex.commenters = ""
        return list(lex)
    except ValueError:
        # Unbalanced quotes (e.g. a heredoc with "don't"). Fall back to a rough split;
        # every check below still runs on the rough tokens.
        rough = re.sub(r"(&&|\|\||[;&|()])", r" \1 ", text)
        return [t.strip("\"'") for t in rough.split()]


def segments(tokens: list[str]) -> list[list[str]]:
    out: list[list[str]] = [[]]
    for t in tokens:
        if t in SEPARATORS or (t and set(t) <= set(";&|()")):
            out.append([])
        else:
            out[-1].append(t)
    return [s for s in out if s]


def base(tok: str) -> str:
    b = tok.replace("\\", "/").rsplit("/", 1)[-1].lower()
    return b[:-4] if b.endswith(".exe") else b


def current_branch(cwd: str) -> str | None:
    try:
        r = subprocess.run(
            ["git", "symbolic-ref", "--short", "-q", "HEAD"],
            cwd=cwd or None, capture_output=True, text=True, timeout=10,
        )
        name = r.stdout.strip()
        return name if r.returncode == 0 and name else None
    except Exception:
        return None


def ref_target(spec: str) -> str:
    dst = spec.lstrip("+")
    if ":" in dst:
        dst = dst.split(":", 1)[1]
    if dst.startswith("refs/heads/"):
        dst = dst[len("refs/heads/"):]
    return dst


COMMIT_VALUE_OPTS = {
    "-m", "-F", "-c", "-C", "-t", "-S", "--message", "--file", "--author", "--date", "--template",
    "--reuse-message", "--reedit-message", "--fixup", "--squash", "--trailer", "--cleanup", "--gpg-sign",
}
PUSH_VALUE_OPTS = {"-o", "--push-option", "--repo", "--receive-pack", "--exec"}


def skip_global_opts(args: list[str], cwd: str) -> tuple[int, str]:
    """Skip 'git -c x=y -C dir --no-pager ...'. Returns (index of subcommand, cwd)."""
    i = 0
    while i < len(args) and args[i].startswith("-"):
        opt = args[i]
        if "hookspath" in opt.lower():
            deny("Changing core.hooksPath turns off the git hooks. Hooks must run.")
        if opt == "-c" and i + 1 < len(args):
            if "hookspath" in args[i + 1].lower():
                deny("'git -c core.hooksPath=...' turns off the git hooks. Hooks must run.")
            i += 2
        elif opt == "-C" and i + 1 < len(args):
            cwd = args[i + 1] if os.path.isabs(args[i + 1]) else os.path.join(cwd or ".", args[i + 1])
            i += 2
        elif opt in ("--git-dir", "--work-tree", "--namespace") and i + 1 < len(args):
            i += 2
        else:
            i += 1
    return i, cwd


def check_commit(rest: list[str]) -> None:
    j = 0
    while j < len(rest):
        t = rest[j]
        if t in COMMIT_VALUE_OPTS:
            j += 2
            continue
        if t.startswith("-") and not t.startswith("--") and len(t) > 1:
            for k, ch in enumerate(t[1:]):
                if ch == "n":
                    deny("'git commit -n' skips the commit hooks. Hooks must run.")
                if ch in "mFcCtS":
                    j += 1 if k == len(t) - 2 else 0  # the value is the next token
                    break
        j += 1


def push_positionals(rest: list[str]) -> list[str]:
    """Return the positional args of 'git push'; deny force options on the way."""
    positional: list[str] = []
    j = 0
    while j < len(rest):
        t, low = rest[j], rest[j].lower()
        if low in ("--force", "--mirror", "--force-if-includes") or low.startswith("--force-with-lease"):
            deny("Force push is not allowed. Push a new commit instead.")
        if low in ("--all", "--branches"):
            deny("'git push --all' would push main and develop. Push only your ticket branch.")
        if low in PUSH_VALUE_OPTS:
            j += 2
            continue
        if t.startswith("-") and not t.startswith("--") and len(t) > 1 and "f" in t[1:]:
            deny("Force push (-f) is not allowed. Push a new commit instead.")
        if not t.startswith("-"):
            positional.append(t)
        j += 1
    return positional


def check_push(rest: list[str], cwd: str) -> None:
    refspecs = push_positionals(rest)[1:]
    for spec in refspecs:
        if spec.startswith("+"):
            deny(f"'{spec}' is a force push refspec. Force push is not allowed.")
        dst = ref_target(spec)
        if dst.lower() == "head":
            dst = current_branch(cwd) or ""
            if not dst:
                deny("Could not tell which branch HEAD is. Push with an explicit branch name.")
        if dst.lower() in PROTECTED_BRANCHES:
            deny(f"Pushing to '{dst}' is owner-only. Push your ticket branch and open a PR.")
    if not refspecs:
        branch = current_branch(cwd)
        if branch is None:
            deny("A push with no branch name, and the current branch is unknown. "
                 "Name the branch: git push -u origin <ticket-branch>.")
        if branch.lower() in PROTECTED_BRANCHES:
            deny(f"You are on '{branch}'. Pushing to it is owner-only.")


def check_git(args: list[str], cwd: str) -> None:
    """args = tokens after 'git'."""
    i, cwd = skip_global_opts(args, cwd)
    if i >= len(args):
        return
    sub, rest = args[i].lower(), args[i + 1:]
    if sub == "config":
        deny("'git config' is owner-only (the owner sets core.hooksPath and identity by hand).")
    if sub == "commit":
        check_commit(rest)
    if sub == "push":
        check_push(rest, cwd)


def is_root_target(target: str, roots: list[str]) -> bool:
    t = target.strip().strip("\"'")
    t = re.sub(r"[/\\]\*?$", "", t) if len(t) > 1 else t
    t = t.rstrip("/\\") or "/"
    low = t.lower()
    if low in {"/", "~", ".", "..", "*", "/*", "~/*", "$home", "${home}", "$userprofile",
               "${userprofile}", "%userprofile%", "$env:userprofile", "$claude_project_dir",
               "${claude_project_dir}", "$pwd", "${pwd}", "$(pwd)"}:
        return True
    if re.fullmatch(r"[a-z]:", low) or re.fullmatch(r"/[a-z]", low) or re.fullmatch(r"/mnt/[a-z]", low):
        return True  # a drive root: C:  /c  /mnt/c
    if os.path.isabs(t) or t.startswith("~"):
        norm = os.path.normcase(os.path.normpath(os.path.expanduser(t)))
        for r in roots:
            if r and norm == os.path.normcase(os.path.normpath(r)):
                return True
    return False


def check_rm(args: list[str], roots: list[str]) -> None:
    recursive = False
    targets: list[str] = []
    end_opts = False
    for t in args:
        if not end_opts and t == "--":
            end_opts = True
            continue
        if not end_opts and t.startswith("--"):
            if t in ("--recursive",):
                recursive = True
            continue
        if not end_opts and t.startswith("-") and len(t) > 1:
            if "r" in t.lower():
                recursive = True
            continue
        targets.append(t)
    if recursive:
        for t in targets:
            if is_root_target(t, roots):
                deny(f"'rm -r {t}' would delete the filesystem root, the home folder or the repo. Not allowed.")


def check_segment(seg: list[str], cwd: str, roots: list[str], depth: int) -> None:
    # Skip leading env assignments and wrappers: VAR=1 sudo env nice git ...
    i = 0
    while i < len(seg) and (re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=.*", seg[i]) or
                            base(seg[i]) in ("sudo", "env", "nice", "time", "command", "exec", "nohup", "xargs")):
        i += 1
    if i >= len(seg):
        return
    prog, args = base(seg[i]), seg[i + 1:]
    if prog == "git":
        check_git(args, cwd)
    elif prog == "rm":
        check_rm(args, roots)
    # Nested commands: bash -c "...", eval "...", pwsh -Command "...", cmd /c "..."
    if depth < MAX_DEPTH and (prog in SHELLS or prog == "eval"):
        for j, a in enumerate(args):
            prev = args[j - 1].lower() if j > 0 else ""
            if prog == "eval" or prev in ("-c", "-command", "/c", "/k", "-lc", "-ic"):
                check_command(a, cwd, roots, depth + 1)


def check_command(cmd: str, cwd: str, roots: list[str], depth: int = 0) -> None:
    low = cmd.lower()
    # D-098: the override variable is gone and the unlock file is owner-only.
    if "atlas_owner_override" in low:
        deny("Commands that name ATLAS_OWNER_OVERRIDE are blocked (D-098). Only the owner unlocks.")
    if ".atlas-owner" in low:
        deny("Commands that name the owner unlock path (.atlas-owner) are blocked (D-098). "
             "Only the owner creates or deletes it, by hand.")
    if "--no-verify" in low:
        deny("'--no-verify' skips the git hooks. Hooks must run.")
    for rx in DOWNLOAD_TO_SHELL:
        if rx.search(cmd):
            deny("Piping a download into a shell is not allowed. Download, read, then run.")
    for seg in segments(tokenize(cmd)):
        check_segment(seg, cwd, roots, depth)


def main() -> None:
    try:
        data = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    except Exception:
        sys.stderr.write("BLOCKED by guard-bash: hook error: could not read the hook input as JSON (failing closed).\n")
        sys.exit(2)
    if not isinstance(data, dict) or not isinstance(data.get("tool_name"), str):
        sys.stderr.write("BLOCKED by guard-bash: hook error: hook input has no tool_name (failing closed).\n")
        sys.exit(2)
    if data["tool_name"] not in GUARDED_TOOLS:
        sys.exit(0)
    ti = data.get("tool_input")
    cmd = ti.get("command") if isinstance(ti, dict) else None
    if not isinstance(cmd, str):
        sys.stderr.write("BLOCKED by guard-bash: hook error: tool_input.command is missing (failing closed).\n")
        sys.exit(2)
    cwd = data.get("cwd") if isinstance(data.get("cwd"), str) else ""
    project = os.environ.get("CLAUDE_PROJECT_DIR", "")
    cwd = cwd or project or os.getcwd()
    roots = [project, cwd, os.path.expanduser("~"), os.environ.get("USERPROFILE", "")]
    try:
        check_command(cmd, cwd, roots)
    except Blocked as b:
        sys.stderr.write(f"BLOCKED by guard-bash: {b}\n")
        sys.exit(2)
    except Exception as exc:
        sys.stderr.write(f"BLOCKED by guard-bash: hook error: {type(exc).__name__}: {exc} (failing closed).\n")
        sys.exit(2)
    sys.exit(0)


if __name__ == "__main__":
    main()
