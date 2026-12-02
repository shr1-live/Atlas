# Regression gate: the red run

Goal: prove that CI turns red when one guard is removed, and record that as evidence. Do this once after the new `ci.yml` is on `develop`. Use only a throwaway branch. Never merge it.

## Steps

1. Branch from `develop`: `git switch develop && git pull && git switch -c throwaway/red-run-calendar-filter`
2. Make exactly ONE edit. In `api/Atlas.Api/Endpoints/TeamCalendarEndpoints.cs` delete this line inside the `rows` query:

   `&& db.UserDepartments.Any(ud => ud.UserId == p.Id && deptIds.Contains(ud.DepartmentId))`

   The line before it ends with `r.EndDate >= start`, so the query still compiles. This removes the department filter: a caller then sees approved leave from other departments.
3. Commit with the message `RED RUN ONLY: remove department filter (do not merge)` and push the branch. Open a draft PR into `develop`.
4. Wait for CI. Expected result:
   - `dotnet` is RED: the cross-department tests in `api/Atlas.Tests/TeamCalendarTests.cs` fail (they need `ATLAS_TEST_DB`, which the service container provides).
   - `threat-suite` is RED: the calendar threat tests tagged `Category=Threat` fail, including the Postgres one.
   - `python`, `web`, `gitleaks` stay green (the edit is C# only).
5. If `dotnet` stays green, the gate is not real. Stop and tell Claude: a test or the Postgres service container is not running. Check the job log for skipped counts (Postgres tests skipped means `ATLAS_TEST_DB` was not set).
6. Optional second red run for the Python side: in `ai/atlas_ai/mcp_server.py` change one tool annotation `readOnlyHint=True` to `False`. `python` and `threat-suite` must go red (`test_list_tools_exactly_three_all_read_only`).
7. Close the PR without merging and delete the branch: `git push origin --delete throwaway/red-run-calendar-filter`.

## Record the evidence

Create `docs/evidence/red-run.md` (ask Claude to write it from your notes) with:

- the PR link and the run link (red),
- a screenshot or the text of the failing test names from the job log,
- the exact edit (the line above) and the commit SHA,
- the date, and a line "branch deleted, never merged",
- a link to a green run of the same code without the edit (the `develop` run).

Then tick the ticket in `TASKS.md` with those links as proof. Do not claim "gate proven" without the red run link.
