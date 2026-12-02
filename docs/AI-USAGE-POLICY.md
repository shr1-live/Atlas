# AI usage policy

Owner: shr1-live (repo owner)
Last updated: 2026-11-30
Update when: a new AI tool, model or data type is added; a rule changes; an approval step changes.

## Rules

1. Synthetic data only. Never send real customer, employee or employer data to any model or AI tool.
2. The Gemini free tier may be used by Google (for example to improve its products). So only synthetic text goes to Gemini. Nothing private, ever.
3. Keys live only in `.env.local` (git-ignored) and in host settings that the owner enters. Never in code, docs, logs, tests or chat. Never paste a key to an AI.
4. The AI can never approve leave. A person approves. No approve route is reachable from `ai/`.
5. Role and department come from the database, never from the request body or from AI output.
6. Free tiers only. If a tool needs payment, ask the owner first.

## Who approves what

| Thing | Who approves |
|---|---|
| Merge to `develop` or `main` | Owner only |
| Edits to `.claude/`, `.githooks/`, `.github/`, `evals/baseline.json` | Owner unlock (master plan D-098) |
| New AI tool, model or MCP server | Owner |
| Secrets and host settings | Owner enters them by hand |
| Ticket marked done | Worker, with proof written next to it |
| Leave request in the product | The manager, a person |

## How AI failures are logged

Every AI failure is written the same day in `docs/AI-DEVELOPMENT.md`: what the AI got wrong, how it was found, and the fix. Failures in the product (bad answer, wrong source, wrong refusal) also become a case in `evals/cases`.

## Tools in use

- Claude Code: main coding tool. Rules in `CLAUDE.md`, agents and commands in `.claude/`. Three reviewers run before every push.
- OpenCode: second worker, takes different tickets. Config in `opencode.json`, rules in `AGENTS.md`.
- Both run in their own git worktrees. See `docs/PIPELINE.md`.

## Checks

- `.githooks/pre-commit` scans staged files with gitleaks. Without gitleaks the commit is blocked. The bypass variable `ATLAS_ALLOW_NO_GITLEAKS=1` is for one commit only and must never be set permanently.
- Claims need command output. If a test did not run, say so.
