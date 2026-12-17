# ADR-0078: Atlas Code, an interactive coding agent with free tool choice

- Status: Proposed (owner to confirm)
- Date: 2026-12-15

## Context
The owner asked for Atlas to work like Claude Code: an agent that uses tools, runs tasks, observes the results, corrects its mistakes, keeps its progress and verifies its work. The owner also asked for a clean UI and a voice assistant with a natural voice. `ai/CLAUDE.md` said "no second agent loop, no free tool choice". That rule protects the document-answering service, where the model must never pick a tool.

## Decision
- A separate package, `ai/atlas_ai/harness/`, holds the coding agent. It has its own CLI (`python -m atlas_ai.harness`) and its own local server (`... serve`, 127.0.0.1, bearer token). It imports nothing from `atlas_ai.service`, `atlas_ai.agent` or `atlas_ai.leave`, and none of them imports it. The document service keeps every rule it had.
- Inside the harness the model chooses its tools (Read, Write, Edit, MultiEdit, Glob, Grep, LS, Bash, TodoWrite, WebFetch, Task). Every call goes through one permission check: deny rules, protected paths, secret files, plan mode, ask rules, allow rules, and then the mode (`default`, `acceptEdits`, `plan`, `auto`).
- Fixed guards in every mode: `git push` and `sudo` are denied; `git commit` always asks; `.git`, `.github`, `.githooks`, `.claude`, `.env*` and the eval baseline are never written; secret files are never read.
- Project-specific "never do this" actions are **settings** (`permissions.blockedCommands` in `.atlas/settings.json`), not code. The owner said the leave-approval rule is only an example. This repo's settings file blocks the leave approve and reject routes as that example.
- An untrusted project settings file can only tighten the rules. Its allow rules and hooks need `--trust`.
- Keys come from environment variables only. Providers: Anthropic, Gemini, OpenAI-compatible, Ollama.
- Atlas Fixer (`docs/LOCAL-AGENT.md`) stays as it is: the job-and-pull-request path. Atlas Code is the interactive path, and it never pushes.

## Addendum (2026-12-15): many projects and speed
- Atlas Code keeps its data in `~/.atlas` (project list, and for each project its sessions and checkpoints). Code folders are never moved.
- One server serves many projects. The browser can add a project only inside `ATLAS_CODE_ROOTS`; the terminal can add any folder.
- Undo uses file copies taken before each edit. Background commands use the same permission check as any command.
- For speed: streamed replies, parallel read-only tools, ripgrep when installed, Anthropic prompt caching, a small model for sub-agents, and a lazy-loaded Code page.

## Consequences
- The harness runs real commands as the person, in their folder. It is not a sandbox. `docs/ATLAS-CODE.md` says so.
- Cloud models see the workspace files that the agent reads. Repo rule 5 (synthetic data only) still applies. The docs point to Ollama for anything else.
- The web app gains a Code page and a CSP entry for `127.0.0.1:8765` and `localhost:8765`, plus `media-src blob:` for the optional server voice.
- `ai/CLAUDE.md` now limits its "no second agent loop" line to the document service, and points here for the harness.
