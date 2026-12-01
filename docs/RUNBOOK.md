# Atlas runbook

Owner: shr1-live. Last updated: 2026-11-30. Update when: a run command, hosting step, limit or demo step changes.

This runbook follows `plan/00-master-plan.md`, `plan/05-delivery-and-qa.md` and decision D-037. Steps marked **Planned** are not built or not run on this branch.

## Honest state today

- The API, web app and AI service can be started locally: `scripts/e2e_local.py` starts the API and the AI service and runs 48 steps (see `docs/evidence/w5-wiring.md`). They use a test signing key, not real Supabase.
- Nothing is deployed. There are no live URLs.
- `scripts/check-machine.ps1`, `scripts/docs_check.py` and the hook tests exist.
- `scripts/seed.py`, `scripts/wake.ps1`, `scripts/smoke.py` and both OpenAPI files are **Planned**.

## Local setup

| Step | Command or value | Status |
|---|---|---|
| Check machine | `powershell -File scripts/check-machine.ps1` | Built. Last run: 10 PASS, 6 WARN, 1 FAIL (C: low on space). |
| Python | Python 3.12, venv in `ai/.venv` | **Planned** for the AI service. |
| Local database | Native Postgres 16 with pgvector. Databases `atlas_dev` and `atlas_test` through `ATLAS_TEST_DB`. No local Docker. | **Planned**. |
| Caches on D: | `NUGET_PACKAGES`, `PIP_CACHE_DIR`, `UV_CACHE_DIR`, npm cache, `PLAYWRIGHT_BROWSERS_PATH`, `HF_HOME` | **Planned** from the setup ticket. |
| Start API, AI and web | No command exists yet | **Planned**. |

## Tests and checks

Run commands from the repository root.

| Check | Command | Status |
|---|---|---|
| Docs check | `python scripts/docs_check.py` | Built. Three checks: docs exist, links resolve, failure log is fresh. |
| Hook tests | `python -m pytest .claude/hooks/tests -q` | Built. Last run: 100 passed on 2026-11-30. |
| Seed data | `python scripts/seed.py --env local` | **Planned**. Run twice and compare counts. `--env prod` is refused unless `--i-know` is given. Poisoned documents stay local. |
| `vector-lab` tests | `python -m pytest ai/tests -q` | **Planned**. Plan target: 81 tests pass in CI. Earlier work is listed in `DISCLOSURE.md`. |
| API tests | `dotnet test api` | **Planned**. |
| Web tests | `npm --prefix web test` | **Planned**. |
| Eval runner | `evals/run_evals.py`, fake model in CI | **Planned**. |
| Smoke test | `python scripts/smoke.py <env>` | **Planned**. |
| Dependency audit | `pip-audit`, `npm audit --audit-level=high`, .NET vulnerable-package check | **Planned** in CI. |

A test result counts only with command output next to it. `QA.md` records the honest test state.

## Seed data (planned)

`scripts/seed.py` is **Planned**. The plan says:

- Fictional company "Example Ltd", 3 departments, 16 people, 3 managers, 1 admin.
- Balances, leave across two months and fictional holidays.
- 8 policy documents in txt, md, pdf and docx.
- 3 poisoned documents for injection tests. They load in the local stack only.
- Fixed random seed. Running twice gives the same counts.

Core rows go through the owner's connection in local and CI runs. Documents go through the AI ingest path. The script must not write `core` rows from Python.

## Demo plan

Milestones from the master plan. All are **Planned**.

| Milestone | Demo result |
|---|---|
| M0, Sprint 0 | Green CI, 81 old tests in CI, one real Gemini answer logged, free quota recorded with date. |
| M1, W3 D2 | "How many leave days do I have left, and can I carry them over?" gives balance, policy citation and trace. |
| M2, W3 D5 | Sign in, ask with citation, draft leave from a sentence, Send, manager approves, audit row, eval v1. |
| M3, W4 D5 | Production URL with the M2 journey and calendar. Rollback shown. |
| M4, W5 D3 | Real answers within quota, extractive after it, eval report. |
| M5, W5 D5 | Production URL, video, ZIP, all documents. |

The final video is a 5-minute demo. It is **Planned**. Before recording, wake Render and Supabase and pre-seed demo data. The shot list includes admin upload, cited answer, refusal, HR-only access, leave draft, manager approval, injection safety, AI build evidence and CI quality numbers.

## Cost and limits

From decision D-037. All values are planned. The quota numbers are set in A-007 and are not measured on this branch.

| Limit | Plan |
|---|---|
| Default answer | Extractive. Gemini is an upgrade only while quota is left. The UI says which one answered. |
| Daily counters | In Postgres, not in memory. One row per user per day and one project row. |
| Project cap | Measured free requests per day from A-007 minus 5 kept for demos. |
| Per-user model answers | Small share of the project cap. Proposal: 3 per day. After that, extractive. |
| Ask rate | 10 per minute per user. |
| Quota reset | Midnight Pacific time. |
| Model call | 8 s timeout, one retry on 5xx, 429 opens the circuit, temperature 0, at most 200 output tokens. |
| Retrieval | k 3 by default, max 10. MCP `top_k` is 1 to 5. |
| Cost estimate | `prompt_tokens * in_price + output_tokens * out_price` at paid list price. Real cost on free tier is 0. The estimate shows scale cost. |
| Exact free quota | UNVERIFIED. Public reports suggest about 20 requests per day. Record the measured value with its date. |

Free-tier facts checked in the plan: Supabase free pauses after about 7 days of low activity and has 500 MB per project. Render free sleeps after 15 minutes, gives 750 instance hours per workspace per month, and has 512 MB RAM and 0.1 CPU. Render log retention and the exact Gemini limits are UNVERIFIED. Vercel Hobby use for an internal hackathon is also UNVERIFIED.

## Rollback drill

**Planned for W4 D5. Not run.**

- Web: Vercel instant rollback to the previous deployment.
- Services: Render rollback to the previous deploy.
- Database: forward fix only. Migrations are additive. No column is removed in the release that stops using it.
- Before each production migration: `pg_dump` to `D:\atlas-backups\`. Synthetic data only. Never commit the dump.
- Backup and restore drill A-087: restore locally and compare counts.
- No pinger. A daily CI read query keeps Supabase awake.
- Before a demo, the owner runs `scripts/wake.ps1`. It calls `/health/ready` on both services. **Planned**.

## Key and incident notes

- Key rotation steps for the JWT check are **Planned** in A-099. The plan must record JWKS or shared secret, then test wrong, expired and foreign-project tokens.
- For a secret or security issue, follow `../SECURITY.md`. Do not paste a key into an issue or chat.
- AI failures are logged the same day in `AI-DEVELOPMENT.md`.
