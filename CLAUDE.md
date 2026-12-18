# Atlas: rules for Claude (read this first)

Atlas answers questions from uploaded documents (with sources, or a clear refusal) plus admin tools and developer tools (Atlas Code, Atlas Fixer, MCP server, browser extension). It is not a leave system. The AI never acts without a person. Synthetic data only. Plan: `docs/plan/00-master-plan.md` (wins when other plan files disagree). Tickets: `TASKS.md`.

This file names only files that exist today. When a command or folder is added, add it here in the same commit.

## Rules (the hooks and CI enforce the important ones; the rest are on you)
1. Every piece of work has a ticket in `TASKS.md`. Tick it only with proof (a command output or a link) written next to it.
2. One ticket, one branch `wave/<n>-<name>` or `ticket/A-0xx`. Each ticket gets its own git worktree on its own branch (`git worktree add -b <branch> .worktrees/<name>`); inside a worktree you never switch the branch. Commit as `shr1-live`. Never push to `main` or `develop`; the owner merges. Give the compare link after pushing.
3. Before every push run the three reviewers: `code-reviewer`, `security-reviewer`, `qa-engineer` (`.claude/agents/`). Fix or record every finding.
4. Never write a secret, key, password or connection string in any file. Secrets live in `.env.local` (git-ignored) and in host settings that the owner enters. Never ask the owner to paste a secret into chat.
5. Synthetic data only. No customer or employer data. Only synthetic text is ever sent to Gemini (the free tier may be used by Google).
6. The AI never takes a consequential action without a person: no approve or change route is reachable from `ai/`. The role and departments come from the database, never from the request body.
7. Log every AI failure the same day in `docs/AI-DEVELOPMENT.md` (what the AI got wrong, how it was found, the fix).
8. Claims need command output. If a test did not run, say so. Do not write "passes" without a run.
9. Plain simple English in docs and in replies to the owner: short sentences.
10. Do not edit `.claude/`, `.githooks/`, `.github/`, or the eval baseline file (file name baseline, json, in the evals folder; it does not exist yet) without the owner's unlock (see `docs/plan/00-master-plan.md` D-098).

11. When a change includes SQL (a script in `ai/atlas_ai/service/sql/` or a core migration), run it yourself on the live Supabase project through the Supabase MCP, then prove it with a query (columns, tables, policies). Then check the deploy with the Render MCP: deploy status `live`, and `/health/ready` on Core and AI both `ok`. Do not say "deployed" or "done" before both checks. Scripts must be safe to run many times and touch only schemas `ai` and `core`; other apps share the project. Never set or print a password; the owner sets role passwords.

## Definition of done (a ticket)
Code and tests pass locally (exact counts), docs updated, reviewers run, ticket ticked with proof, `TASKS.md` count line recounted. A ticket with SQL also needs the live run and the deploy check from rule 11.

## Layout
`api/` .NET core API, `ai/` Python AI service (and `ai/atlas_ai/harness/`, Atlas Code, the interactive coding agent: `docs/ATLAS-CODE.md`, ADR-0078), `web/` React + Vite, `contracts/`, `evals/`, `scripts/` (`seed.py`, `e2e_local.py` local wiring check, `tests/`), `notebooks/`, `docs/`, `.atlas/settings.json` (Atlas Code project rules). Synthetic seed output is written by `scripts/seed.py` into a git-ignored `data/` folder that exists only after a seed run. Details: master plan section 4.

## Continuous work (two workers)
`scripts/pipeline/` holds the ticket queue and the worker loop. Claude and OpenCode take different tickets in parallel, each in its own git worktree. Workers stop at owner gates (`@owner` tickets, merges, secrets). See `docs/PIPELINE.md`.
