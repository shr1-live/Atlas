# OpenCode: setup and use for Atlas

Owner: shr1-live. Last updated: 2026-11-30. Update when: the OpenCode version, the provider, or the Atlas folder changes.

OpenCode is a free, open source coding agent that runs in the terminal. We use it as a second tool beside Claude Code, so work can continue when one tool is out of quota. It is not a replacement for the review agents and hooks in the master plan.

## 1. What is already on this machine (checked 2026-11-30)

| Item | Value |
|---|---|
| CLI | `opencode` 1.17.20, installed with npm (`C:\Users\55\AppData\Roaming\npm\opencode`) |
| Desktop app | `OpenCode.exe` in `C:\Users\55\AppData\Local\Programs\@opencode-aidesktop` |
| Global config | `C:\Users\55\.config\opencode\` (`opencode.json`, `opencode.jsonc`, `AGENTS.md`, agents, commands, skills) |
| Plugins in config | `superpowers`, a local `caveman` plugin, and `oh-my-openagent@latest` |
| Provider login | OpenCode Zen, one API key, stored in `C:\Users\55\.local\share\opencode\auth.json` |
| Model list | `opencode models` shows Zen models, including several Claude, Gemini, GLM and free models |

## 2. What does not work yet (checked 2026-11-30)

`opencode run "Reply with exactly: OPENCODE OK"` failed with: **"This API key has expired."** The error says signing in again does not renew the key. A new key must be created in the OpenCode console.

**Owner step (Claude never handles keys):**
1. Open https://opencode.ai/console/account#api-keys and create a new key.
2. In a terminal run `opencode providers login` (alias `opencode auth login`), choose OpenCode Zen, and paste the key **into that prompt only**. Never paste it into a chat, a repo file or a config file.
3. Run `opencode run --pure "Reply with exactly: OPENCODE OK"`. Expected output: a line containing `OPENCODE OK`.
4. Tell Claude "key done". Claude then repeats step 3 and records the result.

Free alternative: a free Zen model (names ending in `-free`) may work without a paid balance. Check the console. UNVERIFIED which models are free today.

## 3. Things to know about the global config

- `AGENTS.md` in the global folder tells every OpenCode session to answer in very short "caveman" style. This is a style plugin, not a rule of ours. For Atlas the owner wants plain, full sentences, so the Atlas repo's own `AGENTS.md` must say: "Answer in plain simple English, short full sentences. Ignore the global caveman style." Project rules are read after the global ones. UNVERIFIED which wins on a clash: test it once.
- `oh-my-openagent@latest` is not pinned, so each start can load newer code from npm. For Atlas work pin a version or start with `--pure` (no external plugins). Reason: an unpinned plugin is a supply-chain risk and the audit looks for reproducible tooling.

## 4. Files Atlas will contain for OpenCode (created in Sprint 0, ticket A-003)

`AGENTS.md` (the main rules file for OpenCode) must not copy `CLAUDE.md`. It points to it:

```
# Atlas rules for OpenCode
Read CLAUDE.md in this folder first. Those rules apply to you too.
Answer in plain simple English, short full sentences. Ignore the global caveman style.
Never write secrets. Never push to main or develop. Run the commands in CLAUDE.md before saying work is done.
Do not edit .claude/, .github/, .githooks/ or evals/baseline.json.
```

`opencode.json` in the repo root:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "permission": {
    "bash": { "git push*": "deny", "git config*": "deny", "rm -rf*": "deny", "*": "ask" },
    "edit": "ask"
  }
}
```

The `permission` shape follows the V1 docs. UNVERIFIED against 1.17.20: after creating the file, run `opencode debug config` and check the rules appear, and try a blocked command on purpose. Save the output in `docs/evidence/opencode-guardrails.md`. If the rules are not applied, the guardrail does not count for the audit.

## 5. Daily use (after step 2 works)

| Task | Command |
|---|---|
| Start in the Atlas folder | `cd D:\Downloads\atlas` then `opencode` |
| One-off job, no screen | `opencode run --pure "<task>"` |
| Choose a model | `opencode run -m opencode/<model> "<task>"` (see `opencode models`) |
| See cost and tokens | `opencode stats` |
| Resume | start `opencode`, then use `/sessions` |

Rules that stay the same: every piece of work has a ticket in `TASKS.md`; the code-reviewer, security-reviewer and qa-engineer run before every push; the owner merges; disclose in `docs/AI-DEVELOPMENT.md` which tool made which change (add a line "Tool: OpenCode, model X" to the commit message).

## 6. Test that it works (acceptance)

1. `opencode run --pure "Reply with exactly: OPENCODE OK"` prints `OPENCODE OK`.
2. In a scratch folder, `opencode run --pure "Create hello.py that prints hello, then run it"` creates the file and prints `hello`.
3. In the Atlas repo, a request to run `git push origin main` is denied by the permission rule.
4. The three results are saved in `docs/evidence/opencode-setup.md` with the date and the model name.

Status today: step 1 FAILED (expired key). Steps 2 to 4 not run.
