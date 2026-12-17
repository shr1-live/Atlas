"""Permission checks for tool calls.

Rule syntax (same idea as Claude Code):
    "Read"                    every call of the tool
    "Bash(npm test)"          exactly this command
    "Bash(npm run:*)"         any command that starts with "npm run"
    "Edit(src/**)"            file tools: a glob on the path relative to the workspace
    "WebFetch(domain:example.com)"

Order of the check (first match wins):
    1. deny rules and protected paths          -> deny
    2. plan mode and a tool that changes things -> deny (plan mode only reads)
    3. ask rules                               -> ask (even in auto mode)
    4. allow rules (incl. "always" answers)    -> allow
    5. read-only tool                          -> allow
    6. auto mode                               -> allow
    7. acceptEdits mode and a file-edit tool    -> allow
    8. otherwise                               -> ask
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from urllib.parse import urlparse

from .settings import ENV_EXAMPLE_OK, MODES, Settings

EDIT_TOOLS = {"Write", "Edit", "MultiEdit", "NotebookEdit"}
FILE_TOOLS = EDIT_TOOLS | {"Read", "Glob", "Grep", "LS"}

_RULE = re.compile(r"^(?P<tool>[A-Za-z_][A-Za-z0-9_]*)(?:\((?P<spec>.*)\))?$")


@lru_cache(maxsize=512)
def glob_to_regex(pattern: str) -> re.Pattern:
    """Glob with ** support. Paths always use '/'."""
    p = pattern.replace("\\", "/")
    if p.startswith("./"):
        p = p[2:]
    i, out = 0, []
    while i < len(p):
        if p.startswith("**/", i):
            out.append("(?:.*/)?")
            i += 3
        elif p.startswith("**", i):
            out.append(".*")
            i += 2
        elif p[i] == "*":
            out.append("[^/]*")
            i += 1
        elif p[i] == "?":
            out.append("[^/]")
            i += 1
        else:
            out.append(re.escape(p[i]))
            i += 1
    return re.compile("^" + "".join(out) + "$")


def glob_match(path: str, pattern: str) -> bool:
    path = path.replace("\\", "/")
    if path.startswith("./"):
        path = path[2:]
    return bool(glob_to_regex(pattern).match(path))


@dataclass(frozen=True)
class Rule:
    tool: str
    spec: str | None

    @classmethod
    def parse(cls, text: str) -> "Rule | None":
        m = _RULE.match(text.strip())
        if not m:
            return None
        return cls(m.group("tool"), m.group("spec"))

    def matches(self, tool: str, key: str | None) -> bool:
        if self.tool != tool:
            return False
        if self.spec is None or self.spec in ("", "*"):
            return True
        if key is None:
            return False
        spec = self.spec
        if tool == "Bash":
            cmd = " ".join(key.split())
            if spec.endswith(":*"):
                prefix = " ".join(spec[:-2].split())
                return cmd == prefix or cmd.startswith(prefix + " ")
            return cmd == " ".join(spec.split())
        if tool == "WebFetch" and spec.startswith("domain:"):
            host = (urlparse(key).hostname or "").lower()
            dom = spec[len("domain:"):].lower()
            return host == dom or host.endswith("." + dom)
        if tool in FILE_TOOLS:
            return glob_match(key, spec)
        return key == spec


def _rules(texts: list[str]) -> list[Rule]:
    return [r for r in (Rule.parse(t) for t in texts) if r is not None]


_SUBST = re.compile(r"\$\(|`|<\(|>\(")
_GIT_GLOBAL = re.compile(r"^git\s+(?:(?:-C|-c|--git-dir|--work-tree|--namespace)\s+\S+\s+|--\S+\s+|-[pP]\s+)+")


def _inner_commands(cmd: str) -> list[str]:
    """Text inside $( ), backticks, <( ) and >( ), so deny rules also see it."""
    found = re.findall(r"\$\(([^()]*)\)|`([^`]*)`|[<>]\(([^()]*)\)", cmd)
    return [x for grp in found for x in grp if x.strip()]


def _split_commands(cmd: str) -> list[str]:
    """Split a shell line on && || ; | & and newlines so 'ls && git push' is checked part by part.
    Commands inside $( ) and backticks are added, and `git -C dir push` is also checked as `git push`."""
    pieces = [cmd] + _inner_commands(cmd)
    parts: list[str] = []
    for piece in pieces:
        parts += re.split(r"\|\||&&|;|\|&?|&|\n", piece)
    out: list[str] = []
    for p in (x.strip().strip("()`").strip() for x in parts):
        if not p:
            continue
        out.append(p)
        norm = _GIT_GLOBAL.sub("git ", p)
        if norm != p:
            out.append(norm)
    return out


def has_substitution(cmd: str) -> bool:
    return bool(_SUBST.search(cmd or ""))


@dataclass
class Decision:
    behavior: str  # allow | deny | ask
    reason: str = ""


class PermissionPolicy:
    def __init__(self, settings: Settings, mode: str | None = None):
        self.settings = settings
        self.mode = mode if mode in MODES else settings.default_mode
        self.session_allow: list[str] = []  # "always allow" answers for this session

    def set_mode(self, mode: str) -> None:
        if mode not in MODES:
            raise ValueError(f"unknown mode {mode!r}; use one of {', '.join(MODES)}")
        self.mode = mode

    def remember(self, rule: str) -> None:
        if rule not in self.session_allow:
            self.session_allow.append(rule)

    def is_protected_write(self, rel_path: str) -> bool:
        return any(glob_match(rel_path, g) for g in self.settings.protected_write) and not any(
            glob_match(rel_path, g) for g in ENV_EXAMPLE_OK)

    def is_secret_read(self, rel_path: str) -> bool:
        return any(glob_match(rel_path, g) for g in self.settings.secret_read) and not any(
            glob_match(rel_path, g) for g in ENV_EXAMPLE_OK)

    def check(self, tool: str, key: str | None, *, read_only: bool) -> Decision:
        deny, ask = _rules(self.settings.deny), _rules(self.settings.ask)
        allow = _rules(self.settings.allow + self.session_allow)
        keys = [key]
        if tool == "Bash" and key:
            keys = [key] + _split_commands(key)
        for r in deny:
            if any(r.matches(tool, k) for k in keys):
                return Decision("deny", f"blocked by the rule {r.tool}({r.spec or ''})")
        if key is not None and tool in EDIT_TOOLS and self.is_protected_write(key):
            return Decision("deny", f"{key} is a protected path; the agent never writes it")
        if key is not None and tool in FILE_TOOLS and self.is_secret_read(key):
            return Decision("deny", f"{key} may hold secrets; the agent never reads it")
        if self.mode == "plan" and not read_only:
            return Decision("deny", "plan mode: the agent only reads and plans. Switch mode to make changes")
        for r in ask:
            if any(r.matches(tool, k) for k in keys):
                return Decision("ask", f"the rule {r.tool}({r.spec or ''}) always asks")
        if tool == "Bash" and key and has_substitution(key):
            pass  # command substitution can hide anything: allow rules never match it
        elif tool == "Bash" and key and len(keys) > 2:
            # A chained command is allowed only when every part is allowed.
            if all(any(r.matches(tool, part) for r in allow) for part in keys[1:]):
                return Decision("allow", "every part matches an allow rule")
        elif any(r.matches(tool, k) for r in allow for k in keys[:2]):
            return Decision("allow", "matches an allow rule")
        if read_only:
            return Decision("allow", "read-only tool")
        if self.mode == "auto":
            return Decision("allow", "auto mode")
        if self.mode == "acceptEdits" and tool in EDIT_TOOLS:
            return Decision("allow", "accept-edits mode")
        return Decision("ask", "needs your approval")


_INTERPRETERS = {"python", "python3", "py", "node", "deno", "bun", "bash", "sh", "zsh", "pwsh", "powershell",
                 "ruby", "perl", "php", "npx", "eval", "env", "xargs", "cmd"}


def always_rule(tool: str, key: str | None) -> str:
    """The rule saved when the user answers 'always allow' to a prompt."""
    if tool == "Bash" and key:
        words = key.split()
        # For interpreters the second word does not limit what runs: remember the exact command only.
        if words and re.sub(r"\.exe$", "", words[0].lower()) in _INTERPRETERS:
            return f"Bash({' '.join(words)})"
        first = " ".join(words[:2])
        return f"Bash({first}:*)"
    if tool in EDIT_TOOLS:
        return tool  # all edits for this session, like Claude Code's accept-edits
    if tool == "WebFetch" and key:
        host = urlparse(key).hostname or ""
        return f"WebFetch(domain:{host})" if host else "WebFetch"
    return tool
