"""Hooks: your own shell commands that run at fixed points of the loop (like Claude Code hooks).

Settings:
    {"hooks": {
        "PreToolUse":  [{"matcher": "Bash|Edit", "command": "python scripts/check.py"}],
        "PostToolUse": [{"matcher": "Edit|Write", "command": "npx prettier --check ."}],
        "UserPromptSubmit": [{"command": "..."}],
        "Stop": [{"command": "..."}]
    }}

Each command gets a JSON object on stdin ({"event", "tool", "input", "result"...}).
Exit 0: carry on (stdout may be JSON {"decision": "block", "reason": "..."}).
Exit 2: block. stderr is the reason and is given to the model so it can adjust.
Other exit codes: a warning is shown and the loop carries on.

Project hooks (in the workspace .atlas folder) run only when the project is trusted, because a
cloned repository could otherwise run commands on your machine.
"""
from __future__ import annotations

import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

from .tools import pick_shell

HOOK_EVENTS = ("PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop")


@dataclass
class HookResult:
    blocked: bool = False
    reason: str = ""
    warnings: tuple[str, ...] = ()


class Hooks:
    def __init__(self, config: dict[str, list[dict]], workspace: Path, *, timeout_s: float = 60.0, env=None):
        self.config = {k: v for k, v in (config or {}).items() if k in HOOK_EVENTS}
        self.workspace = workspace
        self.timeout_s = timeout_s
        self.env = env

    def has(self, event: str) -> bool:
        return bool(self.config.get(event))

    def run(self, event: str, payload: dict, tool: str | None = None) -> HookResult:
        warnings: list[str] = []
        for entry in self.config.get(event, []):
            matcher = entry.get("matcher") or "*"
            if tool is not None and matcher not in ("*", ""):
                try:
                    if not re.fullmatch(matcher, tool):
                        continue
                except re.error:
                    if matcher != tool:
                        continue
            cmd = entry.get("command")
            if not isinstance(cmd, str) or not cmd.strip():
                continue
            data = json.dumps({"event": event, "tool": tool, **payload}, default=str)
            try:
                proc = subprocess.run(pick_shell(self.env) + [cmd], input=data, text=True, capture_output=True,
                                      cwd=str(self.workspace), timeout=float(entry.get("timeout") or self.timeout_s))
            except subprocess.TimeoutExpired:
                warnings.append(f"hook timed out: {cmd[:60]}")
                continue
            except OSError as e:
                warnings.append(f"hook could not start: {e}")
                continue
            if proc.returncode == 2:
                return HookResult(True, (proc.stderr or proc.stdout or "blocked by a hook").strip()[:2000],
                                  tuple(warnings))
            if proc.returncode != 0:
                warnings.append(f"hook exited {proc.returncode}: {(proc.stderr or '').strip()[:200]}")
                continue
            out = (proc.stdout or "").strip()
            if out.startswith("{"):
                try:
                    j = json.loads(out)
                except json.JSONDecodeError:
                    j = {}
                if isinstance(j, dict) and j.get("decision") == "block":
                    return HookResult(True, str(j.get("reason") or "blocked by a hook")[:2000], tuple(warnings))
        return HookResult(False, "", tuple(warnings))
