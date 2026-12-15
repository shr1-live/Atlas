# Atlas runbook

Owner: shr1-live. Last updated: 2026-12-04. Update when: a run command, hosting step, limit or demo step changes.

This runbook follows `plan/00-master-plan.md`, `plan/05-delivery-and-qa.md` and decision D-037. Steps marked **Planned** are not built or not run on this branch.

## Honest state today

- The API, web app and AI service run locally. `scripts/e2e_local.py` starts the real .NET API and the real Python AI service and runs 48 steps (48 of 48 passed; see `docs/evidence/w5-wiring.md`). They use a generated test signing key, not real Supabase, and the AI service has no model, so answers are extractive.
- Nothing is deployed. There are no live URLs and no CI run. Deploy files in `deploy/` are drafts that never ran on a host.
- No real Gemini call was made. Every eval number is from a fake model.
- Built and run locally: `scripts/check-machine.ps1`, `scripts/docs_check.py`, `scripts/check-context.py`, `scripts/seed.py`, `scripts/e2e_local.py`, the hook tests, `evals/run_evals.py`, and `deploy/smoke.py` (tested against a stub server only).
- Still **Planned** (files do not exist): `scripts/wake.ps1`, `scripts/make-submission.ps1`, a single command that starts the whole real stack for a browser, and the AI service OpenAPI file.

## Local setup

| Step | Command or value | Status |
|---|---|---|
| Check machine | `powershell -File scripts/check-machine.ps1` | Built. Last recorded run: 10 PASS, 6 WARN, 1 FAIL (C: low on space). Not re-run on 2026-12-03 |
| Python | Python 3.12. The test runs use a venv outside the repo (`D:/Temp/atlas-venv`); install `ai/requirements-test.txt` (service: `ai/requirements-service.txt`) | Built |
| Local database | A throwaway Postgres 16 with pgvector on loopback. The .NET tests and `e2e_local.py` read its connection from the environment variable `ATLAS_TEST_DB`. No local Docker. Never point it at a real database | Built. Used on a scratch server on port 64085 |
| Caches on D: | `NUGET_PACKAGES`, `PIP_CACHE_DIR`, `UV_CACHE_DIR`, npm cache, `PLAYWRIGHT_BROWSERS_PATH`, `HF_HOME` | Owner's machine setting |
| Core API | `dotnet run --project api/Atlas.Api -- migrate`, then `-- seed`, then `dotnet run --project api/Atlas.Api`. Needs `ConnectionStrings__Core`, `Auth__Issuer`, `Auth__Audience`, `Auth__JwksUrl`, `Cors__Origins__0` (names only, `deploy/ENVIRONMENT.md`). Behind a hosting proxy also set `Proxy__ForwardedHeaders=true` (default off; locally leave it off) so the rate limiter sees each caller's own address | Built. Started by `e2e_local.py` |
| AI service | `python -m uvicorn --factory atlas_ai.service.main:create_app_from_env --port 8200` from `ai/` with `SUPABASE_JWKS_URL` set (more names in `ai/README.md` and `deploy/ENVIRONMENT.md`). Memory store by default; `ATLAS_STORE=pg` with `ATLAS_DB_URL` for Postgres | Built. Started by `e2e_local.py` |
| Web, fake data | `cd web && npm run dev:mock` | Built |
| Web, real services | `npm run dev` with `VITE_CORE_URL`, `VITE_AI_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` set (names in `web/.env.example`, public settings only) | Built, never run in a browser against the real services |
| Start API, AI and web together | No single command | **Planned** |

## Tests and checks

Run commands from the repository root. Run the .NET and end-to-end commands one after the other: they rebuild the schema of the same scratch Postgres. Counts below are the last known results on the integration branch; the full list with sources is in `QA.md`.

| Check | Command | Last known result |
|---|---|---|
| Docs check | `python scripts/docs_check.py` | Built. Three checks: docs exist, links resolve, failure log is fresh |
| Context check | `python scripts/check-context.py` | Built. Checks the paths named in the 9 context files |
| Hook tests | `python -m pytest .claude/hooks/tests -q` | 100 passed (2026-12-03) |
| Python tests | `python -m pytest ai/tests scripts/tests -q` | 754 passed, 140 skipped (reported 2026-12-04). The skips are Postgres variants; `ATLAS_TEST_PG=1` runs them (10+ minutes) |
| Seed data | `python scripts/seed.py --check` | Built. Runs the seed twice and compares counts and file hashes. `--env prod` is refused without `--i-know` |
| .NET tests | `ATLAS_TEST_DB=... dotnet test api/Atlas.sln` | 214 total, all passed (2026-12-03) |
| Web tests | `cd web && npx tsc --noEmit && npm test && npm run build` | 122 tests (reported 2026-12-04), type check and build pass |
| End to end (local) | `ATLAS_TEST_DB=... python scripts/e2e_local.py` | 48 of 48 steps |
| Eval runner | `python evals/run_evals.py` (fake model; restore `evals/results` afterwards with `git restore evals/results`) | 40 of 40 cases, gate PASS. `--real-model` is not built and exits 2 |
| Smoke test | `python deploy/smoke.py --api <url> --ai <url>` | Built as a draft, tested against a stub server only. Never run on a host |
| Dependency audit | `pip-audit`, `npm audit --audit-level=high`, `dotnet list package --vulnerable --include-transitive` | Run by hand once on 2026-12-03 (`docs/evidence/dependency-audit.md`). **Planned** in CI |

A test result counts only with command output next to it. `QA.md` records the honest test state.

## Seed data

`scripts/seed.py` is built (`--check` passed on 2026-12-03). The Core API has its own seed command, `dotnet run --project api/Atlas.Api -- seed`, and the AI service in memory mode loads a fake corpus at start. What `seed.py` holds:

- Fictional company "Example Ltd", 3 departments, 16 people, 3 managers, 1 admin.
- 32 balances, 8 requests, 6 holidays and 8 policy documents (the counts `seed.py --check` printed on 2026-12-03).
- 3 poisoned documents for injection tests. They stay local and are excluded in `--env prod`.
- Fixed random seed. Running twice gives the same counts (`--check` verifies it).

Core rows go through the Core API. Documents go through the AI ingest path. The script does not write `core` rows from Python.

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

From decision D-037. Most values are the plan. Two are in the code today: ask 10 per minute per person and 3 model answers per person per day (`ai/atlas_ai/service/config.py`). The quota numbers are set in A-007 and are not measured on this branch.

| Limit | Plan |
|---|---|
| Default answer | Extractive. Gemini is an upgrade only while quota is left. The UI says which one answered. |
| Daily counters | In Postgres, not in memory. One row per user per day and one project row. |
| Project cap | Measured free requests per day from A-007 minus 5 kept for demos. |
| Per-user model answers | Small share of the project cap. Proposal: 3 per day. After that, extractive. |
| Ask rate | 10 per minute per user. |
| Quota reset | Midnight Pacific time. |
| Model call | Plan: 8 s timeout, one retry on 5xx, 429 opens the circuit, temperature 0, at most 200 output tokens. Built and tested with a fake transport only (temperature 0, output cap, retries, circuit breaker; timeouts are not retried). The service builds the client only when `GEMINI_API_KEY` is set; without it, it starts with no model and answers extractively. |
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

## Error tracking

Off until a DSN is set. With no DSN, nothing starts and no request goes to Sentry. **Not yet turned on** on any host.

**Turn it on.** Make a free Sentry account and three projects, one per part: React (web), Python FastAPI (AI service), ASP.NET Core (API). Each project shows a DSN. Paste it into the host settings (never into chat or a file):
- Vercel, web: `VITE_SENTRY_DSN`, then redeploy (read at build time).
- Render, atlas-ai: `SENTRY_DSN`.
- Render, atlas-api: `SENTRY_DSN` (or `Sentry__Dsn`).
Optional: `SENTRY_ENVIRONMENT` / `VITE_SENTRY_ENVIRONMENT`. The release is the git SHA (Render and Vercel set it). Names and defaults: `deploy/ENVIRONMENT.md`.

**Where to look.** Sentry, Issues, pick the project. Each event has the route and, for the services, the `request_id` tag. Search the host logs for that request id to see the same request (the AI request log row and the API log line carry it). The web app tags API failures with the route (ids replaced by `:id`), the status, the error code and the API request id.

**What is sent.** Errors only: unhandled errors and 5xx answers (the AI service, the API), render crashes, API 5xx answers and network failures (the web app). No 4xx. No tracing, no session replay, no breadcrumbs, no console logs, no sessions.

**What is removed before sending** (`web/src/lib/monitoring.tsx`, `ai/atlas_ai/service/monitoring.py`, `api/Atlas.Api/Http/Monitoring.cs`): all request headers (so `Authorization`), cookies, request and response bodies, query strings, URL fragments (the invite token on `/accept-invite`), the user, the server name, local variables. On the AI service and the API the exception message text is replaced by `[redacted]` (the type and the stack stay). The web app keeps the browser error message. Question text, answers, document text, tokens and e-mails are never sent. Tests prove it: `ai/tests/test_monitoring.py`, `web/src/test/monitoring.test.tsx`, `api/Atlas.Tests/MonitoringTests.cs`.

**Turn it off.** Remove the DSN and redeploy.

## Key and incident notes

- Key rotation steps for the JWT check are **Planned** in A-099. The plan must record JWKS or shared secret, then test wrong, expired and foreign-project tokens.
- For a secret or security issue, follow `../SECURITY.md`. Do not paste a key into an issue or chat.
- AI failures are logged the same day in `AI-DEVELOPMENT.md`.
