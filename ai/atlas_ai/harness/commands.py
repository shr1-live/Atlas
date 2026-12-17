"""Slash commands, shared by the CLI and the web client (through the server).

Built in: /help /clear /compact [notes] /cost /todos /mode [name] /model /status /init /memory
/permissions /sessions. Custom commands: Markdown files in <workspace>/.atlas/commands/<name>.md
(or $ATLAS_HOME/commands). `$ARGUMENTS` in the file is replaced by what follows the command.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from .memory import init_memory
from .settings import MODES, atlas_home

_NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,40}$")

BUILTIN_HELP = {
    "help": "Show the commands",
    "clear": "Start a fresh conversation (the old one stays in the history)",
    "compact": "Summarise the conversation to free context. Optional: what to keep",
    "cost": "Tokens and estimated cost for this session",
    "todos": "Show the current todo list",
    "mode": "Show or set the permission mode: default, acceptEdits, plan, auto",
    "model": "Show the provider and model",
    "status": "Workspace, branch, mode, model and settings files",
    "init": "Write a starter ATLAS.md with notes for the agent",
    "memory": "Show which instruction files were loaded",
    "permissions": "Show the allow, ask and deny rules",
    "sessions": "List earlier sessions for this workspace",
    "checkpoints": "List the requests you can rewind, with the files each one changed",
    "rewind": "Undo the last request: files and conversation. /rewind 2, /rewind code, /rewind chat",
    "shells": "List background shells",
}


@dataclass
class CommandResult:
    text: str
    prompt: str | None = None  # a custom command turns into a prompt for the agent
    cleared: bool = False


def custom_commands(workspace: Path, env: dict | None = None) -> dict[str, Path]:
    found: dict[str, Path] = {}
    for folder in (atlas_home(env) / "commands", workspace / ".atlas" / "commands"):
        if folder.is_dir():
            for p in sorted(folder.glob("*.md")):
                if _NAME.match(p.stem):
                    found[p.stem] = p
    return found


def list_commands(workspace: Path, env: dict | None = None) -> list[dict]:
    rows = [{"name": k, "description": v, "custom": False} for k, v in BUILTIN_HELP.items()]
    for name, p in custom_commands(workspace, env).items():
        if name in BUILTIN_HELP:
            continue
        first = ""
        try:
            first = next((ln.strip("# ").strip() for ln in p.read_text(encoding="utf-8").splitlines() if ln.strip()), "")
        except OSError:
            pass
        rows.append({"name": name, "description": first[:100] or "Custom command", "custom": True})
    return rows


def run_command(agent, line: str) -> CommandResult:
    """agent is a loop.Agent. line starts with '/'."""
    parts = line.strip()[1:].split(maxsplit=1)
    name = (parts[0] if parts else "help").lower()
    arg = parts[1].strip() if len(parts) > 1 else ""
    if name == "help":
        rows = list_commands(agent.workspace, agent.env)
        return CommandResult("\n".join(f"/{r['name']:<12} {r['description']}" for r in rows))
    if name == "clear":
        agent.clear()
        return CommandResult("Started a fresh conversation.", cleared=True)
    if name == "compact":
        if not agent.messages:
            return CommandResult("Nothing to compact yet.")
        before = agent.context_tokens()
        agent.compact(arg or None)
        return CommandResult(f"Compacted the conversation: about {before} -> {agent.context_tokens()} tokens.")
    if name == "cost":
        u = agent.usage
        return CommandResult(f"Model calls: {u.model_calls}\nInput tokens: {u.input_tokens}\nOutput tokens: "
                             f"{u.output_tokens}\nEstimated cost: ${u.cost_usd:.4f} (estimate only)\n"
                             f"Context in use: about {agent.context_tokens()} tokens")
    if name == "todos":
        if not agent.todos:
            return CommandResult("No todos yet.")
        mark = {"completed": "[x]", "in_progress": "[>]", "pending": "[ ]"}
        return CommandResult("\n".join(f"{mark[t['status']]} {t['content']}" for t in agent.todos))
    if name == "mode":
        if not arg:
            return CommandResult(f"Mode: {agent.mode}. Choose one of: {', '.join(MODES)}")
        if arg not in MODES:
            return CommandResult(f"Unknown mode {arg!r}. Choose one of: {', '.join(MODES)}")
        if arg == "auto":
            agent.set_mode(arg)
            return CommandResult("Mode: auto. Tools run without asking, except the rules that always block or ask "
                                 "(git push is always blocked; git commit always asks).")
        agent.set_mode(arg)
        return CommandResult(f"Mode: {arg}.")
    if name == "model":
        return CommandResult(f"Provider: {agent.provider.name}\nModel: {agent.provider.model}\n"
                             "Change it with ATLAS_PROVIDER and ATLAS_MODEL, or --provider and --model.")
    if name == "status":
        from .loop import git_branch
        s = agent.settings
        return CommandResult(f"Workspace: {agent.workspace}\nBranch: {git_branch(agent.workspace) or '(not a git repo)'}\n"
                             f"Session: {agent.session_id}\nMode: {agent.mode}\nModel: {agent.provider.name} / "
                             f"{agent.provider.model}\nVerify command: {agent.verify_command or '(none)'}\n"
                             f"Settings files: {', '.join(s.sources) or '(defaults only)'}")
    if name == "init":
        try:
            p = init_memory(agent.workspace)
        except FileExistsError:
            return CommandResult("ATLAS.md already exists. Edit it, or ask the agent to update it.")
        return CommandResult(f"Wrote {p.name}. It is loaded at the start of every new session.")
    if name == "memory":
        if not agent.memory:
            return CommandResult("No instruction files found. Run /init to create ATLAS.md.")
        return CommandResult("Loaded instruction files:\n" + "\n".join(
            f"- {label} ({len(text)} chars)" for label, text in agent.memory))
    if name == "permissions":
        s = agent.settings
        def block(title, rules):
            return f"{title}:\n" + ("\n".join(f"  {r}" for r in rules) or "  (none)")
        return CommandResult("\n".join([f"Mode: {agent.mode}", block("Always deny", s.deny), block("Always ask", s.ask),
                                        block("Allow", s.allow + agent.policy.session_allow)]))
    if name == "sessions":
        rows = agent.store.list(15)
        if not rows:
            return CommandResult("No saved sessions yet.")
        return CommandResult("\n".join(f"{r['id']}  {r['messages']:>3} msgs  {r['title']}" for r in rows))
    if name == "checkpoints":
        rows = agent.checkpoints()
        if not rows:
            return CommandResult("Nothing to rewind yet.")
        return CommandResult("\n".join(f"{i}. {r['prompt']} ({', '.join(r['files']) or 'no file changes'})"
                                        for i, r in enumerate(rows, 1)))
    if name == "rewind":
        words = arg.lower().split()
        n = next((int(w) for w in words if w.isdigit()), 1)
        code, chat = "chat" not in words, "code" not in words
        if not agent.checkpoints():
            return CommandResult("Nothing to rewind yet.")
        out = agent.rewind(n, code=code, conversation=chat)
        parts = []
        if code:
            parts.append(f"Put back {len(out['files'])} files" + (f": {', '.join(out['files'])}" if out["files"] else ""))
        if chat:
            parts.append(f"conversation is back to before \"{out['prompt']}\"")
        return CommandResult("Rewound " + str(out["turns"]) + " request(s). " + "; ".join(parts) + ".",
                             cleared=chat and not agent.messages)
    if name == "shells":
        shells = agent.ctx.shells
        if not shells:
            return CommandResult("No background shells.")
        return CommandResult("\n".join(f"{s.id}  {s.status():<20} {s.command[:80]}" for s in shells.values()))
    customs = custom_commands(agent.workspace, agent.env)
    if name in customs:
        body = customs[name].read_text(encoding="utf-8")
        prompt = body.replace("$ARGUMENTS", arg) if "$ARGUMENTS" in body else (body + (f"\n\n{arg}" if arg else ""))
        return CommandResult(f"Running /{name}", prompt=prompt)
    return CommandResult(f"Unknown command /{name}. Type /help.")
