# Atlas hand-off: what is done, what is left, how to continue

Written 2026-12-01 for the next Claude session (a separate Claude account on the same machine) and the owner (`shr1-live`), who makes all commits.
Update the "Live status" section whenever a worker finishes. Keep every claim tied to a command that was run.

## START HERE (for the other Claude account)

Open this folder in Claude Code or Claude Desktop: **`D:\Downloads\atlas\.worktrees\integration2`** (branch `integration/week3-clean`). Do NOT open `D:\Downloads\atlas` itself: that folder is the old `develop` branch and does not contain the work.

This file: `D:\Downloads\atlas\.worktrees\integration2\docs\evidence\HANDOFF.md`.

Paste this as your first message in that account:

> Read docs/evidence/HANDOFF.md fully and follow its rules. You may only EDIT files and run checks. You must NOT run git commit, git push, git add, git config, git reset, git checkout or git stash, and you must not create branches. The owner commits everything later from their own account so that only their commits appear in the history. Pick the next open item from the handover, do it, run its check, then list every file you changed under "Changes waiting for the owner's commit" at the bottom of HANDOFF.md and tell me DONE with that list.

## Commit rule (the owner asked for this)

- Only the owner (`shr1-live`, this machine's git identity) commits and pushes. The other account must never commit, so no second author appears in the history.
- The other account makes file changes only, runs the checks, and then says DONE with the list of files. The owner then reviews `git status` and `git diff`, and commits from this account.
- Every worker must leave the working tree changes uncommitted. If a commit is made by mistake, tell the owner; do not rewrite history.

## Rules for the session that picks this up

1. Read `CLAUDE.md`, then the `CLAUDE.md` of the folder you edit (`ai/`, `api/`, `web/`, `evals/`).
2. **Do not commit and do not push.** Edit files and run checks only (see "Commit rule" above). When you finish a piece of work, write the list of changed files under "Changes waiting for the owner's commit" and say DONE.
3. Never touch `.claude/`, `.githooks/`, `.github/`, `.gitattributes`, `evals/baseline.json`, `evals/thresholds.json` (owner unlock needed).
4. No secrets in any file. Synthetic data only (`example.com`). Never claim a thing works without running it.
5. Keep each file's line endings (all code is LF since the renormalize commit).
6. A task is done only when its check passes and a proof line exists in `TASKS.md`.

## Where the code is

- Repo: `D:\Downloads\atlas` (the main folder holds the old `develop`; the work is in git worktrees under `.worktrees/`).
- Integration branch: `integration/week3-clean`, worktree `D:\Downloads\atlas\.worktrees\integration2`. Last verified commit `86edd8e` (all checks below re-run on it, 2026-12-03)
- Workers use branches `ticket/x-web`, `ticket/x-docs`, `ticket/x-ai`, `ticket/x-w5` (worktrees `.worktrees/x-*`). Merge them into the integration branch only after their checks pass.
- GitHub: `https://github.com/shr1-live/Atlas` (PUBLIC, one monorepo for api, ai, web, docs). Remote `origin` is set. On 2026-12-02 the branch `integration/week3-clean` was pushed (commit `4fbf0c8`); later commits are local until pushed again. Branches `ticket/*` other than that are still local only.
- The remote `main` and `develop01` hold one unrelated starting commit (Apache-2.0 `LICENSE` and a two-line `README.md`) that shares no history with our branches. To make `main` contain our work, open a pull request from `integration/week3-clean` after merging with `git merge origin/main --allow-unrelated-histories` (keep our `README.md`, keep the `LICENSE`), or ask Claude to prepare that merge. Never force-push `main`. The owner merges.
- Pushing the branch may start the existing GitHub Actions workflow; its eval step runs `run_evals.py --fake-model`, which the runner now accepts (no-op); the real-model job (`--real-model`) still exits 2 with "not built", so expect that one to fail until a model is wired.

## How to check (all from the integration worktree)

| Check | Command | Last known result |
|---|---|---|
| Python (default suite) | `D:/Temp/atlas-venv/Scripts/python.exe -m pytest ai/tests scripts/tests -q` | 780 passed, 140 skipped (Postgres variants), 2026-12-04 |
| Python with Postgres variants | set `ATLAS_TEST_PG=1`, same command (10+ minutes) | worker reported 589 passed |
| Threat tests | `python -m pytest ai/tests -m threat -q`, `dotnet test api/Atlas.sln --filter Category=Threat`, `cd web && npx vitest run -t "threat:"` | 22 Python (re-run), .NET and web counts from the QA-gaps worker |
| .NET | `ATLAS_TEST_DB="Host=127.0.0.1;Port=64085;Database=postgres;Username=postgres" dotnet test api/Atlas.sln` | 268 passed, 0 skipped (with `ATLAS_TEST_DB`), 2026-12-04 |
| Web | `cd web && npx tsc --noEmit && npx vitest run && npm run build` | 156 passed (15 files), tsc and build ok, 2026-12-04 |
| Local end to end | same env var, `python scripts/e2e_local.py` | 48 of 48 steps passed, re-run 2026-12-04 on `ticket/t-verify` |
| Docs | `python scripts/docs_check.py` and `python scripts/check-context.py` | PASS |
| Eval gate | `python evals/run_evals.py` (restore `evals/results` afterwards with `git restore evals/results`) | 40 of 40, gate PASS, fake model only, 2026-12-04 |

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
| Web Users and invite page, Draft with AI box, accessibility tests | `ticket/x-web` | DONE, merged |
| Week 4 evidence pages, context token count | `ticket/x-docs` | DONE, merged |
| AI tests plus 3 bug fixes | `ticket/x-ai` | DONE, merged |
| Week 5 evidence pages and `OWNER-HANDOVER.md` | `ticket/x-w5` | DONE, merged |
| Review fixes 1-17 (admin API races, AI store login, vector recall) | `ticket/y-fix` | DONE, merged; finding 4 NOT fixed, the dependency audit is done but its react-router finding is open, 2 not proven on pgvector 0.8 (see per-finding status below) |
| Deploy drafts (Dockerfiles, `deploy/`) | `ticket/z-deploy` | DONE, merged; DRAFT, never deployed, images never built |
| `owner-install/` (CI workflow, skills, 20 eval cases, thresholds change) | `ticket/z-install` | DONE, merged; cases validated in a copy (60 of 60), CI never run on GitHub |
| A-039 paired run | `ticket/z-paired` | DONE, merged; result: no measurable difference (n=1 per arm) |
| Week 3 Day 1 evidence refresh | `ticket/w3d1-complete` | DONE, merged |
| Request access (public form, admin Access requests list with approve and reject), audit log, rate limit on the public route, Gemini client (code only) | merged into `integration/week3-clean` | Built and tested; browser pass in mock mode: [w5-browser-3.md](w5-browser-3.md) (32 runs, 0 axe violations); local end to end 48 of 48. Gemini client: fake transport tests only, no real call (A-007) |
| Security review | reviewer | done |
| Code review | reviewer | done |
| QA mutation review of the admin API and pgvector store | reviewer | NOT DONE (stopped, no report); the fix worker ran its own 17 mutation proofs instead. Run the real `qa-engineer` review before the first push. |

Everything above is merged into `integration/week3-clean`. Nothing is pushed.

Plan for later days (after testing): refinements only. Do not start new features until the checks table is green on the final merge.

## Review findings to fix (code review, 2026-12-01; confidence from the reviewer)

Fix these before the first push. Each needs a test that fails without the fix.

1. HIGH. Duplicate pending invites: check-then-insert race. Add a partial unique index on `(org_id, email)` where not accepted and not revoked, catch the violation and return 409 `invite_exists` (`api/Atlas.Api/Endpoints/AdminEndpoints.cs`, `AdminInvites` migration).
   **Status: FIXED (`AdminHardeningTests.Finding1_the_database_refuses_a_second_pending_invite_for_the_same_email`, `Finding1_an_expired_pending_invite_is_closed_and_replaced_by_a_new_one`, Postgres `AdminConcurrencyPostgresTests.Finding1_concurrent_creates_of_the_same_invite_give_one_201_and_the_rest_409_invite_exists`). Migration `AdminInvitesHardening`; red when the unique index, the expired-invite closing or the 409 catch is removed.**
2. HIGH. The hnsw index may not serve the filtered vector query, and strict filters can return too few rows. Check with EXPLAIN on a small department, set `hnsw.iterative_scan` explicitly and log which mode is active, or move department and visibility onto the chunk table (`ai/atlas_ai/service/store_pg.py`).
   **Status: FIXED with one limit (`test_store_pg.py::test_iterative_scan_is_on_and_a_small_department_is_found_among_many_chunks`). `hnsw.iterative_scan = relaxed_order` is set inside the search transaction on pgvector 0.8+ and the mode is logged at start; on older pgvector the store repeats a short vector query as an exact scan. The scratch Postgres has pgvector 0.6.2, so only the fallback path ran here. Limit: with the fallback removed this test still passed (the hnsw index happened to return the one row), so it does not prove the fallback; the relaxed_order branch was never run (needs pgvector 0.8). Re-run on Supabase.**
3. MED. Accept: add `expires_at > now` to the update, and turn a primary key clash (same user, two invites at once) into 409 `user_exists`, not 500.
   **Status: FIXED (Postgres `Finding3_one_person_accepting_two_invites_at_once_gets_201_and_409_user_exists_never_500`; red when the unique-violation catch is removed). `expires_at > now` is in the conditional update; it cannot be reached through the API (the status check comes first), so it is covered by the existing expired-invite test and by reading the code only.**
4. MED. Confirm magic-link emails are verified in the JWT before trusting the `email` claim (needs the real Supabase project).
   **Status: NOT FIXED (needs the real Supabase project to see which claims a magic-link token carries). Mitigated by finding 16.**
5. MED. List endpoints have no limit or cursor; replace the per-row lookups with a dictionary.
   **Status: FIXED (`Finding5_lists_page_with_limit_and_cursor_without_gaps_or_repeats`, `Finding5_a_huge_limit_is_clamped_and_a_bad_cursor_is_400`; red when the limit is removed). Dictionary lookups replace the per-row `Where`.**
6. MED. Last-admin guard races (two admins disable each other); use one atomic UPDATE with a count condition. Do not swallow errors in the refusal audit.
   **Status: FIXED (Postgres `Finding6_two_admins_disabling_each_other_never_leave_the_organisation_without_an_active_admin`, 8 rounds; red when the guard and the advisory lock are removed). One conditional UPDATE inside a transaction with a per-organisation advisory lock. The refusal audit now logs a failed write; there is no test for that logging (honest gap).**
7. MED. `add()` inserts chunk by chunk and embeds synchronously in the handler: use `executemany`, check the handlers do not block the event loop.
   **Status: FIXED (`test_chunks_are_inserted_in_one_batch`; red with a per-chunk loop). The handler's `find_sha` now runs in the thread pool. NOT checked: the embedding call still runs inside `work()` in the thread pool, as before.**
8. MED. RRF key should be `(document_id, part)`, not `(document_id, content)`.
   **Status: FIXED (`test_two_chunks_with_the_same_text_stay_two_hits`; red with the old key).**
9. LOW-MED. Pool: add `check=ConnectionPool.check_connection`, `prepare_threshold=None` for Supabase's pooler, a close hook, and a close method on the counter.
   **Status: FIXED (`test_the_pool_checks_connections_has_no_prepared_statements_and_counters_close`, `test_main_shutdown.py::test_shutdown_closes_the_store_and_the_counter`; the first is red without `check`/`prepare_threshold`). Shutdown uses a wrapped lifespan because Starlette 1.x has no `add_event_handler` (the first version crashed in `e2e_local.py`; found by running it).**
10. LOW. Daily counter day is UTC; document it. Old counter rows are never deleted.
   **Status: FIXED as documentation only: the UTC day and the unpruned rows are written in `ai/README.md` and in the `PgDailyCounter` docstring; `prune()` exists (earlier work) but no scheduled job calls it. No new test.**
11. LOW. Non-ASCII words are dropped from keyword search; add `::text[]` for the empty department list; a changed embedding model returns no hits until re-embedded (add a warning).
   **Status: FIXED (`test_non_ascii_words_reach_the_keyword_search`, `test_a_changed_embedding_model_logs_one_warning` red without the warning; `::text[]` cast covered by the existing empty-department test).**

Security review (same day) added these. Items 1 and 7 above are confirmed by it too (last-admin race, duplicate invites).

12. MAJOR. The AI store runs DDL (`create extension`, `create table`) at start, so `ATLAS_DB_URL` must be the database owner. That defeats the rule "the AI role sees no core tables": the owner can read `core.invites`. Run `001_ai_schema.sql` once as an owner step, create a LOGIN role in the `atlas_ai` group with rights on schema `ai` only plus RLS policies, remove DDL from `apply_schema` (or put it behind an explicit flag), and say in `ai/README.md` that the service URL must not be the owner role.
   **Status: FIXED (`test_the_service_runs_no_ddl_unless_asked` red when the schema check is removed; `test_the_limited_service_role_has_no_right_on_core_tables`). New `sql/002_ai_service_role.sql`, owner step in `ai/README.md`. The test found a real bug in the first draft of 002: a `noinherit` role got the group membership without inheriting, so the service role had no rights at all on Postgres 16; fixed by re-granting. NOT tested: a real connection as `atlas_ai_svc` with a password, RLS behaviour for that login.**
13. MINOR. `ai.documents` has no `org_id`; with two orgs a department slug or `visibility='org'` would match across orgs. Add `org_id` or write down that the AI service is single-org.
   **Status: FIXED (`test_a_document_of_another_organisation_is_never_found`; red without the org clause). Single-org default `ATLAS_ORG_ID=single-org` is documented; Core's `/me` has no org id yet.**
14. MINOR. Disabling an admin leaves their pending invites alive (an admin-role invite can still create a new admin). Revoke them on disable, or refuse invites whose creator is no longer an active admin.
   **Status: FIXED (`Finding14_disabling_an_admin_revokes_their_pending_invites_and_audits_it`; red when the revoke is removed).**
15. MINOR. Revoke and accept can race (row ends accepted and revoked). Revoke with a conditional update `WHERE accepted_at IS NULL AND revoked_at IS NULL`, return 409 `invite_accepted` on 0 rows.
   **Status: FIXED (Postgres `Finding15_revoke_racing_accept_never_leaves_an_invite_both_accepted_and_revoked`; red when the conditional update is relaxed; 409 `invite_accepted` by the existing accept test).**
16. MINOR. Accept should also require `email_verified == true` in the token, or document that Supabase enforces confirmation.
   **Status: FIXED (`Finding16_accept_needs_a_verified_email_in_the_token`, `Finding16_the_claim_is_also_read_from_user_metadata_as_supabase_sends_it`; red when the check is removed). Flag `Admin:RequireEmailVerified` (default true) documented in `docs/evidence/w5d2-admin.md`. Not tested: the flag set to false (no test factory override).**
17. MINOR. Move `pgserver` out of `ai/requirements-service.txt` into a test requirements file; `fk_invites_created_by` should not cascade on delete (Restrict or SetNull); run a dependency audit on the new packages (audit done, see docs/evidence/dependency-audit.md; the web finding is fixed by upgrading to react-router-dom 7.18.7, `npm audit --omit=dev` now reports 0).
   **Status: FIXED for pgserver (moved to `ai/requirements-test.txt`, `ai/README.md` updated) and for the foreign key (Restrict via the new migration; `Finding17_a_person_who_created_invites_cannot_be_deleted_so_the_invites_do_not_vanish` passes, but was not mutated). Dependency audit RUN on 2026-12-03 (`docs/evidence/dependency-audit.md`): Python 0 findings (transitive packages of `requirements-agent.txt` not audited, the run hung), API 0 findings, web 4 advisories in `react-router` 6.30.6 (high), NOT fixed because the fix is the major upgrade to React Router 7 (needs its own ticket).**

The QA reviewer is still running; add its findings here when it reports.

## Tooling note

`scripts/check-context.py` used to crawl `node_modules` and took about 60 s; it now searches only git-known files (4.6 s). Its 6 tests pass.

## Not done and blocked on the owner

Going live, in order: `docs/GO-LIVE.md`. See `docs/evidence/OWNER-HANDOVER.md` once the Week 5 docs worker has written it. Short list:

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
