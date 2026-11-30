# W4 D1/D3 notes: read-only team calendar (A-035, A-044)

Plan: [plan.md](plan.md). Owner reviewer agents (code-reviewer, security-reviewer, qa-engineer) were NOT run in this worker session; this note is a self-review of the diff only.

## What changed
- `api/Atlas.Api/Endpoints/TeamCalendarEndpoints.cs` (new) and one line in `Endpoints.cs`: `GET /api/v1/team/calendar?from=yyyy-MM-dd`. Departments come from `user_departments` of the signed-in user. Rows come from `leave_requests` with status `approved` that overlap the 31-day window, for non-disabled users sharing a department, same org. Output has no reason, approver, decision note, leave type or user id (review W4: the entry carries `display_name`, `label` = "Away", `is_me`, dates, `half_day`, `working_days`). `from` must be within one year before and two years after today, else 400 `bad_dates` (`from=9999-12-15` used to give 500). No migration.
- `api/Atlas.Tests/TeamCalendarTests.cs` (new, 16 tests).
- `ai/atlas_ai/mcp_server.py`: tool `list_team_calendar` (no arguments, read-only hints), `get_team_calendar` on the Core client, `CORE_ROUTES` now has two routes. The tool returns `window_start`, `window_end`, `entries`; the department list from Core is not forwarded.
- `ai/tests/test_mcp_server.py`: 8 new tests. Two existing assertions changed on purpose: the tool list (two to three tools) and `CORE_ROUTES`. The other existing tests are untouched and pass.
- `docs/mcp.md`: third tool documented.
- `web/`: `pages/TeamCalendar.tsx`, route `/calendar`, nav link "Team calendar" for every role, `core.teamCalendar()` in types, mock and real client, `test/calendar.test.tsx` (4 tests). No new dependency, no CSS change.
- `contracts/atlas-api.openapi.json`: regenerated with `dotnet build api/Atlas.Api -p:GenerateOpenApi=true` (only additions).

## Decisions and review points
- Admin and manager also see only their own department (ticket says own department only). Admin org-wide view is not built.
- Pending leave is not shown to anyone. ADR-0044 (manager "Show pending") is a later ticket.
- No path or query value picks a person or department; a test sends `department`, `department_id` and `user_id` and checks nothing changes. So there is no 404 case; 401 (no token), 403 (no Atlas account, from the shared auth filter) and 400 `bad_dates` apply.
- A user with no department gets an empty list, not an error.
- The window is 31 days from `from` (default today on the API clock), inclusive of both ends. A leave that started before and overlaps the first day is included.
- Web: meaning is in text (name, "Away", "Approved", "(morning)", "(you)"); list keys use index plus dates; stale responses are ignored and a retry clears the old data and error. The status chip also has colour but the word carries the meaning.

## Checks run (2026-11-30)
- `pytest ai/tests scripts/tests -q`: 352 passed.
- `dotnet test api/Atlas.sln` with `ATLAS_TEST_DB` on the scratch Postgres (port 64085): 158 passed, 0 failed, 0 skipped.
- web: `npx tsc --noEmit` clean; `npm test` 36 passed (7 files); `npm run build` ok.

## Not done
- Calendar route not tested on Postgres (the tests use the SQLite factory); the EF query is simple joins plus `Contains`.
- No browser pass, no axe run, no 375 px check of the new page.
- No stdio call log for the new tool.
