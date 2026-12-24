"""PreToolUse hook for the `claude` command that Atlas Fixer starts: the Atlas Code safety rules, applied to Claude.

Claude Code calls this script before every tool call and sends JSON on stdin ({"tool_name", "tool_input", "cwd"}).
Exit 0 lets the call through; exit 2 blocks it and stderr goes back to Claude as the reason.
Any fault in this script blocks too (fail closed): for Claude Code a crashing hook would otherwise let the call run.
Pure standard library, so it runs with the same Python as the Fixer.
"""
from __future__ import annotations

import fnmatch
import json
import os
import re
import sys
from urllib.parse import urlsplit

NEVER_WRITE_DIRS = (".git", ".github", ".githooks", ".claude")
NEVER_WRITE_FILES = ("evals/baseline.json",)
NEVER_WRITE_GLOBS = (".atlas/settings*.json", ".env", ".env.*")
NEVER_READ_GLOBS = (".env", ".env.*", "*.pem", "*.key", "id_rsa*", "id_ed25519*", ".npmrc", ".pypirc")
ENV_EXAMPLES = (".env.example", ".env.sample", ".env.template")
BLOCKED_COMMANDS = (r"\bgit\b[^\n;&|]*\bpush\b", r"\bsudo\b", r"\brm\b[^\n;&|]*\s-\S*[rR]\S*[^\n;&|]*\s[\x22\x27]?(/|~|\$HOME|\$\{HOME\})\S*", r"--no-preserve-root", r"/access-requests/[^/\s]+/(approve|reject)", r"\b(curl|wget)\b[^\n;&|]*\|\s*(ba)?sh\b")
DOC_HOSTS = ("docs.python.org", "developer.mozilla.org", "react.dev", "learn.microsoft.com", "nodejs.org", "www.typescriptlang.org", "www.postgresql.org", "registry.npmjs.org", "pypi.org",
             "docs.github.com", "supabase.com", "vercel.com", "render.com", "fastapi.tiangolo.com", "docs.pydantic.dev", "vite.dev", "vitest.dev", "reactrouter.com", "tailwindcss.com", "nextjs.org",
             "vuejs.org", "angular.dev", "svelte.dev", "docs.djangoproject.com", "flask.palletsprojects.com", "docs.sqlalchemy.org", "docs.pytest.org", "numpy.org", "pandas.pydata.org", "go.dev", "pkg.go.dev",
             "docs.rs", "doc.rust-lang.org", "kotlinlang.org", "docs.oracle.com", "docs.spring.io", "www.php.net", "laravel.com", "docs.docker.com", "kubernetes.io", "playwright.dev", "jestjs.io", "eslint.org",
             "docs.npmjs.com", "api.nuget.org", "www.nuget.org", "code.claude.com", "platform.claude.com", "docs.claude.com", "ai.google.dev", "redis.io", "www.mongodb.com", "dev.mysql.com", "sqlite.org")
_KEY_STARTS = re.compile(r"(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{10}|github_pat_|sk-[A-Za-z0-9_-]{16}|AIza[A-Za-z0-9_-]{16}|eyJ[A-Za-z0-9_-]{16}|AKIA[A-Z0-9]{12})|-----BEGIN")


def keylike(text: str) -> bool:
    """A known kind of key, or one long piece of letters and digits without words in it. "row-level-security" is words."""
    return bool(_KEY_STARTS.search(text)) or any(len(p) >= 32 and re.search(r"\d", p) and re.search(r"[A-Za-z]", p) or len(p) >= 45 for p in re.split(r"[^A-Za-z0-9+]+", text))


WRITE_TOOLS = {"Edit", "Write", "MultiEdit", "NotebookEdit"}
READ_TOOLS = {"Read", "Grep", "Glob", "NotebookRead"}


def _rel(path: str, cwd: str) -> str | None:
    """The path relative to the workspace, with forward slashes; None when it points outside the workspace."""
    full = os.path.realpath(path if os.path.isabs(path) else os.path.join(cwd, path))
    root = os.path.realpath(cwd)
    rel = os.path.relpath(full, root)
    if rel == ".." or rel.startswith(".." + os.sep) or os.path.isabs(rel):
        return None
    return rel.replace("\\", "/")


def _matches(rel: str, globs: tuple[str, ...]) -> bool:
    name = rel.rsplit("/", 1)[-1]
    return any(fnmatch.fnmatch(rel, g) or fnmatch.fnmatch(name, g) for g in globs)


def _search_scope_unsafe(tool_input: dict, cwd: str) -> bool:
    """Grep over a folder would return lines from .env, keys and similar files, so only a single named file is allowed
    unless the call leaves those files out with a glob filter."""
    raw = tool_input.get("path")
    full = os.path.realpath(raw if raw and os.path.isabs(str(raw)) else os.path.join(cwd, str(raw or ".")))
    if not os.path.isdir(full):
        return False
    return "!" not in str(tool_input.get("glob") or "")


def web_reason(tool: str, tool_input: dict) -> str | None:
    """The internet: a search with a few words, or a page of a known documentation site. The address must be too short and too plain to carry data out."""
    if tool == "WebSearch":
        q = str(tool_input.get("query") or "")
        return "a search is up to 200 letters, without keys or code" if not q or len(q) > 200 or "\n" in q or keylike(q) else None
    url = str(tool_input.get("url") or "")
    try:
        p = urlsplit(url)
        fine = p.scheme in ("https", "http") and p.hostname in DOC_HOSTS and p.port in (None, 443) and not p.username and not p.password
    except ValueError:
        fine = False
    if not fine:
        return "only pages of known documentation sites may be read; use WebSearch for the rest"
    if len(url) > 300 or len(p.query) > 80 or keylike(url):
        return "that address is too long; open the plain page"
    return None


def check(tool: str, tool_input: dict, cwd: str) -> str | None:
    """The reason to block this call, or None to allow it."""
    if tool in WRITE_TOOLS or tool in READ_TOOLS:
        raw = tool_input.get("file_path") or tool_input.get("notebook_path") or tool_input.get("path")
        pat = str(tool_input.get("pattern") or "") if tool == "Glob" else ""
        if pat and (os.path.isabs(pat) or ".." in pat.replace("\\", "/").split("/") or re.match(r"^[A-Za-z]:", pat)):
            return "a Glob pattern must stay inside the project folder"
        if tool == "Grep" and _search_scope_unsafe(tool_input, cwd):
            return "Grep may not search folders that can hold secrets (.env, keys); name the files instead"
        if not raw:
            return None                                   # Glob without a path searches the workspace
        rel = _rel(str(raw), cwd)
        if rel is None:
            return f"{raw} is outside the project folder"
        parts = [x.lower() for x in rel.split("/")]
        if any(re.search(r"~\d", x) for x in parts):
            return f"{rel} uses a short (8.3) name and cannot be checked"
        if tool in WRITE_TOOLS:
            if any(x in NEVER_WRITE_DIRS for x in parts) or rel.lower() in NEVER_WRITE_FILES:
                return f"{rel} must not be changed by the agent (protected path)"
            if _matches(rel, NEVER_WRITE_GLOBS) and rel.rsplit("/", 1)[-1] not in ENV_EXAMPLES:
                return f"{rel} must not be changed by the agent (settings or secrets file)"
        elif _matches(rel, NEVER_READ_GLOBS) and rel.rsplit("/", 1)[-1] not in ENV_EXAMPLES:
            return f"{rel} must not be read by the agent (may hold secrets)"
        return None
    if tool in ("WebFetch", "WebSearch"):
        return web_reason(tool, tool_input)
    if tool == "Bash":
        cmd = str(tool_input.get("command") or "")
        for pat in BLOCKED_COMMANDS:
            if re.search(pat, cmd):
                return "that command is blocked (push, sudo, deleting the root or home folder, approving access requests)"
        return None
    return None


def main() -> int:
    try:
        data = json.loads(sys.stdin.read() or "{}")
        reason = check(str(data.get("tool_name") or ""), data.get("tool_input") or {}, str(data.get("cwd") or os.getcwd()))
    except Exception as e:                                # fail closed
        print(f"Atlas guard could not check this call ({type(e).__name__}); blocked.", file=sys.stderr)
        return 2
    if reason:
        print(f"Atlas guard: {reason}.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
