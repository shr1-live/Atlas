# owner-install: ready-to-copy drafts for protected folders

Claude cannot write into `.github/`, `.claude/` or `evals/` (owner-locked, root `CLAUDE.md` rule 10). These are drafts. Unlock the folders as described in `docs/plan/00-master-plan.md` (D-098), copy, verify, then lock again. Run all commands from the repo root.

| Draft | Goes to | Copy command |
|---|---|---|
| `github-workflows/ci.yml` | `.github/workflows/ci.yml` (replaces the old file) | `cp owner-install/github-workflows/ci.yml .github/workflows/ci.yml` |
| `github-workflows/regression-gate.md` | stays here (a how-to); copy to `docs/evidence/` only if you want it there | none |
| `claude-skills/add-safe-tool/SKILL.md` | `.claude/skills/add-safe-tool/SKILL.md` | `mkdir -p .claude/skills && cp -r owner-install/claude-skills/add-safe-tool .claude/skills/` |
| `claude-skills/log-ai-failure/SKILL.md` | `.claude/skills/log-ai-failure/SKILL.md` | `cp -r owner-install/claude-skills/log-ai-failure .claude/skills/` |
| `eval-cases-new/*.json` (20 files) | `evals/cases/` | `cp owner-install/eval-cases-new/*.json evals/cases/` |
| `eval-thresholds-60.md` | the one-line change in `evals/thresholds.json` | edit `expected_case_count` from 40 to 60 |

## How to verify

1. YAML: `python -c "import yaml;d=yaml.safe_load(open('.github/workflows/ci.yml'));print(list(d['jobs']))"` should print `['python', 'dotnet', 'web', 'gitleaks', 'threat-suite']`. If installed, also run `actionlint`.
2. Evals: `python evals/run_evals.py` must print `cases=60 passed=60` and `gate=PASS`.
3. Skills: start Claude Code and check that `add-safe-tool` and `log-ai-failure` are listed.
4. CI: push a branch, open a PR, and check all five jobs. Then do the red run in `github-workflows/regression-gate.md`.
5. `python scripts/docs_check.py` and `python scripts/check-context.py` still pass.

## Things to know before you copy

- The old `ci.yml` calls `python evals/run_evals.py --fake-model`. Earlier the runner rejected that flag (`unrecognized arguments`). Since the W3 D5 pass the runner accepts `--fake-model` as a no-op (and `--real-model` needs `GEMINI_API_KEY`: without it exits 2 with a message, with it runs the real model; since W5-X2 the code exists but no real run has happened), so the old job no longer fails on the flag. The new file calls the runner without the flag, which is equivalent.
- Job names change. Old required checks: `hooks-test`, `ai`, `api`, `web`, `secrets`, `docs-check`, `eval-gate`. New jobs: `python` (hook tests, pytest, docs check, context check, eval gate), `dotnet`, `web`, `gitleaks`, `threat-suite`. Update the required status checks in branch protection (`docs/CI.md`) to the new names, or the old names will wait forever. `docs/CI.md` also needs the new job table.
- The old `sonarcloud` job is not in the draft (it needs `SONAR_TOKEN`; this draft uses no secrets). Keep it from the old file if you want it.
- Actions are pinned to the same major tags that `docs/CI.md` records as checked on 2026-11-30 (`checkout@v5`, `setup-python@v6`, `setup-node@v6`, `setup-dotnet@v5`, `gitleaks-action@v2`). For stronger pinning, replace each tag by a commit SHA.
- The Postgres service container is `postgres:16` with trust authentication and no password; the API tests drop schema `core`, so use only this throwaway container. The pgvector variants of the Python tests stay off (default suite).

## Validated vs only drafted

Validated: `ci.yml` parses with PyYAML (5 jobs, `permissions: contents: read`); the 20 eval cases pass in a copy with `expected_case_count` 60 (60 of 60, gate PASS).
Only drafted (not run): the GitHub Actions run itself (no push was allowed), `actionlint` (not installed), the red run, the skills (not loaded in a Claude Code session), `dotnet` and Postgres jobs (not run here on purpose).
