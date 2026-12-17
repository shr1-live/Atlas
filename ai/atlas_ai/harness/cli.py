"""Atlas Code in the terminal.

    python -m atlas_ai.harness                       interactive session in the current folder
    python -m atlas_ai.harness -p "fix the failing test" --output-format json
    python -m atlas_ai.harness --continue            pick up the latest session
    python -m atlas_ai.harness serve --port 8765     local server for the web Code page

Inside a session: type a request, or a /command (/help lists them). Ctrl+C stops the current run;
Ctrl+D (Ctrl+Z then Enter on Windows) quits.
"""
from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import threading
from pathlib import Path

from .commands import run_command
from .core_types import (EV_COMPACT, EV_DONE, EV_ERROR, EV_PERMISSION_DONE, EV_REWIND, EV_STATUS, EV_TEXT,
                         EV_TEXT_DELTA, EV_TODOS, EV_TOOL_RESULT, EV_TOOL_USE, EV_VERIFY, Event)
from .projects import ProjectRegistry
from .loop import Agent
from .providers import ProviderError, pick_fast_provider, pick_provider
from .session import SessionStore
from .settings import MODES

_COLOR = sys.stdout.isatty() and not os.environ.get("NO_COLOR")
if os.name == "nt" and _COLOR:
    os.system("")  # turns on ANSI colours in the Windows console


def c(code: str, s: str) -> str:
    return f"\033[{code}m{s}\033[0m" if _COLOR else s


DIM, BOLD, RED, GREEN, YELLOW, ACCENT = "2", "1", "31", "32", "33", "38;5;173"


class Printer:
    """Turns agent events into terminal lines, close to Claude Code's look."""

    def __init__(self, out=sys.stdout, verbose: bool = False):
        self.out, self.verbose = out, verbose
        self.streaming = False

    def __call__(self, e: Event) -> None:
        d, w = e.data, self.out.write
        if e.type == EV_TEXT_DELTA:
            if not self.streaming:
                w("\n" + c(ACCENT, "●") + " ")
                self.streaming = True
            w(d["text"].replace("\n", "\n  "))
            self.out.flush()
            return
        if self.streaming:
            self.streaming = False
            w("\n")
            if e.type == EV_TEXT:  # the reply was already shown as it streamed
                self.out.flush()
                return
        if e.type == EV_TEXT:
            w("\n" + c(ACCENT, "●") + " " + d["text"].strip().replace("\n", "\n  ") + "\n")
        elif e.type == EV_TOOL_USE:
            w("\n" + c(GREEN, "⏺") + " " + c(BOLD, d["name"]) + c(DIM, f"({d.get('summary', '')})") + "\n")
        elif e.type == EV_TOOL_RESULT:
            meta = d.get("meta") or {}
            if meta.get("diff"):
                line = f"+{meta.get('added', 0)} -{meta.get('removed', 0)} in {meta.get('path')}"
                w("  " + c(DIM, "⎿ ") + line + "\n")
                if self.verbose:
                    for ln in meta["diff"].splitlines()[:60]:
                        col = GREEN if ln.startswith("+") else RED if ln.startswith("-") else DIM
                        w("    " + c(col, ln) + "\n")
            else:
                text = (d.get("content") or "").strip().splitlines()
                shown = text[:4] if not self.verbose else text[:40]
                for i, ln in enumerate(shown):
                    w("  " + c(DIM, "⎿ " if i == 0 else "  ") + c(RED if d.get("is_error") else DIM, ln[:200]) + "\n")
                if len(text) > len(shown):
                    w("    " + c(DIM, f"… +{len(text) - len(shown)} lines") + "\n")
        elif e.type == EV_TODOS:
            mark = {"completed": c(GREEN, "☒"), "in_progress": c(YELLOW, "◐"), "pending": "☐"}
            for t in d.get("todos") or []:
                label = t["content"] if t["status"] != "in_progress" else c(BOLD, t["content"])
                w(f"  {mark[t['status']]} {label}\n")
        elif e.type == EV_VERIFY:
            tag = c(GREEN, "passed") if d["ok"] else c(RED, "failed")
            w(f"\n{c(YELLOW, '✓')} Verify `{d['command']}` {tag} (attempt {d['attempt']})\n")
        elif e.type == EV_PERMISSION_DONE and d.get("note"):
            w(c(YELLOW, f"  ⎿ not allowed: {d['note']}") + "\n")
        elif e.type == EV_ERROR:
            w(c(RED, f"\n✗ {d.get('message')}") + "\n")
        elif e.type == EV_STATUS:
            w(c(DIM, f"\n{d.get('text')}") + "\n")
        elif e.type == EV_REWIND:
            w(c(DIM, f"\n(rewound {d['turns']} request(s); files put back: {', '.join(d['files']) or 'none'})") + "\n")
        elif e.type == EV_COMPACT:
            w(c(DIM, f"\n(compacted context: {d['before_tokens']} -> {d['after_tokens']} tokens)") + "\n")
        elif e.type == EV_DONE:
            u = d.get("total_usage") or {}
            w(c(DIM, f"\n  {u.get('input_tokens', 0)} in / {u.get('output_tokens', 0)} out tokens · "
                     f"${u.get('cost_usd', 0):.4f} est.") + "\n")
        self.out.flush()


def terminal_permission(req: dict) -> str:
    print("\n" + c(YELLOW, "?") + f" Allow {c(BOLD, req['tool'])}({req.get('summary') or req.get('key') or ''})")
    print(c(DIM, f"  {req.get('reason', '')}"))
    if req["tool"] in ("Edit", "Write", "MultiEdit"):
        print(c(DIM, "  (the diff is shown after the change)"))
    while True:
        try:
            ans = input(f"  [y] yes  [a] always ({req.get('always_rule')})  [n] no  > ").strip().lower()
        except EOFError:
            return "deny"
        if ans in ("y", "yes", ""):
            return "allow"
        if ans in ("a", "always"):
            return "always"
        if ans in ("n", "no"):
            return "deny"


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="atlas-code", description="Atlas Code: a coding agent in your terminal.")
    p.add_argument("command", nargs="?", choices=["serve", "projects"],
                   help="serve: local server for the web app; projects: list, add or remove projects")
    p.add_argument("args", nargs="*", help="for projects: list | add <folder> [name] | remove <id> | pin <id>")
    p.add_argument("--project", help="open a saved project by id or name instead of --workspace")
    p.add_argument("-p", "--print", dest="prompt", help="run one prompt without the interactive session and exit")
    p.add_argument("--workspace", "-w", default=".", help="project folder (default: current folder)")
    p.add_argument("--provider", help="anthropic | gemini | openai | ollama (default: from ATLAS_PROVIDER or keys)")
    p.add_argument("--model", help="model id (default: ATLAS_MODEL or the provider default)")
    p.add_argument("--permission-mode", choices=MODES, help="start mode")
    p.add_argument("--allowedTools", nargs="*", default=[], help='extra allow rules, e.g. "Bash(npm test:*)" Edit')
    p.add_argument("--max-turns", type=int)
    p.add_argument("--verify", help="command run after changes; a failure is fed back for a fix (e.g. 'npm test')")
    p.add_argument("--output-format", choices=["text", "json", "stream-json"], default="text")
    p.add_argument("--continue", "-c", dest="cont", action="store_true", help="continue the latest session")
    p.add_argument("--resume", "-r", help="resume a session by id")
    p.add_argument("--verbose", action="store_true", help="show diffs and longer tool output")
    p.add_argument("--trust", action="store_true", help="trust this project's .atlas hooks and allow rules")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8765)
    return p


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.trust:
        os.environ["ATLAS_TRUST_PROJECT"] = "1"
    if args.command == "projects":
        return projects_cmd(args.args)
    workspace = Path(args.workspace).resolve()
    if args.project:
        match = [p for p in ProjectRegistry().list() if args.project in (p.id, p.name)]
        if not match:
            print(f"No project {args.project!r}. See: python -m atlas_ai.harness projects", file=sys.stderr)
            return 2
        workspace = Path(match[0].path)
    if args.command == "serve":
        from .server import serve
        return serve(workspace, host=args.host, port=args.port, provider=args.provider, model=args.model,
                     mode=args.permission_mode, verify=args.verify)
    try:
        provider = pick_provider(provider=args.provider, model=args.model)
    except ProviderError as e:
        print(f"Atlas Code cannot start: {e}. Set ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY, "
              "or run a local model with Ollama.", file=sys.stderr)
        return 2
    session_id, resume = None, False
    if args.cont or args.resume:
        session_id = args.resume or SessionStore(workspace).latest()
        resume = bool(session_id)
    headless = args.prompt is not None
    stream_json = args.output_format == "stream-json"

    def json_sink(e: Event) -> None:
        print(json.dumps(e.to_dict(), ensure_ascii=False, default=str), flush=True)

    sink = json_sink if stream_json else (Printer(verbose=args.verbose) if args.output_format == "text" else (lambda e: None))
    try:
        reg = ProjectRegistry()
        reg.update(reg.add(workspace).id, touch=True)  # every folder you work in shows up in the project list
    except (ValueError, OSError):
        pass
    try:
        agent = Agent(workspace, provider, mode=args.permission_mode, session_id=session_id, resume=resume,
                      on_event=sink, ask_permission=None if headless else terminal_permission,
                      max_turns=args.max_turns, verify_command=args.verify, allowed_tools=args.allowedTools,
                      subagent_provider=pick_fast_provider(provider))
    except (ValueError, FileNotFoundError) as e:
        print(f"Atlas Code cannot start: {e}", file=sys.stderr)
        return 2
    if headless:
        res = agent.run(args.prompt)
        if args.output_format == "json":
            print(json.dumps({"result": res.text, "stop_reason": res.stop_reason, "turns": res.turns,
                              "session_id": res.session_id, "usage": res.usage.to_dict(), "verified": res.verified,
                              "error": res.error}, ensure_ascii=False))
        if res.stop_reason != "end_turn" and args.output_format != "json":
            print(failure_message(res.error), file=sys.stderr)
        return 0 if res.stop_reason == "end_turn" else 1
    return repl(agent)


def failure_message(error: str | None) -> str:
    """Words for a run that stopped on an error. Before, a text-mode run printed only a token count and nothing else."""
    e = error or "the run stopped without an answer"
    hint = ""
    if "not found" in e and "ollama" in e.lower():
        hint = " Install the model with `ollama pull <model>` (the name is in the message), or set ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY."
    elif "not running" in e.lower() or "connection" in e.lower() or "refused" in e.lower():
        hint = " Start Ollama, or set ANTHROPIC_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY."
    elif "401" in e or "403" in e or "key" in e.lower():
        hint = " The provider refused the key: check it, and that the API is enabled for it."
    return f"Atlas Code stopped: {e}.{hint}"


def projects_cmd(argv: list[str]) -> int:
    reg = ProjectRegistry()
    action = argv[0] if argv else "list"
    try:
        if action == "list":
            rows = reg.list()
            if not rows:
                print("No projects yet. Add one: python -m atlas_ai.harness projects add <folder>")
            for p in rows:
                mark = "*" if p.pinned else " "
                print(f"{mark} {p.id:<32} {p.name:<24} {p.path}")
            return 0
        if action == "add" and len(argv) >= 2:
            p = reg.add(Path(argv[1]).resolve(), argv[2] if len(argv) > 2 else None)
            print(f"Added {p.name} ({p.id})")
            return 0
        if action == "remove" and len(argv) == 2:
            print("Removed (the folder and its history were not touched)." if reg.remove(argv[1]) else "No such project.")
            return 0
        if action in ("pin", "unpin") and len(argv) == 2:
            reg.update(argv[1], pinned=action == "pin")
            print("Done.")
            return 0
    except (ValueError, KeyError) as e:
        print(f"Cannot do that: {e}", file=sys.stderr)
        return 2
    print("Use: projects [list] | add <folder> [name] | remove <id> | pin <id> | unpin <id>", file=sys.stderr)
    return 2


def repl(agent: Agent) -> int:
    import importlib.util
    if importlib.util.find_spec("readline"):
        importlib.import_module("readline")  # line editing and history where available
    print(c(ACCENT, "✻ ") + c(BOLD, "Atlas Code") + c(DIM, f"  {agent.provider.name}/{agent.provider.model}"))
    print(c(DIM, f"  {agent.workspace}  ·  mode: {agent.mode}  ·  session {agent.session_id}"))
    print(c(DIM, "  /help for commands · Ctrl+C stops a run · Ctrl+D quits\n"))
    while True:
        try:
            line = input(c(ACCENT, "> ") if agent.mode == "default" else c(ACCENT, f"[{agent.mode}] > "))
        except EOFError:
            print()
            return 0
        except KeyboardInterrupt:
            print()
            continue
        line = line.strip()
        if not line:
            continue
        if line in ("/exit", "/quit"):
            return 0
        if line.startswith("/"):
            res = run_command(agent, line)
            print(res.text)
            if res.prompt is None:
                continue
            line = res.prompt
        _run_interruptible(agent, line)


def _run_interruptible(agent: Agent, prompt: str) -> None:
    done = threading.Event()
    box: dict = {}

    def work():
        try:
            box["res"] = agent.run(prompt)
        except Exception as e:  # noqa: BLE001 show any crash and keep the session alive
            box["err"] = e
        finally:
            done.set()

    t = threading.Thread(target=work, daemon=True)
    old = signal.getsignal(signal.SIGINT)
    signal.signal(signal.SIGINT, lambda *_: agent.interrupt())
    try:
        t.start()
        while not done.wait(0.1):
            pass
    finally:
        signal.signal(signal.SIGINT, old)
    if "err" in box:
        print(c(RED, f"✗ {type(box['err']).__name__}: {box['err']}"))
