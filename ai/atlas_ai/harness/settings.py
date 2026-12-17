"""Settings for the harness, merged from three files (later wins), like Claude Code:

1. user:    $ATLAS_HOME/settings.json  (ATLAS_HOME defaults to ~/.atlas)
2. project: <workspace>/.atlas/settings.json        (shared, committed)
3. local:   <workspace>/.atlas/settings.local.json  (personal, git-ignored)

Lists (permission rules, hooks) are joined; single values are replaced.
Keys and secrets never live here: providers read them from environment variables only.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

MODES = ("default", "acceptEdits", "plan", "auto")

# Paths the agent may never write, and never read when marked secret. Repo rule 10 protects the
# guard folders; rule 4 keeps secrets out of reach. Globs are relative to the workspace.
DEFAULT_PROTECTED_WRITE = (
    ".git/**", ".claude/**", ".githooks/**", ".github/**", ".atlas/settings*.json",
    "**/.env", "**/.env.*", "evals/baseline.json",
)
DEFAULT_SECRET_READ = ("**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/.npmrc", "**/.pypirc")
ENV_EXAMPLE_OK = ("**/.env.example",)

# Commands that are never run, whatever the mode (never push; never run as root).
DEFAULT_DENY = (
    "Bash(git push:*)",
    "Bash(git push)",
    "Bash(rm -rf /:*)",
    "Bash(rm -rf ~:*)",
    "Bash(sudo:*)",
)
# Commands that always ask, even in auto mode.
DEFAULT_ASK = (
    "Bash(git commit:*)",
    "Bash(git reset --hard:*)",
    "Bash(git checkout -- :*)",
    "Bash(git clean:*)",
)


def atlas_home(env: dict | None = None) -> Path:
    env = os.environ if env is None else env
    return Path(env.get("ATLAS_HOME") or (Path.home() / ".atlas"))


@dataclass
class Settings:
    allow: list[str] = field(default_factory=list)
    deny: list[str] = field(default_factory=lambda: list(DEFAULT_DENY))
    ask: list[str] = field(default_factory=lambda: list(DEFAULT_ASK))
    default_mode: str = "default"
    protected_write: list[str] = field(default_factory=lambda: list(DEFAULT_PROTECTED_WRITE))
    secret_read: list[str] = field(default_factory=lambda: list(DEFAULT_SECRET_READ))
    blocked_commands: list[dict] = field(default_factory=list)  # [{"pattern": regex, "reason": text}]
    hooks: dict[str, list[dict]] = field(default_factory=dict)
    project_hooks_trusted: bool = False
    provider: str | None = None
    model: str | None = None
    verify_command: str | None = None
    verify_max_attempts: int = 2
    max_turns: int = 40
    context_tokens: int = 120_000
    sources: list[str] = field(default_factory=list)

    def to_public(self) -> dict:
        return {
            "allow": self.allow, "deny": self.deny, "ask": self.ask, "default_mode": self.default_mode,
            "provider": self.provider, "model": self.model, "verify_command": self.verify_command,
            "max_turns": self.max_turns, "blocked_commands": self.blocked_commands, "hooks": {k: len(v) for k, v in self.hooks.items()},
            "sources": self.sources,
        }


def _read_json(path: Path) -> dict | None:
    try:
        raw = path.read_text(encoding="utf-8")
    except (FileNotFoundError, NotADirectoryError, PermissionError):
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        raise ValueError(f"{path} is not valid JSON: line {e.lineno}") from None
    if not isinstance(data, dict):
        raise ValueError(f"{path} must hold a JSON object")
    return data


def _merge(s: Settings, data: dict[str, Any], *, project: bool, trust_project: bool) -> None:
    perms = data.get("permissions") or {}
    for key in ("allow", "deny", "ask"):
        # An untrusted project (for example a freshly cloned repo) can tighten rules, not loosen them.
        if key == "allow" and project and not trust_project:
            continue
        vals = perms.get(key) or []
        if isinstance(vals, list):
            getattr(s, key).extend(str(v) for v in vals)
    # Blocked command patterns only tighten, so they apply from every settings file.
    for item in perms.get("blockedCommands") or []:
        if isinstance(item, str):
            item = {"pattern": item}
        if isinstance(item, dict) and isinstance(item.get("pattern"), str):
            try:
                re.compile(item["pattern"])
            except re.error:
                raise ValueError(f"blockedCommands pattern is not a valid regex: {item['pattern'][:60]}") from None
            s.blocked_commands.append({"pattern": item["pattern"], "reason": str(item.get("reason") or "")[:300]})
    mode = perms.get("defaultMode") or data.get("defaultMode")
    if mode in MODES:
        # A project file cannot silently start the agent in auto mode; only the user can.
        if not (project and mode == "auto"):
            s.default_mode = mode
    hooks = data.get("hooks") or {}
    if isinstance(hooks, dict) and (not project or trust_project):
        for event, entries in hooks.items():
            if isinstance(entries, list):
                s.hooks.setdefault(event, []).extend(e for e in entries if isinstance(e, dict))
    for key, attr in (("provider", "provider"), ("model", "model")):
        if isinstance(data.get(key), str):
            setattr(s, attr, data[key])
    verify = data.get("verify") or {}
    # The verify command runs without a prompt, so an untrusted project may not set it (like hooks).
    if isinstance(verify, dict) and (not project or trust_project):
        if isinstance(verify.get("command"), str):
            s.verify_command = verify["command"]
        if isinstance(verify.get("maxAttempts"), int):
            s.verify_max_attempts = max(0, min(5, verify["maxAttempts"]))
    if isinstance(data.get("maxTurns"), int):
        s.max_turns = max(1, min(200, data["maxTurns"]))


def load_settings(workspace: Path, *, env: dict | None = None, trust_project: bool | None = None) -> Settings:
    env = os.environ if env is None else env
    if trust_project is None:
        trust_project = env.get("ATLAS_TRUST_PROJECT") == "1"
    s = Settings(project_hooks_trusted=bool(trust_project))
    files = [
        (atlas_home(env) / "settings.json", False),
        (workspace / ".atlas" / "settings.json", True),
        (workspace / ".atlas" / "settings.local.json", True),
    ]
    for path, project in files:
        data = _read_json(path)
        if data is not None:
            _merge(s, data, project=project, trust_project=bool(trust_project))
            s.sources.append(str(path))
    return s
