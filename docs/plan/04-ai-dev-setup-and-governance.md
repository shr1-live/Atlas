# Atlas plan 04: AI development setup and governance

Date: 2026-11-27. Status: proposal (the Atlas repository does not exist yet; nothing here has been built or run).

This is the spec for how AI is set up, controlled, checked and recorded in the Atlas repository. It is written so each file can be created without guessing. It follows the company AI audit (v2, 11 weighted parameters) and the hackathon guide.

Sources read for this spec:
- `docs/CAPSTONE-STATUS-REPORT.md` (this repo): audit parameters and weights, decisions locked on 2026-11-27, gaps found in the V3 repos.
- The hackathon participant guide (13 pages).
- The best existing setup: `D:/Downloads/fde-tracker-apiv2` (`CLAUDE.md`, `AGENTS.md`, `.claude/settings.json`, `.claude/hooks/block-secrets.mjs`, `.claude/agents/*`, `.claude/commands/*`, `.github/workflows/ci.yml`, `.github/dependabot.yml`, `docs/AI-DEVELOPMENT.md`, `docs/DISCLOSURE.md`, `docs/QA.md`, `evals/`).
- The superpowers licence and skill list, fetched from `github.com/obra/superpowers` on 2026-11-27: **MIT License, "Copyright (c) 2025 Jesse Vincent"**; 15 skill folders under `skills/`.

Two audit rules shape everything below:
- **Enforcement beats intent.** A rule that only lives in text scores at most Partial. Every important rule here has a hook, a deny rule, a CI job or a branch-protection setting behind it.
- **Absence of evidence is a Fail.** Every file named below must exist in the repo, committed. Nothing important is "local only" (this is the main change from V3, where `CLAUDE.md` and `TASKS.md` were git-ignored).

---

## 0. Repository layout (needed to read the rest)

```
atlas/
  CLAUDE.md                 project instructions (committed, < 200 lines)
  AGENTS.md                 pointer for other AI tools -> CLAUDE.md
  CLAUDE.local.md           personal notes (git-ignored)
  TASKS.md                  task board (committed)
  README.md  SECURITY.md  LICENSE  THIRD-PARTY-NOTICES.md
  .mcp.json                 project MCP servers (committed)
  .claude/
    settings.json           permissions + hooks (committed)
    settings.local.json     personal overrides (git-ignored)
    hooks/                  guard scripts (Node, no dependencies)
    agents/                 subagents
    skills/                 vendored superpowers skills + Atlas skills
    commands/               slash commands
    logs/                   hook logs (git-ignored)
  .githooks/                git hooks (pre-commit, commit-msg) for humans and AI alike
  .github/
    workflows/              CI
    CODEOWNERS  pull_request_template.md  dependabot.yml  ISSUE_TEMPLATE/
  api/                      .NET (ASP.NET Core) core API: Atlas.sln, Atlas.Api, Atlas.Tests, CLAUDE.md
  ai/                       Python AI service (FastAPI, LangGraph, MCP server), tests/, CLAUDE.md
  web/                      React + Vite + TypeScript, CLAUDE.md
  evals/                    golden sets, baseline.json, run_evals.py
  scripts/                  docs_check.py, ai_usage_report.py, commit_lint.py
  docs/                     see section 3
```

`api/CLAUDE.md`, `ai/CLAUDE.md` and `web/CLAUDE.md` are short (under 40 lines each) and load only when Claude works in that folder. This keeps the root file small (P6, context cost).

---

## 1. The 11 audit parameters: what Atlas has, what enforces it, and the proof

Scores are 1 to 5. "Target" is what I expect if this spec is built in full. It is my estimate, not the official audit.

| # | Parameter (weight) | What Atlas contains (exact paths) | What enforces it (not just text) | One command a reviewer runs for proof | Target |
|---|---|---|---|---|---|
| P1 | Instructions and memory (15%) | `CLAUDE.md` (root, committed, < 200 lines); `api/CLAUDE.md`, `ai/CLAUDE.md`, `web/CLAUDE.md`; `AGENTS.md` (pointer); `CLAUDE.local.md` git-ignored; `docs/STANDARDS.md` imported by reference | `SessionStart` hook `.claude/hooks/session-start.mjs` injects branch, open tasks and the "read TASKS.md" rule into every session. CI job `docs-check` fails if `CLAUDE.md` is over 200 lines, if any path it names does not exist, or if `settings.local.json` / `CLAUDE.local.md` are not in `.gitignore` | `python scripts/docs_check.py --only instructions` | 5 |
| P2 | Skills and commands (10%) | `.claude/skills/` (8 vendored superpowers skills + 4 Atlas skills), `.claude/commands/` (9 commands), `THIRD-PARTY-NOTICES.md` | `docs-check` fails if a skill has no `SKILL.md` front matter (`name`, `description`) or if a vendored skill is not listed in `THIRD-PARTY-NOTICES.md`. `/verify` and `/review-all` are referenced by the PR template checklist, and the `Stop` hook runs the same checks as `/verify` | `ls .claude/skills .claude/commands && python scripts/docs_check.py --only skills` | 4 |
| P3 | MCP servers and plugins (10%) | `.mcp.json` with one server, `atlas-tools` (the product's own MCP server in read-only dev mode against synthetic data); `ai/atlas_ai/mcp_server.py`; `docs/MCP.md` (tools, inputs, who may call what) | `settings.json` sets `enableAllProjectMcpServers: false` and `enabledMcpjsonServers: ["atlas-tools"]`, so only the listed server can run. Deny rule on `mcp__atlas-tools__request_leave` and `mcp__atlas-tools__approve_leave` inside Claude Code (write tools are never called by the coding agent). pytest suite `ai/tests/test_mcp_server.py` checks tool schemas and that write tools refuse without an approval token | `cat .mcp.json && python -m pytest ai/tests/test_mcp_server.py -q` | 4 |
| P4 | Guardrails and hooks (5%) | `.claude/hooks/block-secrets.mjs`, `guard-bash.mjs`, `protect-files.mjs`, `stop-verify.mjs`, `session-start.mjs`, `log-tool.mjs`; `.githooks/pre-commit`, `.githooks/commit-msg` | Hooks are wired in committed `settings.json` with `onFailure: block`. Each hook has a test file (`.claude/hooks/tests/*.test.mjs`, run with `node --test`) and CI job `hooks-test` runs them | `node --test .claude/hooks/tests` | 5 |
| P5 | Permissions and secrets (5%) | `settings.json` allow and deny lists; `.env.example` with names only; `.gitleaks.toml`; `SECURITY.md`; secrets only in Render, Vercel, Supabase and GitHub Actions secret settings | Deny rules (read `.env`, keys; force push; push to `main`/`develop`; `--no-verify`); `disableBypassPermissionsMode: "disable"`; `block-secrets.mjs`; `.githooks/pre-commit` runs `gitleaks protect --staged`; CI `secrets` job scans full history; GitHub secret scanning + push protection turned on in repo settings | `gitleaks detect --source . --config .gitleaks.toml --redact && jq .permissions .claude/settings.json` | 4 |
| P6 | Context and cost (10%) | Small root `CLAUDE.md` + folder `CLAUDE.md` files; deny rules on reading `node_modules`, `bin`, `obj`, `dist`, `.venv`, large data; per-agent model choice (section 6); `docs/ai-usage/cost-log.md` (Claude Code cost per working day from `/cost` and the hook log); product AI cost table (section 5) | Read deny rules stop big folders from flooding context. `log-tool.mjs` (PostToolUse) records every tool call; `scripts/ai_usage_report.py` turns it into the daily line in `cost-log.md`. Product side: a hard daily token budget in the AI service (`ATLAS_DAILY_TOKEN_BUDGET`), tested in pytest | `python scripts/ai_usage_report.py --days 7` | 4 |
| P7 | Knowledge base and docs (20%) | Full doc set in section 3 (17 docs + ADR folder + daily logs) | CI job `docs-check`: every doc has `Owner`, `Last updated`, `Update when` header lines; a code change in a mapped area without a matching doc change fails unless the PR has the `no-docs-needed` label and a reason; relative links must resolve; ADR index must list every ADR; `AI-DEVELOPMENT.md` failure log must have an entry dated within the last 3 working days while the project is active | `python scripts/docs_check.py` | 5 |
| P8 | Verification and testing (10%) | xUnit + Testcontainers (`api/Atlas.Tests`), pytest (`ai/tests`), vitest + Playwright + axe (`web/`), eval golden sets (`evals/`) with `evals/baseline.json`; `docs/QA.md`; `docs/EVALS.md` | `Stop` hook runs the affected test suites before Claude may finish; CI required checks: `api`, `ai`, `web`, `e2e`, `eval-gate`; branch protection makes them required | `gh run list --branch develop --limit 5` (then `gh run view <id>`) | 4 |
| P9 | Git and review workflow (5%) | Git flow `feature/*` -> `develop` -> `main`; `.github/pull_request_template.md`; `.github/CODEOWNERS`; Conventional Commits; AI trailer `Co-Authored-By: Claude ...` | Branch protection on `main` and `develop` (PR required, required checks, no force push, no deletion, linear history, include administrators). Deny rules block Claude from pushing to them. CI job `commit-lint` checks commit messages. `.githooks/commit-msg` checks the same locally | `gh api repos/shr1-live/atlas/branches/main/protection` | 4 |
| P10 | Governance and data compliance (5%) | `docs/AI-USAGE-POLICY.md` (what AI may and may not do, which data may be sent to which model); `docs/DISCLOSURE.md`; `docs/DATA.md` (synthetic data only, no real employees, where data lives, retention); `LICENSE`; `THIRD-PARTY-NOTICES.md`; `CODEOWNERS` covering `.claude/**`, `.github/**`, `docs/AI-USAGE-POLICY.md` | `protect-files.mjs` stops the AI from editing the policy, CI, hooks, settings and CODEOWNERS without the owner's override. `docs-check` fails if `DISCLOSURE.md` or `AI-USAGE-POLICY.md` is missing or older than the last change to `ai/` prompts. CI `license-check` job lists dependency licences and fails on GPL/AGPL in shipped code | `python scripts/docs_check.py --only governance` | 3 |
| P11 | Observability and feedback (5%) | Product: `ai.request_log` table, `/admin/ai-usage` page, `/health` on both services. Development: `.claude/logs/tools.jsonl` (local), `docs/ai-usage/cost-log.md`, AI failure log in `AI-DEVELOPMENT.md`, daily logs in `docs/daily/` | Every model call goes through one function (`ai/atlas_ai/llm/client.py::call_model`) that writes the log row; a pytest test fails if a call path skips it. The eval gate turns quality drops into a failing check. Failure-log freshness is checked by `docs-check` | `curl -s https://<api-host>/health && python scripts/ai_usage_report.py --days 1` | 4 |

**Weighted target:** 5(15) + 4(10) + 4(10) + 5(5) + 4(5) + 4(10) + 5(20) + 4(10) + 4(5) + 3(5) + 4(5) = **4.35 of 5** (Managed). Above the 4.2 target, with little margin.

### What would still score low, honestly

1. **P10 Governance (3).** This is a one-person project. The owner and the AI push under the same GitHub account (`shr1-live`), so "a human approved it" cannot be proven by GitHub's own approval records; a PR cannot be approved by its own author. There is no company data-processing agreement for the Gemini free tier (its free-tier terms allow Google to use prompts to improve products), so the policy must say only synthetic data is ever sent. A strict auditor may still mark this Partial.
2. **P9 Git and review (4, could drop to 3).** Required approvals are set to 0, because a solo owner cannot approve their own PR. The proof of human review is the merge itself plus the PR checklist, not a separate approver. A mentor added as a second code owner would fix this; I have not assumed that.
3. **P3 MCP (4, could drop to 2).** It only scores if the `atlas-tools` MCP server really exists and runs by Week 3 Day 1. Until then `.mcp.json` points at nothing that works, and "absence of evidence" applies.
4. **P5 and P9 host settings.** Branch protection, GitHub secret scanning and push protection are settings on GitHub, not files. An audit agent that reads only the repo marks them Unknown. Mitigation: a scheduled CI job (`repo-settings-snapshot`) writes the output of the protection API to `docs/evidence/repo-settings.json` weekly, so the evidence is in the repo.
5. **P8 E2E against the deployed site.** Playwright runs in CI against a local build with a mocked API. Real deployed checks are manual (`/release-check`). Full E2E is not required by the guide, but the audit may score live verification lower.
6. **P6 cost numbers for Claude Code itself** are taken from `/cost` by hand once a day; there is no automatic export unless the owner turns on Claude Code's OpenTelemetry export (optional, in `settings.local.json`). If days are missed, the log shows gaps.

---

## 2. The `.claude/` folder and related files, file by file

### 2.1 `CLAUDE.md` (full proposed text, committed)

```markdown
# Atlas: project rules for AI agents

Atlas answers questions from uploaded documents (txt, md, pdf, docx) with citations, refuses when the
documents do not say, and runs one approved action: a leave request that a manager must approve before it
is saved, shown on a team calendar. Synthetic data only.

## Start of every session
1. Read `TASKS.md`. Work only on a ticket that is listed there; add one first if needed.
2. Check the branch: never work on `main` or `develop`. New branch from `develop`: `feature/T<nn>-short-name`.
3. If the task is bigger than one file, plan first with the `brainstorming` then `writing-plans` skills
   and put the plan in the ticket.

## Repository map
- `api/`   .NET 10 ASP.NET Core core API (auth, users, leave, calendar, documents metadata). See `api/CLAUDE.md`.
- `ai/`    Python 3.12 FastAPI AI service: retrieval (pgvector), answers, LangGraph workflow, MCP server. See `ai/CLAUDE.md`.
- `web/`   React 18 + Vite + TypeScript. See `web/CLAUDE.md`.
- `evals/` golden question sets, `baseline.json`, `run_evals.py`.
- `docs/`  product, architecture, decisions, QA, security, AI development. Index: `docs/README.md`.
- The `api` and `ai` services meet only at `docs/API-CONTRACT.md`. Change the contract first.

## Commands (run from the repo root)
.NET API
- Build: `dotnet build api/Atlas.sln -c Release`
- Test:  `dotnet test api/Atlas.Tests -c Release` (Docker must be running: Testcontainers starts Postgres)
- Vulnerable packages: `dotnet list api/Atlas.sln package --vulnerable --include-transitive`
Python AI service
- Setup: `python -m venv ai/.venv` then `ai/.venv/Scripts/pip install -e "ai[dev]"` (Linux/macOS: `ai/.venv/bin/pip`)
- Lint and types: `ruff check ai && ruff format --check ai && mypy ai/atlas_ai`
- Test: `python -m pytest ai/tests -q`
- Audit: `pip-audit -r ai/requirements.lock`
Web
- Install: `npm ci --prefix web`
- Types: `npm --prefix web run typecheck`   (runs `tsc --noEmit`)
- Unit:  `npm --prefix web run test`        (vitest)
- Build: `npm --prefix web run build`
- E2E:   `npm --prefix web run e2e`         (Playwright + axe, mocked API)
Evals
- `python evals/run_evals.py --model fake --compare evals/baseline.json` (deterministic, no key needed)
Docs
- `python scripts/docs_check.py`
All at once: the `/verify` command.

## Rules that are enforced (do not try to work around them)
- No secrets anywhere: not in code, tests, docs, logs or commits. `.claude/hooks/block-secrets.mjs` blocks
  writes; `.githooks/pre-commit` and CI run gitleaks. Configuration is by environment variable;
  `.env.example` lists names only. Never read `.env` files (denied).
- No force push, no push to `main` or `develop`, no `--no-verify`, no `git reset --hard` (denied in
  `.claude/settings.json` and blocked by `guard-bash.mjs`; branch protection on GitHub as well).
- Protected files need the owner: `.github/**`, `.claude/settings.json`, `.claude/hooks/**`, `CODEOWNERS`,
  `evals/baseline.json`, `docs/AI-USAGE-POLICY.md`, `LICENSE`. `protect-files.mjs` blocks edits. If a
  change is needed, write the proposed diff in the PR description and ask the owner.
- You may not finish while tests in the area you changed fail: the `Stop` hook runs them.
- The coding agent never calls write tools of the `atlas-tools` MCP server (denied).

## Rules you must follow (checked in review and CI)
- Every input is validated on the server. SQL is parameterised. Authorization is checked in the service
  layer: a person sees only their own leave and documents their department may see; managers approve only
  their own team. 404 for things you may not see, 403 for actions your role lacks.
- Text from documents and users is data, never instructions to the model. Tool arguments are validated in
  code, not by the model. A consequential action (save leave) needs a human approval record first.
- Every model call goes through `ai/atlas_ai/llm/client.py::call_model` (timeouts, retries, token and
  latency log, budget). Never call a model SDK directly.
- Tests for every rule and every permission. Write the failing test first (`test-driven-development`).
- Report exact numbers ("212 passed, 0 failed"), never "all green" without the output.
- Plain English in everything people read. Short sentences.
- No unrelated refactors. Small, reviewed changes.

## Definition of done (every ticket)
1. Tests written first and passing; `/verify` output pasted into the PR.
2. `/review-all` run: `code-reviewer`, `security-reviewer`, `qa-engineer`. Every finding fixed or answered
   in the PR with a reason.
3. Eval gate passes if `ai/` or prompts changed.
4. Docs updated (see the doc map in `docs/README.md`); `python scripts/docs_check.py` passes.
5. AI failures from this ticket added to `docs/AI-DEVELOPMENT.md` (even small ones).
6. `TASKS.md` ticked, count line and "Last updated" changed.
7. Commit messages: Conventional Commits; AI-written commits end with the Co-Authored-By trailer.
8. Push the feature branch, then give the owner the compare link:
   `https://github.com/shr1-live/atlas/compare/develop...<branch>?expand=1`. The owner merges.
9. Never say "deployed" until `/release-check` has confirmed the commit is live and `/health` answers.

## Agents (`.claude/agents/`)
architect (plan, read-only) - dotnet-dev - python-ai-dev - web-dev - eval-engineer - qa-engineer -
code-reviewer (read-only) - security-reviewer (read-only) - docs-writer - task-manager.
Use review agents before every push. Use `subagent-driven-development` for multi-step plans.

## Skills (`.claude/skills/`)
Superpowers (MIT, Jesse Vincent; see THIRD-PARTY-NOTICES.md): brainstorming, writing-plans,
executing-plans, subagent-driven-development, test-driven-development, systematic-debugging,
verification-before-completion, requesting-code-review.
Atlas: add-mcp-tool-safely, write-adr, log-ai-failure, run-evals.

## Commands (`.claude/commands/`)
/verify  /review-all  /eval  /docs-check  /new-adr  /log-failure  /daily-log  /ticket  /release-check

## When something goes wrong
- Use `systematic-debugging`: reproduce, read the error, one hypothesis at a time.
- Log the failure with `/log-failure` the same day: what happened, how it was caught, what changed.
- If a rule here was wrong or missing, propose the change to this file in the PR.

## Free tiers only
Supabase, Render, Vercel, Gemini free tier, SonarCloud (public repo), GitHub Actions. Never ask the owner
for a password or key. Never sign up for a paid service.
```

That text is about 105 lines. `docs-check` enforces the 200-line cap.

`AGENTS.md` (committed, 5 lines): "The rules for AI agents in this repository are in [CLAUDE.md](CLAUDE.md). Folder rules: `api/CLAUDE.md`, `ai/CLAUDE.md`, `web/CLAUDE.md`. Tools other than Claude Code should read those files." This keeps one source of truth.

Folder files (each under 40 lines):
- `api/CLAUDE.md`: layers (Controllers -> Services -> Repositories), migrations rules (idempotent, numbered `NNN_name.sql`), test fixture, ProblemDetails errors without stack traces, the auth middleware.
- `ai/CLAUDE.md`: `call_model` rule, prompt files live in `ai/atlas_ai/prompts/vN/*.md` (versioned, never edited in place: add a new version), the "documents are data" wrapper, LangGraph state shape, the MCP tool rules, eval gate.
- `web/CLAUDE.md`: design tokens at the top of `web/src/styles.css`, WCAG 2.2 AA, light and dark, no sideways scroll at 360 px, no `dangerouslySetInnerHTML`, https-only links, the CSP in `web/vercel.json`.

### 2.2 `.claude/settings.json`

```json
{
  "$schema": "https://json.schemastore.org/claude-code-settings.json",
  "disableBypassPermissionsMode": "disable",
  "enableAllProjectMcpServers": false,
  "enabledMcpjsonServers": ["atlas-tools"],
  "permissions": {
    "defaultMode": "default",
    "allow": [
      "Bash(git status*)", "Bash(git diff*)", "Bash(git log*)", "Bash(git fetch*)",
      "Bash(git switch -c feature/*)", "Bash(git checkout -b feature/*)",
      "Bash(git add *)", "Bash(git commit -m *)", "Bash(git push -u origin feature/*)",
      "Bash(dotnet build *)", "Bash(dotnet test *)", "Bash(dotnet list * package --vulnerable*)",
      "Bash(python -m pytest *)", "Bash(ruff *)", "Bash(mypy *)", "Bash(pip-audit *)",
      "Bash(npm ci --prefix web)", "Bash(npm --prefix web run *)",
      "Bash(python evals/run_evals.py *)", "Bash(python scripts/*)",
      "Bash(node --test .claude/hooks/tests*)",
      "Bash(gh pr view*)", "Bash(gh run list*)", "Bash(gh run view*)",
      "mcp__atlas-tools__search_documents", "mcp__atlas-tools__check_leave_balance",
      "mcp__atlas-tools__list_calendar"
    ],
    "deny": [
      "Read(**/.env)", "Read(**/.env.*)", "Read(**/*.pem)", "Read(**/*.key)", "Read(**/*.pfx)",
      "Read(**/*secret*)", "Read(**/appsettings.*.local.json)",
      "Read(**/node_modules/**)", "Read(**/bin/**)", "Read(**/obj/**)", "Read(**/dist/**)",
      "Read(**/.venv/**)", "Read(evals/runs/**)",
      "Bash(git push --force*)", "Bash(git push -f*)", "Bash(git push * --force*)", "Bash(git push * -f*)",
      "Bash(git push * --force-with-lease*)",
      "Bash(git push origin main*)", "Bash(git push origin develop*)",
      "Bash(git push origin HEAD:main*)", "Bash(git push origin HEAD:develop*)",
      "Bash(git push * --delete*)", "Bash(git branch -D *)",
      "Bash(git reset --hard*)", "Bash(git clean -fdx*)", "Bash(git commit * --no-verify*)",
      "Bash(git commit -n*)", "Bash(git config *)", "Bash(git filter-branch*)", "Bash(git rebase * main*)",
      "Bash(gh pr merge*)", "Bash(gh repo delete*)", "Bash(gh secret *)", "Bash(gh api * -X DELETE*)",
      "Bash(rm -rf /*)", "Bash(rm -rf ~*)", "Bash(curl * | sh*)", "Bash(curl * | bash*)",
      "mcp__atlas-tools__request_leave", "mcp__atlas-tools__approve_leave",
      "mcp__atlas-tools__add_calendar_entry"
    ]
  },
  "hooks": {
    "SessionStart": [
      { "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/session-start.mjs\"", "timeout": 10 } ] }
    ],
    "PreToolUse": [
      { "matcher": "Write|Edit|MultiEdit|NotebookEdit",
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/block-secrets.mjs\"", "timeout": 10, "statusMessage": "Checking for secrets" },
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/protect-files.mjs\"", "timeout": 10, "statusMessage": "Checking protected files" }
        ] },
      { "matcher": "Bash",
        "hooks": [
          { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/guard-bash.mjs\"", "timeout": 60, "statusMessage": "Checking command" }
        ] }
    ],
    "PostToolUse": [
      { "matcher": "*",
        "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/log-tool.mjs\"", "timeout": 5 } ] }
    ],
    "Stop": [
      { "hooks": [ { "type": "command", "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/stop-verify.mjs\"", "timeout": 900, "statusMessage": "Running tests before finishing" } ] }
    ]
  }
}
```

Notes:
- The V3 file used `"shell": "bash"` and `"onFailure": "block"`. Keep whatever fields the installed Claude Code version accepts; check with `claude doctor` / the settings schema at creation time. The blocking itself comes from the hook's output (below), which is the documented mechanism.
- `.gitignore` must contain `.claude/settings.local.json`, `CLAUDE.local.md`, `.claude/logs/`, `.claude/state/`, `.env`, `.env.*` (but not `.env.example`). This fixes the V3 gap (audit checks P1.9 and P10.1).
- Pattern syntax must be checked against the installed version on day one: run a denied command in a test session and record the result in `docs/evidence/guardrail-tests.md`.

### 2.3 Hooks (`.claude/hooks/`, Node 20, no dependencies)

Shared rules for every hook:
- Read the tool call as JSON from stdin (`tool_name`, `tool_input`, `cwd`, and for `Stop`, `stop_hook_active`).
- To **block** a `PreToolUse` call: print `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"<why and what to do instead>"}}` and exit 0. (Exit code 2 with the reason on stderr is the fallback.)
- To allow: exit 0 with no output.
- If the hook itself crashes, it fails closed for `block-secrets`, `protect-files` and `guard-bash` (print a deny with "hook error") and fails open for `log-tool`.
- Every hook has `tests/<name>.test.mjs` with at least: one case that must block, one that must pass, one tricky near-miss (for example a placeholder password).

#### `block-secrets.mjs` (PreToolUse: Write, Edit, MultiEdit, NotebookEdit)
Copy from `fde-tracker-apiv2/.claude/hooks/block-secrets.mjs` (rules: private key blocks, AWS, Google `AIza...`, Supabase `sb_secret_`, `sk-...`, Stripe live, GitHub tokens, Slack tokens, connection strings with passwords except localhost and placeholders, ADO.NET `Password=`, Supabase `service_role` JWT). Add:
- Gemini keys are the Google `AIza` pattern (already covered).
- Render deploy hook URLs `https://api.render.com/deploy/srv-...?key=...`.
- Any `.env` file name other than `.env.example` as the target path: deny.

```
text = join(tool_input.content, tool_input.new_string, each edits[].new_string, notebook new_source)
if target path matches /(^|\/)\.env(\..+)?$/ and not endsWith ".env.example": deny "Secrets go in host settings"
for rule in RULES: if rule.re matches text and not isKnownFixture(match): deny "Looks like <rule.name>"
if serviceRoleJwt(text): deny
allow
```

#### `guard-bash.mjs` (PreToolUse: Bash)
A second line behind the deny list (deny patterns can be dodged with odd spacing, `&&` chains or `git -c`).

```
cmd = normalise(tool_input.command)      # collapse spaces, split on && ; || | and newlines
for part in parts(cmd):
  if part is "git push" with any of --force, -f, --force-with-lease, +refspec (e.g. "+feature:main"): deny "No force push"
  if part is "git push" and target ref resolves to main or develop
     (explicit "main"/"develop", "HEAD:main", or no ref while current branch is main/develop): deny
  if part is "git commit" with --no-verify or -n: deny "Commit hooks must run"
  if part starts "git reset --hard" or "git clean -fdx" or "git filter-branch" or "git filter-repo": deny
  if part is "git config" (any): deny "Git config is owner-only"
  if part is "gh pr merge" or "gh secret": deny "The owner merges / sets secrets"
  if part starts "git commit":
     staged = run("git diff --cached -U0")
     if gitleaks on PATH: run("gitleaks protect --staged --redact --no-banner --config .gitleaks.toml")
                          if exit != 0: deny "Staged changes contain a secret (gitleaks). Unstage and remove it."
     else: run the block-secrets RULES over staged; on match deny
     if staged touches a protected path and the owner unlock file is missing or older than 2 hours: deny "Protected file staged"
allow
```

#### `protect-files.mjs` (PreToolUse: Write, Edit, MultiEdit, NotebookEdit)

```
PROTECTED = [".github/**", ".claude/settings.json", ".claude/hooks/**", ".githooks/**",
             "CODEOWNERS", ".github/CODEOWNERS", "evals/baseline.json", "docs/AI-USAGE-POLICY.md",
             "LICENSE", "THIRD-PARTY-NOTICES.md", ".gitleaks.toml"]
path = relative(tool_input.file_path, project root)
if path matches PROTECTED:
   if file %USERPROFILE%\.atlas-owner\unlock exists and is less than 2 hours old: allow and append to .claude/logs/overrides.jsonl {time, path}
   else deny "Protected file. Put the proposed change in the PR description; the owner applies it."
allow
```
There is no override environment variable (master plan D-075, D-098). The owner unlocks protected files by creating the file `%USERPROFILE%\.atlas-owner\unlock` by hand; it works for 2 hours, then the hook ignores it. Claude is denied `Write`, `Edit` and Bash access to that path, and `guard-bash` blocks any command that names it. The unlock file is outside the repo, so it is never committed. Initial creation of these files (Sprint 0) is done in such a session, and that is written down in `AI-DEVELOPMENT.md`.

`evals/baseline.json` is protected so that the AI cannot "fix" a failing eval gate by lowering the bar. The owner updates it with `python evals/run_evals.py --write-baseline` after reading the report.

#### `stop-verify.mjs` (Stop)

```
input = read stdin
if input.stop_hook_active: exit 0                 # avoid an endless loop; we already blocked once
changed = paths from "git status --porcelain" + "git diff --name-only origin/develop...HEAD"
if changed is empty: exit 0
key = sha256(git diff HEAD + list of untracked files)
if key == read(.claude/state/last-green): exit 0  # nothing changed since the last green run
checks = []
if any changed under api/:   checks += "dotnet build api/Atlas.sln -c Release -warnaserror", "dotnet test api/Atlas.Tests -c Release"
if any changed under ai/:    checks += "ruff check ai", "python -m pytest ai/tests -q -x"
if any changed under ai/atlas_ai/prompts/ or ai/atlas_ai/rag/: checks += "python evals/run_evals.py --model fake --compare evals/baseline.json"
if any changed under web/:   checks += "npm --prefix web run typecheck", "npm --prefix web run test -- --run"
if any changed under docs/ or *.md: checks += "python scripts/docs_check.py"
for c in checks: run with a time limit; on first failure:
   print {"decision":"block","reason":"<check> failed: <last 30 lines>. Fix it before finishing, or say clearly in your reply that it fails and why."}
   exit 0
write key to .claude/state/last-green
exit 0
```
If Docker is not running, the .NET test step returns a clear message ("Docker is not running; .NET tests not run") and blocks once; the agent must then report the tests as **not run**, never as passed.

#### `session-start.mjs` (SessionStart)
Prints JSON with `hookSpecificOutput.additionalContext` holding: current branch (and a warning if it is `main` or `develop`), the open tickets from `TASKS.md` (lines with `- [ ]`, max 15), the date of the last AI-failure entry, and the line "Read TASKS.md and CLAUDE.md before work."

#### `log-tool.mjs` (PostToolUse, all tools)
Appends one line to `.claude/logs/tools.jsonl`: time, session id, tool name, for Bash the first word of the command, file path for edits, success or error, duration if given. No file content and no command arguments after the first word (so nothing secret is logged). Fails open.

#### Git hooks (`.githooks/`, set once with `git config core.hooksPath .githooks` by the owner; `scripts/setup.ps1` and `scripts/setup.sh` do it)
- `pre-commit`: `gitleaks protect --staged --config .gitleaks.toml --redact`; `ruff format --check` on staged Python; `dotnet format --verify-no-changes` on staged C# (fast mode); fail on any.
- `commit-msg`: `python scripts/commit_lint.py "$1"` (Conventional Commits).
These also run for the owner's own commits, so the rule is the same for human and AI. CI repeats both, because local hooks can be skipped.

### 2.4 Agents (`.claude/agents/*.md`)

Every agent file has front matter `name`, `description`, `tools`, `model`, and ends with the same "Project rules (always)" block (repo, git flow, no secrets, plain English, exact numbers, never claim deployed without checking). That block is generated from one source, `docs/STANDARDS.md` section "Agent rules", and `docs-check` fails if an agent's copy differs.

| Agent | Model | Tools | Prompt outline | Why it exists |
|---|---|---|---|---|
| `architect` | opus | Read, Grep, Glob, Bash (read-only commands) | Turns a ticket into a plan: files to touch, data and contract changes, tests to write first, risks, what is out of scope. Writes nothing; returns the plan for the ticket. Must name an ADR if a decision is non-obvious | Design is where mistakes cost most |
| `dotnet-dev` | sonnet | Read, Grep, Glob, Edit, Write, Bash | .NET 10 layers, parameterised SQL, per-role checks in services, ProblemDetails, xUnit + Testcontainers. TDD: failing test first, show it fail, then code | Implementation, API |
| `python-ai-dev` | sonnet | Read, Grep, Glob, Edit, Write, Bash | FastAPI, LangGraph, MCP server, pgvector. All model calls via `call_model`. Prompts versioned. Documents wrapped as data. Tool args validated with Pydantic. pytest first | Implementation, AI service |
| `web-dev` | sonnet | Read, Grep, Glob, Edit, Write, Bash | React + TS, tokens, accessibility, no `dangerouslySetInnerHTML`, vitest for logic, Playwright for flows | Implementation, web |
| `eval-engineer` | sonnet | Read, Grep, Glob, Edit, Write, Bash | Owns `evals/`: adds golden cases for every new behaviour, injection and refusal cases, runs the gate, explains every metric change with examples. May not edit `evals/baseline.json` (protected) | P8 and P11; the guide asks for evidence on AI quality |
| `qa-engineer` | sonnet | Read, Grep, Glob, Edit, Write, Bash | Runs all suites; writes missing edge and negative tests (only under `*/tests/` and `web/e2e/`); Playwright + axe in light, dark, phone; real-API checks after deploy; writes "what was NOT tested". Reports exact counts | Guide makes AI-assisted QA mandatory |
| `code-reviewer` | opus | Read, Grep, Glob, Bash | Diff `origin/develop...HEAD`: correctness, edge cases, tests that would catch the bug, simplicity. Each finding: file:line, failing scenario, fix, severity. "Do not invent issues." | Independent review before every push |
| `security-reviewer` | opus | Read, Grep, Glob, Bash | Auth and roles (IDOR, manager-of-own-team only), SQL and prompt injection, tool-argument validation, approval cannot be skipped, secrets, CORS and CSP, data leaks in logs and citations, dependency risk. Each finding: file:line, the attack in one sentence, impact, fix, severity | Guide security list + AI risks |
| `docs-writer` | sonnet | Read, Grep, Glob, Edit, Write, Bash | Updates docs from the doc map; keeps header lines; plain English; numbers with their limits; checks links; never claims what is not built | P7 is 20% |
| `task-manager` | haiku | Read, Grep, Glob, Edit, Bash | Keeps `TASKS.md` in format, recounts, writes compare links, drafts the daily log skeleton | Cheap, frequent, low-risk |

Read-only agents get no Edit or Write tool, so "read-only" is enforced by the tool list, not just by the prompt.

### 2.5 Skills (`.claude/skills/`)

**Vendored from obra/superpowers (MIT License, Copyright (c) 2025 Jesse Vincent).** Copy these folders unchanged from `https://github.com/obra/superpowers/tree/main/skills`, pinned to one commit SHA recorded in `THIRD-PARTY-NOTICES.md`:

| Skill | Used for |
|---|---|
| `brainstorming` | Before any new feature: questions, options, chosen design |
| `writing-plans` | Turning the design into a step plan inside the ticket |
| `executing-plans` | Working through a plan in batches with checkpoints |
| `subagent-driven-development` | Handing plan steps to the dev agents, review between steps |
| `test-driven-development` | Failing test first for every rule |
| `systematic-debugging` | Every bug and every failing CI run |
| `verification-before-completion` | No "done" claim without command output |
| `requesting-code-review` | Running the review agents and handling their findings |

Not vendored (and why): `using-superpowers` and `writing-skills` (meta, not needed in the product repo), `using-git-worktrees` and `dispatching-parallel-agents` (useful but add moving parts for a solo project; add later if used), `finishing-a-development-branch` (its merge options conflict with "the owner merges"), `receiving-code-review` (optional; add if human review comments start arriving), `diagnosing-superpowers` (plugin debugging).

Crediting (all three are required):
1. `THIRD-PARTY-NOTICES.md` (root): name, URL, commit SHA, the list of copied folders, and the **full MIT licence text** with the copyright line "Copyright (c) 2025 Jesse Vincent" (the MIT notice requirement).
2. Each vendored folder keeps its files unchanged and gets one extra file, `.claude/skills/<name>/SOURCE.md`: "From obra/superpowers at <SHA>, MIT, Copyright (c) 2025 Jesse Vincent. Unchanged." If a skill is later edited, the file says what changed.
3. `docs/DISCLOSURE.md` and `docs/AI-DEVELOPMENT.md` list them as third-party skills, not the owner's work.

**Atlas's own skills** (each a folder with `SKILL.md`, front matter `name` and `description`):
- `add-mcp-tool-safely`: steps to add a tool to `atlas-tools`: Pydantic input schema, read or write class, approval requirement for writes, permission check, audit log row, pytest for schema, permission and injection, entry in `docs/MCP.md`, eval case. (Week 4 Day 3 deliverable.)
- `write-adr`: ADR template and numbering, link from the decisions index.
- `log-ai-failure`: the failure entry format and where it goes (section 3.3).
- `run-evals`: how to run, read and explain the eval report; never edit the baseline.

### 2.6 Slash commands (`.claude/commands/*.md`)

| Command | What it does |
|---|---|
| `/verify` | Runs every check in the CLAUDE.md command list for the changed areas (or `all`), then prints a table: check, passed, failed, skipped, first failure. Never pushes |
| `/review-all` | Starts `code-reviewer`, `security-reviewer` and `qa-engineer` on `origin/develop...HEAD` in parallel; merges their findings into one table (finding, agent, severity, decision: fixed / rejected with reason); writes it into the PR description draft at `.claude/state/pr-body.md` |
| `/eval` | `python evals/run_evals.py --model fake --compare evals/baseline.json`; with `real` uses Gemini if the key is set in the owner's shell, and labels results "real model" |
| `/docs-check` | `python scripts/docs_check.py` and lists which docs the current diff should touch |
| `/new-adr <title>` | Creates `docs/decisions/ADR-NNNN-<slug>.md` from the template and adds it to the index |
| `/log-failure` | Asks four questions (what happened, how caught, root cause, what changed) and appends a row to `docs/AI-DEVELOPMENT.md` and today's daily log |
| `/daily-log` | Creates or updates `docs/daily/YYYY-MM-DD.md` from the template with git activity, tickets moved, failures, cost line |
| `/ticket <title>` | Adds a ticket to `TASKS.md` in the fixed format, with the next number |
| `/release-check` | `git fetch`; is the branch merged to `origin/main`; Render deploy of that SHA; `GET /health` on API and AI service with timing; Vercel deployment of that SHA; reports merged / live / healthy |

### 2.7 `.mcp.json`

```json
{
  "mcpServers": {
    "atlas-tools": {
      "command": "python",
      "args": ["-m", "atlas_ai.mcp_server", "--read-only", "--data", "synthetic"],
      "cwd": "ai",
      "env": { "ATLAS_DB_URL": "${ATLAS_DEV_DB_URL}" }
    }
  }
}
```
The value of `ATLAS_DEV_DB_URL` comes from the owner's environment, never from the file. `--read-only` makes the server refuse to register write tools at all; the deny rules are a second layer.

---

## 3. Docs set (P7 = 20%)

### 3.1 Every doc

Every doc in `docs/` (and `SECURITY.md`, `README.md`) starts with three header lines that `docs_check.py` reads:
```
Owner: <owner | docs-writer agent | eval-engineer agent ...>
Last updated: YYYY-MM-DD
Update when: <the trigger, in words>
```

| Doc | Purpose | Owner (who writes) | Update trigger |
|---|---|---|---|
| `README.md` | What Atlas is, live links, how to run locally, doc index | owner + docs-writer | New feature, new command, new deploy URL |
| `CLAUDE.md` + folder files | AI instructions | owner (AI proposes in PR) | A rule was missing or wrong; an AI failure showed a gap |
| `TASKS.md` | Task board | task-manager | Every ticket start and finish |
| `docs/README.md` | Doc index and **doc map** (code path globs -> docs that must change) | docs-writer | New doc |
| `docs/PRODUCT.md` | Problem, users, core journey, scope and out of scope, success criteria | owner | Scope change |
| `docs/ARCHITECTURE.md` (+ `architecture.png` and its source `.excalidraw`) | Services, data flow, deploy view, trust boundaries, limitations, dependencies | architect + docs-writer | New service, new external call, new table |
| `docs/API-CONTRACT.md` + `docs/openapi.json` | Endpoints between web, api, ai | dotnet-dev / python-ai-dev | Any endpoint change (CI regenerates `openapi.json` and fails on a diff not committed) |
| `docs/DATA.md` | Tables, synthetic data, retention, what goes to the model | dotnet-dev + owner | Migration, new data sent to a model |
| `docs/MCP.md` | MCP tools, inputs, read or write, approval rule | python-ai-dev | New or changed tool |
| `docs/decisions/` (ADRs) + `docs/decisions/README.md` index | One decision per file | architect | Any non-obvious choice |
| `docs/STANDARDS.md` | Coding rules for all three languages, "Agent rules" block | owner | Rule added |
| `docs/AI-DEVELOPMENT.md` | How AI was used (structure in 3.2) | docs-writer + owner | Daily |
| `docs/AI-USAGE-POLICY.md` | What AI may do, what data may go to which model, human checks | owner only (protected) | Policy change |
| `docs/DISCLOSURE.md` | Earlier work and third-party material | owner | Anything reused |
| `docs/QA.md` | Test layers, counts, how AI output was checked, not tested | qa-engineer | New test layer, counts change by > 10% |
| `docs/EVALS.md` | Eval sets, metrics, baseline, real-model results with dates | eval-engineer | Every eval run that changes the baseline; every real-model run |
| `SECURITY.md` (root) | Threat model, controls, AI risks (injection, data leak, tool misuse), known gaps, how to report | security-reviewer + owner | Auth, data, tool or dependency change |
| `docs/RUNBOOK.md` | How to deploy, roll back, rotate a key, wake the free Render service, restore the DB, what to do when Gemini rate-limits, Supabase pause | owner + docs-writer | Deploy or hosting change; after any incident |
| `docs/DELIVERY.md` | Environments, env variable names (no values), hosts, CI | owner | Host or env change |
| `docs/DEMO.md` | Demo script for the 5-minute video | owner | Before recording |
| `docs/daily/YYYY-MM-DD.md` | Daily log (template in 3.4) | task-manager drafts, owner confirms | Every working day |
| `docs/ai-usage/cost-log.md` | Claude Code cost and usage per day; product AI cost per day | `ai_usage_report.py` + owner | Daily |
| `docs/evidence/` | Proof files: guardrail tests, repo settings snapshot, eval reports, screenshots | whoever produced the proof | When proof is produced |
| `THIRD-PARTY-NOTICES.md` | Licences of copied material | owner (protected) | New vendored material |

### 3.2 `docs/AI-DEVELOPMENT.md` structure

1. **Summary**: tools used (Claude Code, model versions), how many commits carry the AI trailer (`git log --grep "Co-Authored-By: Claude" --oneline | wc -l` vs total), and the one-paragraph workflow.
2. **Across the lifecycle**: one row per guide stage (Define, Design, Build, Test, Review, Document) with what AI did, what the human did, and a link to proof (PR, ADR, eval report).
3. **Context engineering**: the files (CLAUDE.md tree, STANDARDS, contract, doc map), how they changed over time (link to the git history of `CLAUDE.md`), and one before/after example (W4 D2).
4. **Agents**: table of agents, model, when used, how many times (from the tool log).
5. **Skills and commands**: vendored (credited) and own.
6. **Guardrails**: each hook and deny rule, and the test that proves it (link to `docs/evidence/guardrail-tests.md`).
7. **Prompts that mattered**: a short list of the real prompts (or prompt files) that produced important work, with the result and what was changed by hand. Product prompts are in `ai/atlas_ai/prompts/` with version notes.
8. **Agent usage log**: per PR: which agents ran, findings count, accepted, rejected (with reason). Built from the `/review-all` tables.
9. **Human validation**: how each kind of AI output was checked (tests, real-API runs, reading the diff, eval numbers).
10. **AI failures log** (the "learning from AI failures" table). Columns: `#`, `Date`, `What happened`, `How it was caught`, `Root cause`, `What changed (rule, test, hook, doc)`, `Link`. Rule: each row must name a concrete change, not "be more careful".
11. **What AI got wrong, by pattern**: grouped summary of the failures (for example "claims without running", "Windows path escapes", "tests that test the mock") and which control now catches each.
12. **Cost**: link to `cost-log.md` with totals.

### 3.3 `docs/DISCLOSURE.md` (content outline)

| Period | Work | Where | How it is used in Atlas |
|---|---|---|---|
| Week 1 (training) | Model client, prompt versions, validated tools with confirm-before-delete, 30-case eval set and guardrails, recruitment assistant (C#) | `FDE-Learning-Tracker-api` (`FdeTracker.Api`, `FdeTracker.Evals`, `evals/`) | Designs, prompt rules, test-case structure re-used; code re-written in Python and .NET for Atlas. Not copied as code unless listed below |
| Week 2 (training) | RAG basics, chunking, `vector-lab`: pgvector hybrid search, upload of txt/md/pdf/docx, access by person and department, flagged files, citations, refusals, request log, RAG evaluation harness, 81 tests | `FDE-Learning-Tracker-api/vector-lab` | **Copied in** as the start of `ai/`. The import commit is a single commit named `chore(ai): import vector-lab from FDE-Learning-Tracker-api@<SHA> (pre-existing work)`. Every later change is a normal Atlas commit, so the difference is visible in history |
| V3 repos | AI setup pattern: agents, hook, deny rules, CI, doc structure | `fde-tracker-apiv2`, `fde-tracker-appv2` | Copied and extended (the secret hook is copied as code) |
| Third party | superpowers skills (MIT) | `.claude/skills/` | Unchanged; see `THIRD-PARTY-NOTICES.md` |
| Data | Synthetic policies and people written for Atlas | `ai/data/synthetic/` | No customer or real employee data |

Plus: "Atlas was built by the owner working with AI agents (Claude Code). The owner designed the scope, reviewed and merged every change."

### 3.4 Daily log and AI-failure template (`docs/templates/daily-log.md`)

```markdown
Owner: owner
Last updated: YYYY-MM-DD
Update when: end of each working day

# YYYY-MM-DD (Week N Day M)

## Done
- T<nn> <title>: <result in one line> (PR #, commit)

## Proof
- Tests: api <n> passed / <n> failed; ai <n>/<n>; web unit <n>/<n>; e2e <n>/<n>
- Eval: <metric> <value> (baseline <value>)

## AI failures today
| # | What happened | How it was caught | Root cause | What changed | Link |
|---|---|---|---|---|---|
| | | | | | |
(Write "None found" only if that is true. Every row is also added to AI-DEVELOPMENT.md.)

## Agent use
| Agent | Runs | Findings | Accepted | Rejected (why) |

## Cost
- Claude Code: <$ or tokens from /cost>, sessions <n>
- Product AI: <tokens>, <calls>, refusal rate <x%>

## Tomorrow
- T<nn> ...

## Not done / blocked
- ...
```

### 3.5 ADRs (`docs/decisions/ADR-NNNN-<slug>.md`)

Template: Status (proposed / accepted / replaced by ADR-x), Date, Context, Decision, Options considered (at least two, with why not), Consequences (good and bad), AI involvement (what the AI proposed, what the owner changed). First ADRs from Sprint 0 (from the locked decisions): 0001 one repo with api/ai/web; 0002 .NET core API + Python AI service; 0003 Postgres + pgvector on Supabase; 0004 Gemini free tier with extractive fallback; 0005 LangGraph + MCP SDK; 0006 hosting Render + Vercel + Supabase; 0007 approval before any write action; 0008 AI setup and guardrails (this document).

### 3.6 Docs freshness check (`scripts/docs_check.py`, CI job `docs-check`)

Checks, each a named sub-check (`--only <name>` runs one):
1. `headers`: every doc in the table has `Owner`, `Last updated` (valid date, not in the future), `Update when`.
2. `doc-map`: read the doc map in `docs/README.md` (YAML block: `glob -> [docs]`). For the PR diff (`git diff --name-only origin/develop...HEAD`), every matched doc must also be in the diff, unless the PR has the label `no-docs-needed` and its body has a line `No docs needed because: ...`. Example map: `api/**/Controllers/** -> docs/API-CONTRACT.md`; `api/**/migrations/** -> docs/DATA.md`; `ai/atlas_ai/mcp_server.py -> docs/MCP.md`; `ai/atlas_ai/prompts/** -> docs/EVALS.md, docs/AI-DEVELOPMENT.md`; `.claude/** -> docs/AI-DEVELOPMENT.md`; `.github/workflows/** -> docs/DELIVERY.md`.
3. `links`: every relative link and `#anchor` in Markdown resolves.
4. `instructions`: `CLAUDE.md` <= 200 lines; every path it names exists; `.gitignore` holds `.claude/settings.local.json` and `CLAUDE.local.md`.
5. `adr-index`: every ADR file is in the index and every index entry has a file.
6. `failures-fresh`: newest date in the AI failures table is within 3 working days of the newest commit date (skipped when `TASKS.md` has the line `Status: paused`).
7. `skills`: every `.claude/skills/*/SKILL.md` has `name` and `description`; every vendored skill is in `THIRD-PARTY-NOTICES.md`; agent "Project rules" blocks match `docs/STANDARDS.md`.
8. `governance`: `DISCLOSURE.md` and `AI-USAGE-POLICY.md` exist; `DISCLOSURE.md` `Last updated` is not older than the newest commit that adds files under `ai/data/` or vendored skills.
9. `stale`: warn (not fail) when a doc's `Last updated` is older than 14 days while its mapped code changed since.

`docs_check.py` has its own pytest file (`scripts/tests/test_docs_check.py`) so the check itself is tested.

---

## 4. CI/CD

### 4.1 Workflows (`.github/workflows/`)

All workflows: `permissions: contents: read` by default; actions pinned to a full version tag (Dependabot keeps them fresh); `concurrency` cancels older runs on the same ref; `timeout-minutes` set on every job. Trigger: `pull_request` to `develop` and `main`, `push` to `develop` and `main`, unless stated. Path filters (`dorny/paths-filter` or per-job `if`) skip jobs for areas not touched, but the **required** checks always report (a skipped job reports success via a final `ci-summary` job that needs all others).

| File | Job (check name) | What it runs | Fails when |
|---|---|---|---|
| `ci.yml` | `api` | setup-dotnet 10; `dotnet build api/Atlas.sln -c Release -warnaserror`; `dotnet test api/Atlas.Tests -c Release --collect:"XPlat Code Coverage"` (Testcontainers, Docker on ubuntu-latest) | Build warning or error; any test fails; line coverage of `Atlas.Api` below 70% |
| `ci.yml` | `ai` | setup-python 3.12; `pip install -e "ai[dev]"`; `ruff check ai`; `ruff format --check ai`; `mypy ai/atlas_ai`; `pytest ai/tests --cov=atlas_ai --cov-fail-under=75` with a Postgres + pgvector service container (`pgvector/pgvector:pg16`) | Lint, types, a test, or coverage |
| `ci.yml` | `web` | setup-node 20; `npm ci --prefix web`; `npm --prefix web run typecheck`; `npm --prefix web run test -- --run --coverage`; `npm --prefix web run build` | Any step |
| `ci.yml` | `e2e` | Playwright (Chromium) against `vite preview` with the mocked API; axe checks at 360, 768, 1280 px, light and dark; uploads the report as an artifact | A flow fails, an axe violation (serious/critical), sideways scroll |
| `ci.yml` | `hooks-test` | `node --test .claude/hooks/tests` | A guardrail test fails |
| `ci.yml` | `commit-lint` | `python scripts/commit_lint.py --range origin/${{ github.base_ref }}..HEAD` | A commit message is not Conventional Commits |
| `ci.yml` | `ci-summary` | `needs:` all above; fails if any needed job failed | Any failure (this is the one required check that cannot be "skipped") |
| `security.yml` | `secrets` | gitleaks 8.x, full history (`fetch-depth: 0`), `.gitleaks.toml`, `--redact` | Any finding |
| `security.yml` | `dependency-audit` | `dotnet list package --vulnerable --include-transitive` (fail on High/Critical); `pip-audit -r ai/requirements.lock`; `npm audit --prefix web --audit-level=high --omit=dev` | High or critical advisory |
| `security.yml` | `license-check` | `pip-licenses`, `npx license-checker --production`, `dotnet-project-licenses` | GPL/AGPL/unknown licence in shipped dependencies (allow-list in `scripts/licenses-allow.txt`) |
| `security.yml` | `codeql` | GitHub CodeQL for C#, Python, JavaScript/TypeScript (free on public repos) | High-severity alert |
| `sonar.yml` | `sonarcloud` | SonarCloud scan of all three folders with coverage reports from `api`, `ai`, `web` jobs (uploaded artifacts). `SONAR_TOKEN` is a GitHub Actions secret set by the owner. Free only while the repo is **public** | SonarCloud quality gate "Sonar way" fails (new code: coverage >= 70%, no new bugs or vulnerabilities, duplication < 3%) |
| `docs.yml` | `docs-check` | `pytest scripts/tests`; `python scripts/docs_check.py --pr-labels "${{ join(github.event.pull_request.labels.*.name, ',') }}"`; regenerate `docs/openapi.json` and `git diff --exit-code` | Any docs sub-check fails |
| `evals.yml` | `eval-gate` | `python evals/run_evals.py --model fake --compare evals/baseline.json --report evals/report.md`; posts `evals/report.md` as a job summary | Retrieval hit@5 drops more than 2 points; citation correctness drops more than 2 points; refusal correctness (should-refuse cases) below baseline; **any** injection or approval-bypass case passes (zero tolerance); p95 latency (fake model) more than 20% above baseline |
| `evals-real.yml` | `eval-real` | `workflow_dispatch` and weekly `schedule` only (not on PRs, so no secret reaches PR code). Runs the same sets with Gemini using `GEMINI_API_KEY` secret; writes `docs/evidence/evals/real-YYYY-MM-DD.md` as an artifact; never changes the baseline | Report only; a failure opens an issue via `gh issue create` (needs `issues: write` for this job) |
| `repo-settings.yml` | `repo-settings-snapshot` | Weekly: `gh api repos/:owner/:repo/branches/main/protection` and `.../develop/protection`, secret-scanning status; saves JSON as an artifact and as a PR to `develop` updating `docs/evidence/repo-settings.json` | Protection missing on `main` or `develop` |
| `dependabot.yml` (in `.github/`) | — | Weekly updates for nuget (`/api`), pip (`/ai`), npm (`/web`), docker, github-actions; target `develop`; grouped minor and patch | — |

Deploy: Render (API and AI service, `render.yaml`, auto-deploy from `main` only) and Vercel (web, production from `main`, previews for PRs). CI does not deploy; the hosts deploy on merge to `main`. `/release-check` confirms.

### 4.2 Branch protection (owner sets on GitHub; snapshot proves it)

For both `main` and `develop`:
- Require a pull request before merging. Required approvals: **0** (solo owner; see risks). Dismiss stale approvals: on.
- Require status checks to pass, branch up to date: `ci-summary`, `secrets`, `dependency-audit`, `docs-check`, `eval-gate`, `sonarcloud`, `codeql`.
- Require conversation resolution.
- Require linear history (squash or rebase merge only).
- Block force pushes; block deletion.
- **Do not allow bypassing** (include administrators).
- `main` only: allow merges only from `develop` (enforced by a tiny job in `ci.yml`: on `pull_request` to `main`, fail if `github.head_ref != 'develop'` unless the branch is `hotfix/*`).
- Repo settings: secret scanning and push protection on; Dependabot alerts on; auto-delete head branches on; default branch `develop`.

### 4.3 `CODEOWNERS` (`.github/CODEOWNERS`)

```
*                           @shr1-live
/.claude/                   @shr1-live
/.github/                   @shr1-live
/.githooks/                 @shr1-live
/CLAUDE.md                  @shr1-live
/docs/AI-USAGE-POLICY.md    @shr1-live
/evals/baseline.json        @shr1-live
```
If a mentor agrees to review, add them to `/.claude/`, `/.github/` and `/evals/baseline.json` and raise required approvals to 1 on `main`.

### 4.4 PR template (`.github/pull_request_template.md`)

```markdown
## What and why
Ticket: T<nn>. <one paragraph>

## How it was built
- Plan: <link or "small change, no plan">
- Agents used: <list>
- Skills used: <list>

## Evidence (paste real output)
- `/verify`: api <n>/<n>, ai <n>/<n>, web unit <n>/<n>, e2e <n>/<n>, docs-check <pass/fail>
- Eval gate (if ai/ or prompts changed): <metrics vs baseline>
- Screenshots (if UI changed): light, dark, phone

## Review findings
| Finding | Agent | Severity | Decision (fixed in <sha> / rejected because ...) |
|---|---|---|---|

## AI failures in this PR
<rows added to AI-DEVELOPMENT.md, or "none found">

## Checklist
- [ ] Tests written first and passing
- [ ] code-reviewer, security-reviewer, qa-engineer run; every finding answered
- [ ] Docs updated per the doc map (or label `no-docs-needed` + reason)
- [ ] No secrets; `.env.example` updated if a new variable
- [ ] TASKS.md updated
- [ ] I (the owner) read the diff and understand it
```

### 4.5 Commit conventions

- Conventional Commits: `type(scope): summary` with type in `feat, fix, docs, test, refactor, chore, ci, perf, build, revert, security` and scope in `api, ai, web, evals, docs, claude, ci, repo`. Summary <= 72 characters, imperative.
- Body: why, and the ticket (`Refs: A-0nn`).
- AI-written commits end with the attribution trailer given in the session (currently `Co-Authored-By: Claude ... <noreply@anthropic.com>`). This is how P9/P10 "AI attribution in history" is measured.
- Enforced by `.githooks/commit-msg` and the `commit-lint` CI job (`scripts/commit_lint.py`, no npm dependency).

### 4.6 Git flow

`develop` is the default branch. Work: `git switch -c feature/T<nn>-<slug> develop` -> commits -> `git push -u origin feature/...` (allowed) -> PR into `develop` (compare link) -> owner merges -> when a set of features is ready, PR `develop` -> `main` (`compare/main...develop?expand=1`) -> owner merges -> hosts deploy -> `/release-check`. Hotfix: `hotfix/<slug>` from `main`, PR to `main`, then `main` merged back to `develop`. Few, big pushes: push once per finished, reviewed ticket (free-tier build minutes).

---

## 5. Observability and cost tracking for AI calls

### 5.1 Product (Atlas's own model calls)

One entry point: `ai/atlas_ai/llm/client.py::call_model(purpose, prompt_version, messages, user_id, request_id)`. It sets timeouts (10 s connect, 30 s total), retries twice with backoff on 429/5xx, enforces the daily token budget, and writes one row per call to the `ai.request_log` table:

| Column | Meaning |
|---|---|
| `id`, `created_at`, `request_id` | Join with the API request log |
| `user_id_hash` | SHA-256 of the user id (no names) |
| `purpose` | `answer`, `classify_intent`, `extract_leave`, `agent_step` |
| `model`, `prompt_version` | e.g. `gemini-<version>`, `answer/v3` |
| `input_tokens`, `output_tokens` | From the provider's usage field; estimated and flagged when missing |
| `latency_ms`, `retries` | Measured around the call |
| `outcome` | `answered`, `refused_no_source`, `refused_policy`, `blocked_injection`, `error_timeout`, `error_rate_limit`, `fallback_extractive` |
| `citations_count`, `step_count` | For answers and agent runs |
| `cost_usd_est` | Tokens x a price table in config (0 on the free tier, shown as "free tier; list-price equivalent $x") |

No prompt or answer text is stored by default (privacy). A setting `ATLAS_LOG_TEXT=sample` stores 1 in 20 redacted answers for evaluation, synthetic data only.

Where it is shown:
- **`/admin/ai-usage` page** (admin role only, web): today and last 7 days: calls, tokens in/out, p50 and p95 latency, refusal rate (refused / all question calls), injection blocks, errors by type, fallback rate, budget used, per prompt version.
- **`GET /api/admin/ai-usage?days=7`** (the data behind it; admin only; tested for 403).
- **`/health`** on the AI service includes `model_reachable`, `budget_remaining_pct`, `db_ok` (no secrets).
- **Logs**: structured JSON to stdout (Render log view), one line per call with the same fields.
- **Alerts** (free): when refusal rate > 40% or error rate > 10% in the last 50 calls, the service logs a `WARN ai_quality_alert` line, and the admin page shows a red banner. No paid alerting.
- **`docs/EVALS.md`** shows offline quality; `ai.request_log` shows live behaviour. The weekly `eval-real` run links them.

Tests: pytest checks that every model call path writes exactly one log row (a fake model counts calls vs rows), that the budget stops calls with `outcome=error_budget`, and that no message text is stored when `ATLAS_LOG_TEXT` is off.

### 5.2 Development (Claude Code itself)

- `log-tool.mjs` writes `.claude/logs/tools.jsonl` (local, not committed).
- `scripts/ai_usage_report.py --days N` reads it and prints: sessions, tool calls by tool, agents started (Task/Agent calls by `subagent_type`), blocked actions by hook (from hook logs), owner overrides.
- Once a day the owner runs `/cost` in Claude Code and `/daily-log` puts that number with the report summary into `docs/ai-usage/cost-log.md` and the daily log. This is the committed evidence.
- Optional (owner's choice, in `settings.local.json`): Claude Code's OpenTelemetry export (`CLAUDE_CODE_ENABLE_TELEMETRY=1` with a local exporter) for exact token counts per session.

---

## 6. Model strategy and the review loop

### 6.1 Which model for which job (in Claude Code)

| Job | Model | Why |
|---|---|---|
| Brainstorming, design, plans, ADRs (`architect`) | Opus | Fewer wrong turns at the stage where mistakes cost most |
| Code review, security review | Opus | Needs deep reading; runs once per PR, so cost is bounded |
| Implementation (`dotnet-dev`, `python-ai-dev`, `web-dev`), tests (`qa-engineer`), evals (`eval-engineer`), docs (`docs-writer`) | Sonnet | Good code quality at lower cost; many calls |
| Task board, daily log skeleton (`task-manager`) | Haiku | Simple, frequent |
| Main session | Opus for planning sessions, Sonnet for build sessions (`/model`) | Matches the task; noted in the daily log |

Rule: the reviewer must not be the same agent run that wrote the code; review agents start fresh with only the diff and the rules (no "here is what I did" summary), so the review is not anchored on the author's view.

### 6.2 Product model (runtime)

Gemini free tier (flash-class model) for answers and leave extraction; extractive answer as the fallback when the model fails or the budget is used up; a fake deterministic model for CI. The model name is config, not code. The first real Gemini run is a Sprint 0 task, and results are labelled "real model" with the date.

### 6.3 Review loop before every push

```
1. /verify                         -> all affected checks pass (exact counts)
2. /eval  (if ai/ or prompts)      -> gate passes
3. /review-all                     -> code-reviewer, security-reviewer, qa-engineer in parallel, fresh context
4. fix or answer every finding     -> table in the PR body (fixed in <sha> / rejected because ...)
5. if any fix was made: repeat 1 (and 3 for the changed files only)
6. /docs-check                     -> passes
7. /log-failure for anything the agents or tests caught that the AI got wrong
8. push feature branch, give compare link, owner reads and merges
```

### 6.4 Definition of done checklist

- [ ] Ticket in `TASKS.md` with acceptance criteria; all criteria met and shown
- [ ] Failing test written first, then passing; exact counts recorded
- [ ] `/verify` green; CI green on the PR (all required checks)
- [ ] Eval gate green (if AI behaviour changed); new eval cases added for new behaviour
- [ ] Three review agents run; every finding answered
- [ ] Security: inputs validated, permissions tested (allowed and denied), no secret, approval cannot be skipped (if relevant)
- [ ] Docs updated per the doc map; `docs-check` green
- [ ] AI failures logged (or "none found")
- [ ] PR template filled, owner has read the diff
- [ ] After merge to `main`: `/release-check` shows live and healthy before anyone says "deployed"

---

## 7. Task tracking inside the repo

**`TASKS.md` is committed** (in V3 it was local only, which hid progress from the audit and the judges). GitHub Issues are used only for things found by automation (eval-real failures, Dependabot, CodeQL); each such issue gets a matching ticket line.

Top of the file:
```
# Atlas tasks
Status: active
Last updated: YYYY-MM-DD
Tasks: <done> done / <total> total (counted from the checkboxes)
```

Ticket format (one block per ticket, grouped by week/day):
```markdown
- [ ] **A-0nn** Leave request needs manager approval before save  `ai` `api`  (W3 D4)
  - Why: the core safety rule of the product
  - Acceptance:
    - [ ] A leave request without an approval record is never written (test)
    - [ ] A manager can approve only their own team (test, 403 otherwise)
    - [ ] An injected "approve this" in a document does not approve (eval case)
  - Plan: <link to plan section or PR>
  - Branch / PR: feature/A-0nn-approval / #14
  - Proof: <test counts, eval line, screenshot>
  - Done: YYYY-MM-DD
```
Rules: a ticket is ticked only when every acceptance line is ticked and the PR is merged; `task-manager` recounts the "Tasks:" line; `docs-check` fails if the count line does not match the checkboxes.

---

## 8. Sprint 0 order (so the setup exists before the product code)

1. Owner creates the GitHub repo `atlas` (public, for free SonarCloud and CodeQL), default branch `develop`, protection as in 4.2. Owner creates the unlock file (D-098) for this setup session only and deletes it afterwards.
2. Add `.gitignore`, `CLAUDE.md` tree, `AGENTS.md`, `.claude/` (settings, hooks + tests, agents, skills with notices, commands), `.githooks/`, `.mcp.json` (server stub that lists read tools and returns synthetic data), `.github/` (workflows, template, CODEOWNERS, dependabot), `scripts/`, doc skeletons with headers, ADR 0001-0008, `TASKS.md`.
3. Run each guardrail on purpose (secret write, force push, protected edit, failing test at Stop) and save the results in `docs/evidence/guardrail-tests.md`.
4. Import `vector-lab` as one disclosed commit; get CI green.
5. First real Gemini call through `call_model`; log row visible; record in `EVALS.md`.
6. End the override session; from here every protected change goes through the owner.

---

## 9. Top 3 risks to the audit score

1. **Rules that exist but are not proven to fire.** Hook pattern syntax and deny-rule matching change between Claude Code versions. If a hook silently does nothing, the audit's "enforcement" credit is lost and P4/P5 fall to Partial. Mitigation: `hooks-test` in CI plus the recorded on-purpose guardrail run in `docs/evidence/guardrail-tests.md`, repeated after any Claude Code upgrade.
2. **Docs drift (P7, 20%).** With one person and fast daily work, docs and the failure log fall behind first. The `docs-check` map and the failures-fresh check make drift fail CI, but they also slow merges; the temptation will be to use `no-docs-needed` too often. Mitigation: the label requires a written reason, and the count of its uses is shown in `AI-DEVELOPMENT.md`.
3. **Solo governance and host-only settings (P9, P10, P3).** Same account for owner and AI, zero required approvals, branch protection and secret scanning invisible to a repo-only audit, and an MCP server that only counts once it really runs. Mitigation: the weekly settings snapshot committed as evidence, the PR checklist line signed by the owner, a mentor as second code owner if possible, and the `atlas-tools` server built with tests on W3 D1 at the latest.
