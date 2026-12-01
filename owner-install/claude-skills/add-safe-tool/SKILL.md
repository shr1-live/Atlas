---
name: add-safe-tool
description: Use when adding a new READ-ONLY tool to the Atlas MCP server (ai/atlas_ai/mcp_server.py). Covers schema, tests, docs and the threat-suite entry. Never use it for a write or approval tool.
---

# Add a safe (read-only) MCP tool

Hard rules first (root `CLAUDE.md` rule 6, `docs/mcp.md`):
- The tool only READS. No write tool and no approval tool, ever. If the request is a write, stop and ask the owner.
- No `user_id`, `role` or `department` argument. Identity comes from `ATLAS_MCP_USER_TOKEN` and the Core API decides scope from the database.
- Mark it `readOnlyHint=True` (the `READ_ONLY` annotations object in `ai/atlas_ai/mcp_server.py`).
- Synthetic data only. No secrets in code or tests.

## Steps

1. Core route first. A new Core read route is a `GET` only, scoped in the endpoint (see `api/Atlas.Api/Endpoints/TeamCalendarEndpoints.cs`: department from the database, never from the query). Add xUnit tests in `api/Atlas.Tests/` including a cross-department and a cross-org case.
2. Core client. Add the call to the Core client in `ai/atlas_ai/mcp_server.py` (same style as `list_team_calendar`: caller token only, 10 second timeout, redirects refused, errors become `ToolError` without stack traces).
3. Output model. Return a pydantic model with only the fields the caller may see. Leave out ids of other people and any free-text reason (see how `list_team_calendar` drops the leave type and `user_id`).
4. Register with `@server.tool(name=..., annotations=READ_ONLY, structured_output=True)`. The function takes no identity argument.
5. Tests in `ai/tests/test_mcp_server.py`:
   - update `test_list_tools_exactly_three_all_read_only` (name list and count) and `test_core_routes_are_only_the_expected_read_only_get_paths`;
   - add tests like `test_list_team_calendar_ignores_user_id_and_department_arguments` and `test_list_team_calendar_uses_only_the_caller_token`;
   - tag the privacy and permission tests with `@pytest.mark.threat`.
6. Docs. Add a row to the tools table in `docs/mcp.md` (arguments, result, notes) and update the sentence that counts the tools. Update `ai/CLAUDE.md` if it names the tool list. Run `python scripts/check-context.py`.
7. Threat-suite entry. Add a row to the threat map in `docs/evidence/threat-suite.md` (threat, test name, layer) and recount the totals from a real run.
8. Eval. If the tool changes what the agent can do, add an eval case in `evals/cases/` (new id, category `tool`) and raise `expected_case_count` in `evals/thresholds.json` only with the owner's unlock. Never lower a threshold.
9. Checks, with exact counts in the ticket proof: `python -m pytest ai/tests scripts/tests -q`, `python -m pytest ai/tests -m threat -q`, `python evals/run_evals.py`, `python scripts/docs_check.py`, `python scripts/check-context.py`.
10. Run the reviewers `code-reviewer`, `security-reviewer`, `qa-engineer` before the push. If the AI got something wrong on the way, use the `log-ai-failure` skill the same day.
