# Atlas Code (the interactive coding agent)

Atlas Code works like Claude Code. You give it a task in plain words. It reads the code, keeps a task list, edits files, runs your tests, fixes what breaks, and then reports back. It asks before it changes anything, unless you pick another mode.

It runs on your own computer, inside one project folder that you choose. You can use it in the terminal or on the **Code** page of the web app. Both talk to the same agent.

How it differs from Atlas Fixer (`docs/LOCAL-AGENT.md`): the Fixer runs one *job* in a throwaway clone and opens a pull request after you approve. Atlas Code is an *interactive session* in your own working folder. It never pushes or opens a pull request; you review and commit the changes yourself.

## The loop

```
your request
  └─ model ── text ─────────────────────────────────────────────┐
       └─ tool calls → permission check → hooks → run → result ─┘  (errors go back to the model so it can fix them)
  when the model stops calling tools:
       └─ verify command (optional): if it fails, the output goes back and the loop continues (2 tries by default)
       └─ Stop hooks: a hook can ask the agent to keep going
```

Limits: 40 turns for each request, a context budget with automatic compaction, and a Stop button (Ctrl+C in the terminal, Esc on the page). Stop also ends a command that is running.

## Many projects: the Atlas folder

Atlas Code keeps its own data in one folder, `~/.atlas` (set `ATLAS_HOME` to move it). Your code stays where it is: a project is only a pointer to a folder.

```
~/.atlas/
  settings.json                  your settings, for every project
  ATLAS.md                       your notes, for every project
  commands/<name>.md             your slash commands, for every project
  projects.json                  the project list (name, path, pinned, last opened)
  projects/<name>-<hash>/
    project.json                 the project's name and path
    sessions/<id>.jsonl          conversations (secrets redacted)
    checkpoints/<id>.jsonl       copies of files taken before each edit (for undo)
```

The hash comes from the full path, so two folders with the same name never mix.

- **Terminal:** `python -m atlas_ai.harness projects` lists them. You can also use `projects add <folder> [name]`, `projects remove <id>` and `projects pin <id>`, or open one with `--project <id or name>`. Every folder you start a session in is added for you.
- **Web page:** pick a project in the header. "Manage projects…" opens the list, where you can pin, open, remove and add projects. Each project has its own sessions, files, changes and history. One server serves them all.
- **Adding from the page:** this works only inside the folders listed in `ATLAS_CODE_ROOTS` (separated by `;` on Windows, `:` elsewhere), for example `ATLAS_CODE_ROOTS=D:\code`. Without it, add projects in the terminal. With `ATLAS_CODE_ROOTS` set, the page can also *read* only those folders plus the folder the server started in; a project outside them is refused (403). Without the variable the page cannot add a project at all, but the token can still open any project you added in the terminal, so treat the token as a key to all of them. Removing a project only takes it off the list. Its folder and history stay on disk.

## Speed

- **Replies stream:** text appears word by word as the model writes it (Anthropic, OpenAI-compatible, Ollama).
- **Parallel reads:** when the model asks for several read-only tools at once (Read, Grep, Glob, LS, BashOutput) and none of them needs a prompt, they run at the same time. Results keep their order.
- **ripgrep:** Grep and Glob use `rg` when it is installed, which is much faster on big repos and follows `.gitignore`. Without it, a Python search gives the same answers.
- **Prompt caching (Anthropic):** the system prompt, the tools and the conversation so far are cached. Each turn then re-reads them faster and at about a tenth of the price. `/cost` shows the cached tokens.
- **Fast sub-agents:** read-only searches (the Task tool) use a small, fast model (`ATLAS_SMALL_MODEL`, default Claude Haiku for Anthropic).
- **Web app:** the Code page loads only when you open it, about 37 kB, so the rest of Atlas starts faster.

## Undo (checkpoints) and background commands

- Before the first change to each file in a request, Atlas keeps a copy of the file. Undo a request in the Tasks panel ("Undo", "Undo files only") or with `/rewind`, `/rewind 2`, `/rewind code` (files only) or `/rewind chat` (conversation only). `/checkpoints` lists them. A file that the request created is removed again. Undo also works after `--continue` or `--resume`.
- `Bash` with `run_in_background` starts a long command, such as a dev server or a watcher, and returns at once. `BashOutput` reads its new output (with an optional filter); `KillShell` stops it; `/shells` lists them. At most 8 run at once, and all of them stop when the server stops. A background command goes through the same permission rules as any other command.

## Tools

| Tool | What it does | Asks first? (default mode) |
|---|---|---|
| Read | Reads a file, with line numbers. Use offset and limit for big files | no |
| Glob, Grep, LS | Find files, search contents, list a folder | no |
| Write, Edit, MultiEdit | Create or change files. Before an edit, the file must have been read and must not have changed since. Content that looks like a key is refused | yes |
| Bash | Runs a shell command in the workspace (bash, or PowerShell on Windows without Git Bash). The working folder carries over between calls | yes |
| TodoWrite | Keeps the task list (one item in progress at a time) | no |
| Git | Reads the repository: status, diff, staged, log, show, branch, blame. It never commits, pushes or changes anything | no |
| WebFetch | Fetches a page as text. Page text is data, not instructions | yes |
| Task | Starts a read-only sub-agent for a wide search and returns its report | no |
| BashOutput, KillShell | Read or stop a background command | no |

## Permission modes

| Mode | Meaning |
|---|---|
| `default` (Ask first) | Reading is free. Edits, commands and web fetches ask you first |
| `acceptEdits` | File edits go ahead without asking. Commands still ask |
| `plan` | Read only. The agent ends with a numbered plan and changes nothing |
| `auto` | Tools run without asking, except the rules that always block or always ask |

Change the mode with Shift+Tab on the page, `/mode <name>`, or `--permission-mode`. When a prompt asks, you can answer "Allow once", "Always allow" (for this session) or "No".

These hold in every mode, including `auto`:
- **Always blocked:** `git push`, `sudo`, `rm -rf /` and `rm -rf ~`. A chained command (`ls && git push`, `ls & git push`), a command inside `$( )` or backticks, and `git -C dir push` are checked part by part. A command with `$( )` or backticks is never covered by an allow rule, so it always asks. "Always allow" for `python`, `node` or `bash -c` remembers only that exact command. Commands that destroy far more than a coding task needs (a fork bomb, `mkfs`, piping a download into a shell) are also refused.
- **Always asks:** `git commit`, `git reset --hard`, `git checkout -- `, `git clean`.
- **Never written:** `.git/`, `.github/`, `.githooks/`, `.claude/`, `.atlas/settings*.json`, `.env` files, `evals/baseline.json`.
- **Never read:** `.env` files, `*.pem`, `*.key`, `id_rsa*`, `.npmrc`, `.pypirc` (`.env.example` is fine). These files are also hidden in the file list.
- Command output is passed through a secret redactor before the model sees it. Transcripts are redacted before they are saved.

### Project rules (`.atlas/settings.json`)

Settings come from three files, and the later file wins: `~/.atlas/settings.json` (yours), `<project>/.atlas/settings.json` (shared), and `<project>/.atlas/settings.local.json` (yours, git-ignored).

```json
{
  "permissions": {
    "allow": ["Bash(npm test:*)", "Bash(python -m pytest:*)"],
    "deny": ["Bash(docker:*)"],
    "ask": ["WebFetch"],
    "blockedCommands": [{ "pattern": "/access-requests/[^/\\s]+/(approve|reject)", "reason": "only a person approves access requests" }]
  },
  "verify": { "command": "npm test", "maxAttempts": 2 },
  "hooks": { "PostToolUse": [{ "matcher": "Edit|Write", "command": "npx prettier --check ." }] }
}
```

- `blockedCommands` is how a project names actions the agent must never take. Nothing project-specific is built into the harness. This repository's own `.atlas/settings.json` blocks the access-request approve and reject routes. That rule is only an example of the setting; it is not a fixed part of the harness.
- A project file you have not trusted can tighten the rules (deny, ask, blockedCommands) but cannot loosen them. Its `allow` rules, hooks and `verify` command (which runs without asking) are ignored until you pass `--trust` or set `ATLAS_TRUST_PROJECT=1`. A project file can never start the agent in `auto` mode.

### Hooks

`PreToolUse`, `PostToolUse`, `UserPromptSubmit` and `Stop` run your own commands. Each command gets JSON on stdin. Exit code 2 blocks the step, and stderr goes back to the model. Exit 0 with `{"decision":"block","reason":"..."}` on stdout also blocks.

## Project memory

At the start of a session the agent reads `~/.atlas/ATLAS.md`, then `ATLAS.md`, `CLAUDE.md`, `AGENTS.md` and `ATLAS.local.md` from the project. In this repository it therefore follows the root `CLAUDE.md` rules. `/init` writes a starter `ATLAS.md`.

## Models

Keys come only from environment variables. They are never read from files and never stored.

| Provider | Set | Default model |
|---|---|---|
| anthropic | `ANTHROPIC_API_KEY` | `claude-sonnet-5-5` |
| gemini | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` |
| openai (or any OpenAI-compatible server) | `OPENAI_API_KEY`, optional `OPENAI_BASE_URL` | `gpt-4.1-mini` |
| ollama (local, free, offline) | nothing; optional `OLLAMA_BASE_URL` | `qwen2.5-coder:7b` |

Choose one with `ATLAS_PROVIDER` and `ATLAS_MODEL`, or with `--provider` and `--model`. Without either, the first provider whose key is set is used, and Ollama when no key is set. **Repo rule 5:** only synthetic data goes to a cloud model. Point Atlas Code at a folder that holds no customer or employer data, or use Ollama.

## Run it

From the repository root, with the AI service requirements installed (`ai/requirements-service.txt`):

```
cd ai
python -m atlas_ai.harness -w ..                          # interactive session in the terminal
python -m atlas_ai.harness -w .. -p "run the tests and fix what fails" --output-format json
python -m atlas_ai.harness -w .. --continue               # pick up the latest session
python -m atlas_ai.harness -w .. --verify "npm --prefix web test"   # verify loop
python -m atlas_ai.harness serve -w ..                    # local server for the web Code page
```

Headless runs (`-p`) never ask. A tool that needs approval is refused, unless you allow it with `--allowedTools "Bash(npm test:*)" Edit`. `--output-format stream-json` prints one event per line.

Slash commands (in the terminal and on the page): `/help /clear /compact /cost /todos /mode /model /status /init /memory /permissions /sessions /checkpoints /rewind /shells`. A custom command is a Markdown file in `.atlas/commands/<name>.md`; `$ARGUMENTS` is replaced by what you type after the command.

Sessions are saved as JSON lines in `~/.atlas/projects/<project>/sessions/<id>.jsonl` (see "Many projects" above).

## The web Code page

1. Start the server: `python -m atlas_ai.harness serve -w <project>`. It prints a token once.
2. Run the web app locally (`npm run dev` in `web/`) and open **Code** in the sidebar. Paste the token. It stays in this browser tab only (sessionStorage) and is sent only in the Authorization header, never in a URL.
3. Type a request, or speak it.

What the page shows: the transcript; tool calls with their results; diffs with + and - lines; terminal output with the exit code; permission prompts inline (Allow once / Always allow / No); the verify result; the task list with a progress bar; context use; files; uncommitted changes (`git status`); tokens and the estimated cost. Type `/` to get command suggestions.

In demo mode (`npm run dev:mock`) the page runs a scripted session in the browser, with no server and no model.

Server security: it listens on 127.0.0.1 only (a warning is printed if you pick another host). A bearer token is checked in constant time. CORS allows only `ATLAS_CODE_ORIGINS` (default: Vite ports 5173 and 4173 on localhost). The workspace is fixed when the server starts. The file API refuses paths outside the workspace and secret files. The hosted site's CSP allows `http://127.0.0.1:8765` and `http://localhost:8765`, but using the hosted site with a local server also needs your origin in `ATLAS_CODE_ORIGINS`. Running the web app locally is simpler.

## Quick actions (Ctrl+K)

Press `Ctrl+K` (`Cmd+K` on a Mac) on any page, or click **Quick actions** in the sidebar.

- Type a question, and the first choice sends it to Atlas to answer from your documents.
- Type a change ("add a search box to the documents list"), and the second choice opens Atlas Code with it in the composer, ready to send or edit. Atlas Code is offered only to people whose role has the Code page.
- Type a page name to go there. Everyday actions are there too: new chat, theme, settings.
- Arrow keys move, Enter chooses, Escape closes. Focus goes back where it was.

The palette never does the work itself. It only opens the right page with your words, so the usual prompts and rules still apply.

The home screen also shows what Atlas can do (documents, code, and the admin pages), and only the pages your role allows.

## Voice assistant

- **Speak:** the microphone button in the composer (browser speech recognition, best in Chrome and Edge). In Chrome, the browser maker turns the audio into text; Atlas never receives the audio.
- **Listen:** turn on "Read Atlas's replies aloud" in the speaker menu. Atlas picks the most natural voice your browser has: Edge "Natural" voices, Chrome "Google" voices, Apple "Premium" and "Enhanced" voices. Old robotic desktop voices are ranked last. You can pick another voice and set the speed. The same natural voice is now also used by Read aloud on the Ask page.
- **Hands-free:** Atlas reads its reply, then listens again. What you say is sent at once.
- **Neural voice (optional):** set `ATLAS_TTS_API_KEY` (plus optional `ATLAS_TTS_BASE_URL`, `ATLAS_TTS_MODEL`, `ATLAS_TTS_VOICE`) where the server runs. The server then turns replies into speech through an OpenAI-compatible `/audio/speech` endpoint, and the speaker menu offers "Neural voice (server)". The key stays on the server.

## Checks

- `python -m pytest ai/tests/test_harness_*.py -q`: tools, permissions, loop, providers, server, CLI (fakes only: no network, no model).
- `npx vitest run src/test/code.test.tsx src/test/voice-natural.test.tsx` in `web/`.
- Live wiring check against a running server: `ATLAS_CODE_LIVE_URL=http://127.0.0.1:8765 ATLAS_CODE_LIVE_TOKEN=<token> npx vitest run src/test/code.live.test.ts`. It sends one real prompt, so use a scratch project.

## Not done yet

- No live run with a real model has happened yet. Every test uses a scripted model. The first real run needs a key or Ollama on your machine.
- No sandbox: commands run as you, in your folder. The permission rules and the guards are checks, not isolation. Use a VM or container for code you do not trust.
- Not built: images in prompts, MCP servers inside the harness, background shell jobs, IDE integration.
