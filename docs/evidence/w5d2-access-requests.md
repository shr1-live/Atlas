# Request access (R-ACCESS): public form, admin approval, threat tests

Written 2026-12-04 on branch `ticket/r-access` (from `integration/week3-clean`). Counts below were run for this page; see the commands. All data is synthetic (`example.com`). Nothing is deployed; no real Supabase, no browser run.

## What was built

| Layer | What | Where |
|---|---|---|
| Web | "Atlas is invite-only." and "New here? Request access" on the sign-in page; public page `/request-access` (work email, full name, optional department and reason, validation, success message, 429 and network error states) | `web/src/pages/SignIn.tsx`, `RequestAccess.tsx`, `App.tsx` |
| Web admin | "Access requests" section on the Users page: pending list as plain text, Approve (role and department select, token shown once) and Reject (confirm) | `web/src/pages/AccessRequests.tsx`, `AdminUsers.tsx` |
| Clients | Real and mock clients: `requestAccess`, `listAccessRequests`, `approveAccessRequest`, `rejectAccessRequest` | `web/src/api/` |
| API | `POST /api/v1/access-requests` (anonymous, always 202), `GET` (admin), `POST .../{id}/approve` and `/reject` (admin, audited) | `api/Atlas.Api/Endpoints/AccessRequestEndpoints.cs` |
| Data | Table `core.access_requests`, partial unique index (one pending per org and email), RLS, `atlas_ai` has no rights | migration `AccessRequests` |
| Decision | ADR-0075, Proposed (owner to confirm); refines D-096 | `docs/decisions/ADR-0075-request-access.md` |

## What did not change

Magic link sign-in stays invite-only with `shouldCreateUser: false` (web auth client untouched). No public sign-up. An access request never creates a user, an invite or a role.

## Threat tests (all in the normal suites)

| Threat | Test |
|---|---|
| User enumeration through the form | Same status and body for a new address, a duplicate (also other case), a known user and a pending invite (`AccessRequestTests.The_reply_is_identical...`); web shows the same text for a known and an unknown address |
| Request grants an account or role | Body with `role: admin`, `org_id`, `status`, `manager_id` is ignored; users and invites counts unchanged; a token for that address still gets 403 `no_account` on `/me` |
| Anonymous list, approve, reject | 401 on all three |
| Non-admin | 403 on all three for employee and manager; request stays pending, no invite |
| Other organisation | List shows only the caller's org; approve and reject of another org's id are 404 |
| Injection strings | SQL, script, template and path strings are stored and returned unchanged; users count unchanged; web renders them as text (no `script` or `img` element) |
| Flood and size | Own per-address throttle returns 429 with `Retry-After` (health route unaffected); bodies over 8 KB are 413, with and without a length |
| Token leak | The invite token is not in the list or in the audit row; only its hash is stored |
| AI role | `atlas_ai` has no privilege on `core.access_requests` (Postgres test) |

## Commands and counts

Run on 2026-12-04 in this worktree, one dotnet process at a time, against the scratch Postgres on port 64085.

| Check | Command | Result |
|---|---|---|
| .NET, all (Postgres variants included) | `ATLAS_TEST_DB='Host=127.0.0.1;Port=64085;Database=postgres;Username=postgres' dotnet test api/Atlas.sln` | 260 passed, 0 failed, 0 skipped (35 of them are the new access request tests) |
| .NET threat tests | same, `--filter Category=Threat` | 52 passed |
| Web types | `cd web && npx tsc --noEmit` | no errors |
| Web tests | `cd web && npx vitest run` | 156 passed in 15 files |
| Web threat tests | `cd web && npx vitest run -t "threat:"` | 15 passed |
| Web build | `cd web && npm run build` | built |
| Docs | `python scripts/docs_check.py`, `python scripts/check-context.py` | PASS, PASS |

## Not verified

- No browser run: the pages were tested with Testing Library in jsdom and the mock client only (no axe, no phone widths, no dark mode check).
- Not run against real Supabase or a hosted API. Per-address throttling uses the connection address; behind a proxy it needs forwarded headers.
- Earlier wording promised an email. That was not true in v1 (no e-mail is sent; the admin passes the token on by hand, ADR-0075), so the page now says an administrator will review it and, if approved, send an invite.
