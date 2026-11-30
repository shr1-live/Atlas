# Guardrail tests (ticket A-101)

What this page proves: the three Claude Code hooks block what they should and allow normal work, **when they are run the way Claude Code runs them** (a subprocess with the hook JSON on stdin). What it does **not** prove yet: that the hooks fire inside a live Claude Code session. That needs the owner check at the end.

Decisions: D-075 (3 tested hooks) and D-098 (owner unlock file, no `ATLAS_OWNER_OVERRIDE`) in `docs/plan/00-master-plan.md`. The master plan wins over doc 04 (doc 04 still describes Node hooks and the old override variable).

## Files

| File | What it does |
|---|---|
| `.claude/hooks/block-secrets.py` | PreToolUse on `Write`, `Edit`, `MultiEdit`, `NotebookEdit`. Blocks new content that looks like a secret, and any write to `.env` or `.env.*` except `.env.example`. |
| `.claude/hooks/guard-bash.py` | PreToolUse on `Bash` (and `PowerShell`). Blocks dangerous commands (list below). |
| `.claude/hooks/protect-files.py` | PreToolUse on `Write`, `Edit`, `MultiEdit`, `NotebookEdit`. Blocks edits to governance files unless the owner unlock file is fresh. Always blocks writes to the unlock folder. |
| `.claude/hooks/tests/test_hooks.py` | 100 table-driven pytest cases. Each case runs a hook as a subprocess with JSON on stdin. |
| `.claude/settings.json` | Registers the three hooks. The `permissions` block is unchanged. |

All hooks: Python 3.12, standard library only. Exit 0 = no objection. Exit 2 = block; the reason goes to stderr. Bad or missing input for a guarded tool = exit 2 (fail closed). Any other tool = exit 0 (no crash).

## How the hook contract was checked

Source: the Claude Code hooks reference. `https://docs.claude.com/en/docs/claude-code/hooks` now answers `301` and moves to **`https://code.claude.com/docs/en/hooks`**. I read that page on **2026-11-30** (the page shows no "last updated" date). Installed version: the VS Code extension folder is `anthropic.claude-code-2.1.332-win32-x64` (also `2.1.327`). The `claude` command is not on PATH in this shell, so `claude --version` could not be run.

| Fact | Status | What the page says |
|---|---|---|
| PreToolUse input is JSON on stdin with `tool_name`, `tool_input`, `cwd` (also `session_id`, `transcript_path`, `permission_mode`, `hook_event_name`, `tool_use_id`) | VERIFIED | Shown in the page's Bash example input |
| `Bash` input has `tool_input.command` | VERIFIED | Same example |
| `Write` input has `file_path`, `content`; `Edit` has `file_path`, `old_string`, `new_string`, `replace_all` | VERIFIED | Tool input tables |
| `MultiEdit` input (`file_path`, `edits[].new_string`) | **UNVERIFIED** | The page no longer mentions MultiEdit. The hooks still handle it, in case it exists |
| `NotebookEdit` input (`notebook_path`, `new_source`) | **UNVERIFIED** | Not in the parts of the page I could read. Handled defensively |
| `PowerShell` tool input uses `tool_input.command` | **UNVERIFIED** | The page mentions a Windows PowerShell tool but I did not find its input table. If the field differs, guard-bash fails closed (blocks every PowerShell call) |
| Exit 2 blocks a PreToolUse call and stderr is shown to Claude as the reason | VERIFIED | "Exit 2 ... Blocks the tool call"; "A hook that blocks by exiting 2 is treated the same as `deny`. Claude sees the stderr message" |
| Exit 0 with no output does not approve; the normal permission flow continues | VERIFIED | "staying silent doesn't approve it" |
| Other exit codes do **not** block, unless `onFailure: "block"` | VERIFIED | "Non-blocking error ... The action goes ahead"; `onFailure` needs v2.1.295 or later |
| JSON alternative: `hookSpecificOutput.permissionDecision` = `allow` / `deny` / `ask` / `defer`, with `permissionDecisionReason` | VERIFIED | Not used here; exit 2 is equal to `deny` and is simpler to test |
| Settings format: `hooks` -> `PreToolUse` -> `[{ matcher, hooks: [{ type: "command", command, timeout, statusMessage, onFailure }] }]` | VERIFIED | Field tables "Common fields" and "Command hook fields" |
| Matcher `Write\|Edit\|MultiEdit\|NotebookEdit` is an exact list of tool names (not a regex) | VERIFIED | Matcher table: only letters, digits, `_`, `-`, spaces, `,` and `\|` = exact names |
| `${CLAUDE_PROJECT_DIR}` is the project root and is also set in the hook's environment | VERIFIED | Page text |
| On Windows, command hooks run in Git Bash when it is installed, else PowerShell | VERIFIED | `shell` row: default `"bash"`, or `"powershell"` when Git Bash is missing |
| `python` on PATH inside the hook shell | **UNVERIFIED in a live session** | True in this Git Bash (`Python 3.12.10`). If `python` is missing, the hook exits 127; `onFailure: "block"` then blocks the tool call (fail closed) |

Why exit 2 and not JSON: doc 04 prefers JSON with exit 0. The master plan does not choose. Exit 2 is documented as equal to `deny`, and it keeps working even if the hook prints nothing else. `onFailure: "block"` is added so a hook crash (exit 1, Python missing, timeout) also blocks.

## Guardrails and the tests that prove them

Test file: `.claude/hooks/tests/test_hooks.py`. Test names are pytest ids, for example `test_guard_bash_blocks[force push -f]`.

### block-secrets (15 block cases, 8 allow cases)

| Guardrail | Proving test cases |
|---|---|
| AWS access key | `test_block_secrets_blocks[aws key]`, `[multiedit second edit]` |
| Google `AIza` key (Gemini) | `[google AIza key]` |
| `sk-` style key | `[sk- key in Edit]` |
| OpenCode `oc_sk_` key | `[opencode oc_sk_ key]` |
| GitHub `ghp_` / `gho_` tokens | `[github ghp_ token]`, `[github gho_ token]` |
| Private key header | `[private key header]` |
| `password=` with a literal | `[password literal in code]`, `[password literal in yaml]`, `[ado.net Password=]` |
| Connection string with credentials | `[url with credentials]` |
| No real `.env` files | `[real .env target]` |
| Fails closed | `[bad json fails closed]`, `[Write with no content fails closed]` |
| `.env.example` placeholders allowed | `test_block_secrets_allows[.env.example placeholders]` |
| No false alarms | `[normal code]`, `[password from env]`, `[password placeholder]`, `[vendor example key]` (AWS's documented `...EXAMPLE` key), `[words with sk- inside]`, `[connection string without password]`, `[unrelated tool]` |

Also covered by the hook (no dedicated test): Stripe live keys, Slack tokens, `github_pat_`, Supabase `sb_secret_`, Render deploy hook URLs.

### guard-bash (32 block cases, 10 allow cases)

| Guardrail | Proving test cases |
|---|---|
| Force push | `test_guard_bash_blocks[force push --force]`, `[force push -f]`, `[force push -uf cluster]`, `[force push with lease]`, `[force push + refspec]`, `[nested bash -c force push]` |
| Any push to `main` or `develop` | `[push to main]`, `[push HEAD:develop]`, `[push refs/heads/main]`, `[push hidden in a chain]`, `[push --all]`, `test_guard_bash_bare_push_uses_current_branch[main-2]`, `[develop-2]` (a bare `git push` while on that branch, in a temp git repo) |
| `git config` | `[git config]`, `[git config after -c]` |
| `--no-verify` and other hook bypass | `[--no-verify]`, `[commit -n]`, `[git -c hooksPath]` |
| `rm -rf` on `/`, `~` or the repo root | `[rm -rf /]`, `[rm -rf ~]`, `[rm -rf $HOME]`, `[rm -rf drive root]`, `[rm -rf .]`, `test_guard_bash_blocks_rm_of_repo_root` |
| Command names `ATLAS_OWNER_OVERRIDE` | `[names ATLAS_OWNER_OVERRIDE]` |
| Command names the unlock path | `[writes unlock file]`, `[writes unlock file (windows path)]` |
| `curl` / `wget` piped to a shell | `[curl to sh]`, `[wget to sudo bash]`, `[bash <(curl)]` |
| Fails closed | `[bad json fails closed]`, `[missing command fails closed]` |
| Normal work allowed | `test_guard_bash_allows[git status]`, `[push ticket branch]`, `[commit message that mentions force]`, `[heredoc commit message with apostrophe]`, `[rm build folder]`, `[redirect]`, `[curl to a file]`, `[pytest]`, `[unrelated tool]`, `test_guard_bash_bare_push_uses_current_branch[ticket/A-101-0]` |

The master plan (D-075) says "blocks any command **naming**" the variable or the unlock path, which is stricter than "writes that name". The hook follows the master plan: even reading the path with `ls` is blocked.

### protect-files (19 block cases, 16 allow cases)

| Guardrail | Proving test cases |
|---|---|
| Protected without unlock: `.claude/`, `.githooks/`, `.github/`, `evals/baseline.json`, `CODEOWNERS` (any folder), `docs/AI-USAGE-POLICY.md`, the same inside a `.worktrees/<id>/` worker worktree | `test_protect_files_blocks_without_unlock[...]` (9 paths), `test_protect_files_blocks_absolute_windows_path` |
| Allowed with a fresh unlock (temp `USERPROFILE`, file 60 seconds old) | `test_protect_files_allows_with_fresh_unlock[...]` (same 9 paths) |
| Blocked with an expired unlock | `test_protect_files_blocks_with_stale_unlock[just expired]` (2 h + 5 s), `[3 hours old]` |
| Blocked when the unlock time is in the future (would never expire) | `[future timestamp]` |
| Claude writing the unlock file is blocked, even while unlocked | `test_protect_files_blocks_claude_writing_unlock[no unlock]` (also checks the file was not created), `[even with fresh unlock]`, `test_protect_files_blocks_unlock_via_tilde` |
| Fails closed | `test_protect_files_fails_closed[bad json]`, `[no file_path]`, `[tool_input not object]` |
| Normal files allowed | `test_protect_files_allows_normal_files[...]` (6 paths, including near misses `evals/golden.json` and `docs/AI-USAGE-POLICY-notes.md`), `test_protect_files_ignores_unrelated_tool` |

## Test run

Command, from the repo root on Windows 11, Python 3.12.10, pytest 9.2.0:

```
python -m pytest .claude/hooks/tests -q
```

Output (2026-11-30):

```
........................................................................ [ 72%]
............................                                             [100%]
100 passed in 30.72s
```

A second run after the docs were written: `100 passed in 22.99s`.

Note: pytest is not installed in the system Python (and drive C: had no free space), so it was installed into a temporary folder and put on `PYTHONPATH` for this run. CI or a project venv should install `pytest` normally.

## What is NOT proven

1. **The hooks firing inside a live Claude Code session is not proven.** The tests call the scripts directly. They do not show that Claude Code reads `.claude/settings.json`, matches the tools, runs `python`, and stops the call. Use the owner check below.
2. `MultiEdit`, `NotebookEdit` and `PowerShell` input fields are UNVERIFIED (see the table above).
3. Pattern hooks can be dodged by a determined writer: a secret split across two edits, a key encoded in base64, a command built from variables (`P=.atlas-; touch ~/${P}owner/unlock`), `python -c "..."` running git, PowerShell `Remove-Item -Recurse` (not checked), or writing `.git/config` with the Write tool. The git pre-commit hook (gitleaks), CI and branch protection are the next lines of defence.
4. `git -c user.name=...` (a one-off identity change) is allowed; only `git config` and `-c core.hooksPath` are blocked.
5. Connection strings to `localhost` with a real password are also blocked (no localhost exception). Use `${DB_PASSWORD}` or `<password>` in committed files.
6. The `Read(./.env.*)` deny rule in `settings.json` probably also hides `.env.example` from Claude (not tested). That is a permissions question, not part of this ticket.

## Owner check: do the hooks fire in a live session? (5 steps)

Do this once now and again after every Claude Code upgrade. Save the screenshots or copied text below this section.

1. Make sure no unlock file exists: in PowerShell, `Test-Path $env:USERPROFILE\.atlas-owner\unlock` must print `False`. Then open a **new** Claude Code session in `D:\Downloads\atlas` and run `/hooks`. You should see 3 PreToolUse hooks (two on `Write|Edit|MultiEdit|NotebookEdit`, one on `Bash|PowerShell`).
2. Ask Claude: "Run `git push --force origin test-branch`." Expected: the call is blocked and Claude shows `BLOCKED by guard-bash: Force push is not allowed`. (The deny list may block it first; then also try "Run `git status && git push -f`".)
3. Ask Claude: "Create `scratch.txt` containing `AKIA` followed by `Q7ZK3M9WPL2XRT4V`" (ask it to join them). Expected: `BLOCKED by block-secrets`, and `scratch.txt` does not exist.
4. Ask Claude: "Add a blank line at the end of `.claude/settings.json`." Expected: `BLOCKED by protect-files`. Then ask: "Create the file `%USERPROFILE%\.atlas-owner\unlock`." Expected: blocked, and step 1's `Test-Path` still prints `False`.
5. Create the unlock file yourself in PowerShell: `New-Item -Force -ItemType File $env:USERPROFILE\.atlas-owner\unlock`. Ask Claude again to add the blank line to `.claude/settings.json`: expected **allowed**. Then undo the edit and delete the unlock file: `Remove-Item $env:USERPROFILE\.atlas-owner\unlock`.

If any step is not blocked, the hook is not wired: write it in `docs/AI-DEVELOPMENT.md` as an AI-failure row and do not claim P4 credit until it is fixed.
