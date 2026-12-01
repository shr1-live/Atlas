# Atlas hand-off: what is done, what is left, how to continue

Written 2026-12-01 for the next Claude session (another account on the same machine) and the owner (`shr1-live`).
Update the "Live status" section whenever a worker finishes. Keep every claim tied to a command that was run.

## Rules for the session that picks this up

1. Read `CLAUDE.md`, then the `CLAUDE.md` of the folder you edit (`ai/`, `api/`, `web/`, `evals/`).
2. **Do not commit and do not push.** Edit files and run checks only. The owner makes the final commits with the `shr1-live` account. Leave your work uncommitted in the working tree and list the files you changed at the end of this file under "Changes waiting for the owner's commit".
3. Never touch `.claude/`, `.githooks/`, `.github/`, `.gitattributes`, `evals/baseline.json`, `evals/thresholds.json` (owner unlock needed).
4. No secrets in any file. Synthetic data only (`example.com`). Never claim a thing works without running it.
5. Keep each file's line endings (all code is LF since the renormalize commit).
6. A task is done only when its check passes and a proof line exists in `TASKS.md`.

## Where the code is

- Repo: `D:\Downloads\atlas` (the main folder holds the old `develop`; the work is in git worktrees under `.worktrees/`).
- Integration branch: `integration/week3-clean`, worktree `D:\Downloads\atlas\.worktrees\integration2`. Last verified commit `8d6d88f` (all checks below re-run on it, 2026-12-01), later commits may exist: run `git log --oneline -5` there.
- Workers use branches `ticket/x-web`, `ticket/x-docs`, `ticket/x-ai`, `ticket/x-w5` (worktrees `.worktrees/x-*`). Merge them into the integration branch only after their checks pass.
- Nothing is pushed. There is no GitHub repo yet (owner task A-100).

## How to check (all from the integration worktree)

| Check | Command | Last known result |
|---|---|---|
| Python (default suite) | `D:/Temp/atlas-venv/Scripts/python.exe -m pytest ai/tests scripts/tests -q` | 691 passed, 139 skipped (Postgres variants) |
| Python with Postgres variants | set `ATLAS_TEST_PG=1`, same command (10+ minutes) | worker reported 589 passed |
| Threat tests | `python -m pytest ai/tests -m threat -q`, `dotnet test api/Atlas.sln --filter Category=Threat`, `cd web && npx vitest run -t "threat:"` | 22 Python (re-run), .NET and web counts from the QA-gaps worker |
| .NET | `ATLAS_TEST_DB="Host=127.0.0.1;Port=64085;Database=postgres;Username=postgres" dotnet test api/Atlas.sln` | 201 passed |
| Web | `cd web && npx tsc --noEmit && npx vitest run && npm run build` | 115 passed, build ok |
| Local end to end | same env var, `python scripts/e2e_local.py` | 48 of 48 steps |
| Docs | `python scripts/docs_check.py` and `python scripts/check-context.py` | PASS |
| Eval gate | `python evals/run_evals.py` (restore `evals/results` afterwards with `git restore evals/results`) | 40 of 40, fake model only |

The scratch Postgres (port 64085, data folder `D:\Temp\atlas-pg-test`) dies when the machine or session restarts. Start it with: `D:/Temp/atlas-venv/Lib/site-packages/pgserver/pginstall/bin/pg_ctl.exe start -D D:/Temp/atlas-pg-test -o "-h 127.0.0.1 -p 64085" -l D:/Temp/atlas-pg-restart.log`, then check with `pg_isready.exe -h 127.0.0.1 -p 64085`. Do not run two dotnet runs at once against it: the Postgres tests drop and rebuild the `core` schema.

## Built (proven by a run)

- Documents ask service with citations or refusal, injection screening, upload limits, rate limits (AI service, fake and Postgres stores).
- Leave: API with approval, audit, idempotency; 4-node draft workflow with `saved: false`; `POST /v1/leave/draft`.
- MCP server (stdio, three read-only tools: leave balance, team calendar, and the document tool list in `docs/mcp.md`).
- Team calendar (department only, label "Away", no leave type, no user ids).
- Admin API: invites with one-time hashed token, user list, disable and enable, accept route (tested with locally made tokens only).
- pgvector store behind `ATLAS_STORE=pg` (department rule inside the SQL).
- Web: sign-in, Ask, My requests, Approvals, Team calendar, admin Documents page, admin Users and invite page, Draft with AI box (mock client; the browser pass of the last three is not done). Browser pass in mock mode: 0 axe violations, no horizontal scroll (`docs/evidence/w5-browser/`).
- Threat suite (about 50 named tests), eval gate (40 cases), local end-to-end script.

## Live status of the open work (update this table)

| Item | Branch | State |
|---|---|---|
| Web Users and invite page, Draft with AI box, accessibility tests | `ticket/x-web` | DONE and merged (115 web tests) |
| Week 4 evidence pages (D1, D3, D4, D5) and context token count | `ticket/x-docs` | DONE and merged; A-038 and A-040 ticked, A-039 still open |
| AI tests for leave, injection, extract, llm, plus 3 bug fixes | `ticket/x-ai` | DONE and merged (691 Python tests) |
| Week 5 evidence pages D1-D5 and `OWNER-HANDOVER.md` | `ticket/x-w5` | DONE and merged |
| Fixes for review findings 1-17 (admin API races, AI store login, vector recall) | `ticket/y-fix` | STOPPED by the owner mid-work: uncommitted edits in `.worktrees/y-fix` (AI store, config, schema; admin API not started). NOT merged, NOT verified. Restart this first. |
| Deploy drafts (Dockerfiles, `deploy/render.yaml`, env table, first-deploy steps, `smoke.py`) | `ticket/z-deploy` | STOPPED: only `api/Dockerfile` and `ai/Dockerfile` exist, untracked, never built or reviewed |
| `owner-install/` (CI workflow, red-run steps, skills, 20 new eval cases) | `ticket/z-install` | STOPPED before writing anything |
| A-039 real paired run | `ticket/z-paired` | STOPPED before writing anything |
| Security review of admin API and pgvector store | reviewer | done, findings 12-17 below |
| Code review of the same | reviewer | done, findings 1-11 below |
| QA mutation review of the same | reviewer | STOPPED, no report: rerun it after the fixes |

Remaining merge order: y-fix first (after it passes all checks), then z-deploy, z-install, z-paired. Expect conflicts only in `TASKS.md`, `docs/evidence/INDEX.md` and this file: keep both sides. Re-run the checks table after the last merge.

Plan for later days (after testing): refinements only. Do not start new features until the checks table is green on the final merge.

## Review findings to fix (code review, 2026-12-01; confidence from the reviewer)

Fix these before the first push. Each needs a test that fails without the fix.

1. HIGH. Duplicate pending invites: check-then-insert race. Add a partial unique index on `(org_id, email)` where not accepted and not revoked, catch the violation and return 409 `invite_exists` (`api/Atlas.Api/Endpoints/AdminEndpoints.cs`, `AdminInvites` migration).
2. HIGH. The hnsw index may not serve the filtered vector query, and strict filters can return too few rows. Check with EXPLAIN on a small department, set `hnsw.iterative_scan` explicitly and log which mode is active, or move department and visibility onto the chunk table (`ai/atlas_ai/service/store_pg.py`).
3. MED. Accept: add `expires_at > now` to the update, and turn a primary key clash (same user, two invites at once) into 409 `user_exists`, not 500.
4. MED. Confirm magic-link emails are verified in the JWT before trusting the `email` claim (needs the real Supabase project).
5. MED. List endpoints have no limit or cursor; replace the per-row lookups with a dictionary.
6. MED. Last-admin guard races (two admins disable each other); use one atomic UPDATE with a count condition. Do not swallow errors in the refusal audit.
7. MED. `add()` inserts chunk by chunk and embeds synchronously in the handler: use `executemany`, check the handlers do not block the event loop.
8. MED. RRF key should be `(document_id, part)`, not `(document_id, content)`.
9. LOW-MED. Pool: add `check=ConnectionPool.check_connection`, `prepare_threshold=None` for Supabase's pooler, a close hook, and a close method on the counter.
10. LOW. Daily counter day is UTC; document it. Old counter rows are never deleted.
11. LOW. Non-ASCII words are dropped from keyword search; add `::text[]` for the empty department list; a changed embedding model returns no hits until re-embedded (add a warning).

Security review (same day) added these. Items 1 and 7 above are confirmed by it too (last-admin race, duplicate invites).

12. MAJOR. The AI store runs DDL (`create extension`, `create table`) at start, so `ATLAS_DB_URL` must be the database owner. That defeats the rule "the AI role sees no core tables": the owner can read `core.invites`. Run `001_ai_schema.sql` once as an owner step, create a LOGIN role in the `atlas_ai` group with rights on schema `ai` only plus RLS policies, remove DDL from `apply_schema` (or put it behind an explicit flag), and say in `ai/README.md` that the service URL must not be the owner role.
13. MINOR. `ai.documents` has no `org_id`; with two orgs a department slug or `visibility='org'` would match across orgs. Add `org_id` or write down that the AI service is single-org.
14. MINOR. Disabling an admin leaves their pending invites alive (an admin-role invite can still create a new admin). Revoke them on disable, or refuse invites whose creator is no longer an active admin.
15. MINOR. Revoke and accept can race (row ends accepted and revoked). Revoke with a conditional update `WHERE accepted_at IS NULL AND revoked_at IS NULL`, return 409 `invite_accepted` on 0 rows.
16. MINOR. Accept should also require `email_verified == true` in the token, or document that Supabase enforces confirmation.
17. MINOR. Move `pgserver` out of `ai/requirements-service.txt` into a test requirements file; `fk_invites_created_by` should not cascade on delete (Restrict or SetNull); run a dependency audit on the new packages (not done).

The QA reviewer is still running; add its findings here when it reports.

## Tooling note

`scripts/check-context.py` used to crawl `node_modules` and took about 60 s; it now searches only git-known files (4.6 s). Its 6 tests pass.

## Not done and blocked on the owner

See `docs/evidence/OWNER-HANDOVER.md` once the Week 5 docs worker has written it. Short list:

- GitHub repo `shr1-live/atlas` (A-100), then push the branches and open PRs into `develop`.
- Gemini key and a Supabase project (A-007): needed for real model runs (A-121, B-016), real sign-in and JWKS (B-140), pgvector on Supabase (B-142 second part).
- Unlock `.claude/` (A-003c: the skill `add-safe-tool`), `.github` (B-031: CI regression gate with a red run), `evals/thresholds.json` (growing the eval set from 40 to 60 cases).
- Decisions A-001, A-002b, A-009, A-010, A-102 and the ADRs marked "owner to confirm".
- Sheet cells in the owner's own words, mentor review, demo recording.

## Known weak spots (do not hide these in the demo)

- All eval numbers and prompt comparisons come from a fake model, not Gemini.
- The 0.60 evidence gate accepted a related but wrong passage (0.77) with the real embedding model: needs a real eval run.
- Web, API and AI service are wired and proven locally only, with a test signing key, not real Supabase.
- The Postgres migrations and grants are proven only on the scratch Postgres 16 (pgserver), not on Supabase.
- No deploy, no CI gate, no rollback drill.

## Changes waiting for the owner's commit

None yet. The next session lists files here before stopping.
