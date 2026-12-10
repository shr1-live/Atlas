# CI

Owner: shr1-live
Last updated: 2026-12-07
Update when: a workflow in `.github/workflows/` is added, renamed or changed; a secret is added; branch protection changes.

Workflows: `ci.yml` (every PR and push to `main`/`develop`), `security.yml` (PR and weekly), `evals-real.yml` (manual only).
Every job skips cleanly (green, with a log line) while its folder or file does not exist yet. Every workflow has `permissions: contents: read` (CodeQL adds `security-events: write` for its own job only).

## Jobs

| Job (workflow) | When it runs | What it blocks | Secrets |
|---|---|---|---|
| `hooks-test` (ci) | PR, push | Merge, if `.claude/hooks/tests` exists and `pytest` fails | none |
| `ai` (ci) | PR, push | Merge, if `ai/tests` exists and pytest fails (Python 3.12, `ai/requirements.lock` if present) | none |
| `api` (ci) | PR, push | Merge, if `api/Atlas.sln` exists and `dotnet test` fails (.NET 10) | none (DB for tests is a CI service container, added by the API ticket) |
| `web` (ci) | PR, push | Merge, if `web/package.json` exists and `npm ci`, `tsc --noEmit`, build or tests fail (Node 22) | none |
| `secrets` (ci) | PR, push | Merge, if gitleaks finds a secret in full history (`.gitleaks.toml`) | `GITHUB_TOKEN` (automatic) |
| `docs-check` (ci) | PR, push | Merge, if `scripts/docs_check.py` exists and fails | none |
| `eval-gate` (ci) | PR, push | Merge, if `evals/run_evals.py` exists and `--fake-model` fails | none |
| `sonarcloud` (ci) | PR, push | Nothing (NON-required, `continue-on-error`); skipped when `SONAR_TOKEN` is empty | `SONAR_TOKEN` |
| `audit` (security) | PR, weekly (Mon 05:17 UTC), manual | Merge only if you make it required; runs pip-audit, `npm audit --audit-level=high`, `dotnet list package --vulnerable` for the parts that exist | none |
| `codeql` (security) | PR, weekly, manual, only when the repo is public (`github.event.repository.private == false`) | Merge only if you make it required | none |
| `evals-real` (evals-real) | Manual (`workflow_dispatch`) only, never on PR | Nothing; skips when `GEMINI_API_KEY` is empty | `GEMINI_API_KEY` |

Not in the table: a database migration job using `DATABASE_URL_MIGRATE` is planned (decision D-022) but is not in these files yet. Daily keep-warm job (D-090) is also not added yet. Both belong to later tickets.

## Action versions and how they were checked

Major tags below were checked on 2026-11-30 with `git ls-remote --tags https://github.com/<owner>/<repo>.git` (the tag `vN` exists):

- `actions/checkout@v5` (v5, v6, v7 exist)
- `actions/setup-python@v6` (v5, v6, v7 exist)
- `actions/setup-node@v6` (v5, v6, v7 exist)
- `actions/setup-dotnet@v5` (v4, v5, v6 exist)
- `gitleaks/gitleaks-action@v2` (v1, v2, v3 exist)
- `SonarSource/sonarcloud-github-action@v5` (v3, v4, v5 exist)
- `github/codeql-action/init@v4` and `analyze@v4` (v2, v3, v4 exist; the tag is on the repo `github/codeql-action`)

UNVERIFIED: that each major tag works with these exact inputs (not run on GitHub yet), that `gitleaks-action@v2` needs no licence for a personal-account repo (a licence is required for organisation repos), that the SonarCloud action's inputs and a `sonar-project.properties` file are right (the properties file does not exist yet), and that the CodeQL `csharp` `build-mode: none` works for .NET 10. Pins are major tags, not commit SHAs.

`actionlint` was not installed on the machine that wrote these files, so it was not run. YAML was parsed with PyYAML only.

## Python lock files (`ai/*.lock`)

Three pinned files hold the whole dependency closure (every transitive package, `name==version`, no hashes):

| File | Built from | Used by |
|---|---|---|
| `ai/requirements.lock` | `requirements-service.txt` + `requirements.txt` (service, MCP, pytest) | CI `ai` and `eval-gate` jobs, `evals-real`, and the `audit` job (`pip-audit -r ai/requirements.lock`) |
| `ai/requirements-service.lock` | `requirements-service.txt` | Runtime reference for the service image |
| `ai/requirements-agent.lock` | `requirements-agent.txt` | Agent-only closure (pydantic) |

Regenerate after any change to a `requirements*.txt` (from the repo root, in the working venv):

```
pip install -r ai/requirements-service.txt -r ai/requirements.txt
python scripts/make_lock.py          # rewrites the three files
python scripts/make_lock.py --check  # exit 1 when a lock file is stale
```

`make_lock.py` walks the installed closure with `importlib.metadata` and evaluates markers as Linux on Python 3.12 (the CI target), so Windows-only packages (`colorama`, `pywin32`) are left out. The `pgserver` test dependency is not locked (pg tests skip without it). Audit a lock with `pip-audit -r ai/requirements.lock` (add `--no-deps --disable-pip` for a fast run, valid because the file is the full closure). Results: `docs/evidence/dependency-audit.md`.

## Local Python hygiene check

`python scripts/check_python.py [--strict]` runs `compileall` and `pyflakes` on `ai/atlas_ai`, `evals` and `scripts` (tests and `ai/vector_lab` are left out on purpose). `pyflakes` is pinned in `ai/requirements-test.txt`. It is not in CI yet: adding it needs a `.github` change (see `docs/evidence/owner-needed-changes.md`).

## OWNER steps (GitHub settings; cannot be done by Claude)

- [ ] OWNER: Decide repo visibility (D-077). CodeQL runs only if public.
- [ ] OWNER: Add secrets in Settings > Secrets and variables > Actions: `SONAR_TOKEN` (optional), `DATABASE_URL_MIGRATE` (when the migration job is added), `GEMINI_API_KEY` (only for `evals-real`). Never paste them in chat or files.
- [ ] OWNER: Branch protection on `main` and `develop` (D-076): PR required, 0 approvals, required status checks `hooks-test`, `ai`, `api`, `web`, `secrets`, `docs-check`, `eval-gate` (NOT `sonarcloud`), no force push, no deletion. On a private free account this may be unavailable; then owner-only merges are the control (say so in `SECURITY.md`).
- [ ] OWNER: Turn on secret scanning and push protection (Settings > Code security).
- [ ] OWNER: Turn on Dependabot alerts and security updates.
- [ ] OWNER: Run `git config core.hooksPath .githooks` locally.
- [ ] OWNER: Save a screenshot or `gh api repos/shr1-live/atlas/branches/main/protection` output as evidence.
