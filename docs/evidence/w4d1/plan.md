# W4 D1/D3 plan: read-only team calendar (tickets A-035 and A-044)

Decisions used: ADR-0004 (team = department), ADR-0005 (404 for objects you may not see, 403 for actions your role lacks), ADR-0037 (third MCP tool `list_team_calendar`, 31 days, own department, read only), ADR-0044 (pending leave is not shown to everyone; this ticket shows approved leave only, the manager "Show pending" toggle is a later ticket).

## 1. API (Core, .NET)
- New route `GET /api/v1/team/calendar?from=yyyy-MM-dd`. `from` is optional (default: today on the API clock). The window is fixed: `from` to `from + 30` days (31 days). There is no `user_id` or `department` parameter, so a caller cannot ask for another department.
- The departments come from the database (`user_departments` of the caller), never from the request.
- Rows come from `leave_requests`, status `approved` only, overlapping the window, for users who share one of the caller's departments, same org, not disabled. No migration.
- Fields: person id, display name, leave type code, start and end date, half day, working days. No reason, no decision note, no approver (privacy).
- Every role may read it (the calendar is the "final facts" view). Caller with no department gets an empty list. Bad `from` gives 400 `bad_dates`.
- Tests: own department only; cross-department leak (Sales approved leave never shown to an Engineering caller, and the reverse); pending, rejected, cancelled never shown; window edges; bad date; no token gives 401; a `department` or `user_id` query string is ignored.

## 2. MCP (Python)
- Third tool `list_team_calendar`, no arguments, read-only hints, structured output. Core client method `get_team_calendar(user_token)` calls `GET /team/calendar` with the caller token only.
- Same error handling and 10 second timeout as `check_leave_balance`. Existing tests that count two tools or compare `CORE_ROUTES` must change to three tools and two routes; all other existing tests stay as they are.
- Update `docs/mcp.md`.

## 3. Web
- Page `/calendar` ("Team calendar"), listed in the navigation for every role. Mock client method `core.teamCalendar()`; real client calls the new route. No new dependencies.
- Accessible list grouped by day with text status, leave type name and half day in words. Meaning never depends on colour alone.
- Tests: renders entries, empty state, error state, nav link.

## 4. Contract
- Regenerate `contracts/atlas-api.openapi.json` with `dotnet build api/Atlas.Api -p:GenerateOpenApi=true`; the drift test must pass.

## Checks
`python -m pytest ai/tests`, `dotnet test api/Atlas.sln`, in `web/`: `npm test`, `npx tsc --noEmit`, `npm run build`.
