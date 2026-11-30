# W5 local wiring evidence (ticket B-140, partial, local only)

Owner: shr1-live. Date: 2026-11-30. Update when: the wiring script or a defect below changes.

## What this proves, and what it does not

The script `scripts/e2e_local.py` starts the real .NET API and the real Python AI service on this machine and calls them over HTTP.

- Proven locally: sign-in token check on both services, the Core leave flow, the team calendar, ask with a cited answer and refusals, the department filter, admin upload, the leave-draft proposal using the AI Core client against the running API, and no approve route in the AI service.
- NOT proven: real Supabase sign-in (JWKS and real keys), real Gemini, pgvector retrieval, the web app in a browser, any hosted service, CORS from a real browser. B-140 stays open. The AI service runs with no model: the answer is the extractive passage.
- The signing key is generated in memory at run time, never written to disk, never committed. Data is synthetic.

## How to run

```
set ATLAS_TEST_DB=Host=127.0.0.1;Port=64085;Database=postgres;Username=postgres
D:/Temp/atlas-venv/Scripts/python.exe scripts/e2e_local.py
```

`ATLAS_TEST_DB` must be a throwaway Postgres on loopback. The script makes its own database `atlas_e2e_<random>` on that server (migrate, seed) and drops it at the end. It starts the API on a free port, the AI service on a free port, and a tiny JWKS server for the test key. Exit code 0 only if every step passes.

Config that had to line up (names only, no values):

| Service | Settings |
|---|---|
| API | `ConnectionStrings__Core`, `Auth__Issuer`, `Auth__Audience`, `Auth__JwksUrl`, `Cors__Origins__0`, `Ai__HealthUrl` |
| AI service | `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`, `SUPABASE_JWT_AUDIENCE`, `ATLAS_WEB_ORIGIN`, `ATLAS_DEV_USERS` (JSON file of ids, roles, departments) |

## Result (2026-11-30)

Two runs in a row: `38 of 38 steps passed` each time (exit 0). Steps:

- Start: api builds, migrate, seed (orgs 1, departments 3, users 16, leave_types 2, leave_balances 32, holidays 6), both services start, `/health/ready` on the API reports db up and ai up.
- CORS preflight from the web origin allowed on both services.
- Token: `/me` for Eva is employee in engineering. A token from another key, a wrong audience, and no token all give 401. The AI service also refuses the other key (401).
- Core flow: balance 2027 (annual 25 entitled, 3 used) -> create request (201, pending, 3 working days) -> same Idempotency-Key replays the stored answer -> requester approving own request 403 -> other department's employee 403 -> manager approves (200) -> balance used 3 to 6, pending 0 -> manager's team calendar shows Eva -> a Sales employee's calendar does not.
- AI service: cited answer from the seeded corpus (extractive, 1 source), off-topic question refused (`no_evidence`), HR-only document refused for an Engineering employee but answered for the HR admin, employee upload 403, admin upload 201, question about the uploaded document cited.
- Leave draft (workflow in process, Core client on the running API with Eva's token): status done, `saved: false`, 3 working days, a `team_overlap` warning from the real calendar route, Core request count unchanged (1 to 1). An expired token ends as `core_refused`, no proposal.
- No approve route: approve, reject, create and draft paths on the AI service all return 404 (7 of 7); the AI route table has 9 routes and none contains approve, reject or leave.
- Known defect check (D-5): the MCP balance call fails against the real reply.

Other suites on this branch after the change: `pytest ai/tests scripts/tests` 363 passed (352 before, plus 11 new in `ai/tests/test_leave_http_core.py`); `dotnet test api/Atlas.sln` with `ATLAS_TEST_DB` set: 158 passed, 0 skipped.

## Defect log

Status: FIXED = changed in this branch. OPEN = recorded only, not changed.

| ID | What did not connect | Found how | Status |
|---|---|---|---|
| D-1 | The AI service had no HTTP Core client for the leave workflow. `leave/core.py` is only an interface, so the workflow could not reach the real API. | Reading the code, then the script had nothing to call. | FIXED: `ai/atlas_ai/leave/http_core.py` (three GET calls only, caller's own token, https or localhost only, no redirects). 11 unit tests. |
| D-2 | The interface carries no caller identity, so a shared client cannot act as the signed-in person. | Design check against the rule that Core decides what a person sees. | FIXED: the token is fixed per client; one client per request. |
| D-3 | Reply shapes differ. The workflow reads `annual_days_left` and `events`; Core sends a list of `{leave_type, available_days}` and `{entries}`. Core's working-days route has no half-day input. | Contract comparison. | FIXED in the adapter (maps the shapes, clips calendar entries to the range, half day = 0.5 for one working day). The Core contract was not changed. |
| D-4 | `ROUTES` in `leave/core.py` (pinned by a test) names `/leave/balance`, `/leave/working-days`, `/calendar`. Real paths are `/api/v1/leave/balance`, `/api/v1/leave/working-days`, `/api/v1/team/calendar`. | Comparing with `Endpoints.cs` and `TeamCalendarEndpoints.cs`. | OPEN: documentation constant only; the test pins the old text. Update both together later. |
| D-5 | The MCP `check_leave_balance` tool expects an object `{balance_days, year}`. Core sends a list per leave type, so the tool fails ("Core API unavailable") against the real API. The MCP calendar tool matches the real reply. | Script step against the real API (asserted as a known defect). | OPEN: the unit tests use a fake with the old shape. Needs a decision on what "balance_days" means (annual only, or a sum). The script step fails when this is fixed, so the log gets updated. |
| D-6 | The workflow asks for the balance without a year. Core defaults to the current year, so a request for next year checks the wrong year, and in a year without balance rows the workflow ends with `bad_core_reply` (read from the code, not run). The seed has 2027 rows only; today is 2026. | Seed data check (2027 rows) against the real clock. | PARTLY FIXED: `HttpCoreClient(balance_year=...)` lets the caller pin the year. OPEN: the workflow should pass the start date's year. |
| D-7 | The AI service has no HTTP route for the leave draft. The workflow only runs in process, so the web cannot call it. | The route table (9 routes). | OPEN: proven in process only. Needs a route, a model choice and a checkpoint store decision. |
| D-8 | The replay of an Idempotency-Key returns the stored status 201 with header `Idempotent-Replay: true`. The OpenAPI file also lists 200 for create. My first script step expected 200. | First run failed one step. | OPEN (low): behaviour is tested and deliberate; the OpenAPI 200 entry is misleading. Script step corrected to match the behaviour. |
| D-9 | The scratch Postgres is shared. The .NET Postgres tests drop schema `core` in the same database, which broke the first script run (relation `core.orgs` missing, a seed error). | Seed failed on a fresh database, then reproduced. | FIXED in the script: it uses its own database per run. |
| D-10 | First `/health/ready` on the API returned 503 `db_unavailable` after a cold start (the database check has a 3 s limit; the first connection was slower). Fine on retry. | One run. | OPEN (low): matters for the Render and Supabase wake step in the runbook; the script retries. |
| D-11 | The AI service takes role and departments from a JSON file (`ATLAS_DEV_USERS`), not from Core. The ids must match Core's user ids by hand. The seed corpus uses departments `finance` and `it`, which do not exist in Core (Core has engineering, sales, hr). | Building the users file. | OPEN: known stand-in until `core.v_user_access` is wired (B-142). Org-visible documents work; department documents for finance and it have no matching person. |

## Still open for B-140

Real Supabase project (JWKS URL, issuer, real user ids in the seed map `ATLAS_SEED_AUTH_IDS`), the web app calling both services, a hosted run, a real model, and the leave-draft route (D-7). Dependencies in `TASKS.md`: A-007, A-100.
