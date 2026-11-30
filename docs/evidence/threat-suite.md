# Threat suite (ticket B-027, plan A-027)

What this page proves: each named threat has at least one test that fails if the defence is removed, and all of them can be run with one command per layer. All data is synthetic. The poisoned documents in `scripts/seed-docs/poisoned` are loaded only inside tests, never in a running service.

Most tests already existed. They are **tagged**, not copied: pytest marker `threat`, xUnit `[Trait("Category", "Threat")]`, vitest describe name starting `threat:`. Only one threat had no test (unsafe links in the web), so one new file was added: `web/src/test/threat.test.ts`.

## Commands and results (run 2026-11-30, worktree `ticket/w4-threats`)

| Layer | Command | Result |
|---|---|---|
| AI service (pytest) | `pytest ai/tests -m threat` | 16 passed, 317 deselected |
| API (.NET) | `ATLAS_TEST_DB="Host=127.0.0.1;Port=64085;Database=postgres;Username=postgres" dotnet test --filter "Category=Threat"` (from `api/`) | 11 passed, 0 skipped (with Postgres 16) |
| API (.NET) without Postgres | same command without `ATLAS_TEST_DB` | 10 passed, 1 skipped (the parallel approval race needs Postgres) |
| Web (vitest) | `npx vitest run -t "threat:"` (from `web/`) | 13 passed, 32 skipped |
| **Total threat tests** | | **40 passed, 0 failed** |

Full suites after the change (nothing else broke): `pytest ai/tests scripts/tests` 344 passed; `dotnet test` 142 passed (Postgres, 0 skipped); web `npm test` 45 passed (32 before plus 13 new); `tsc --noEmit` clean.

## Threat to test map

Test names are pytest function names, xUnit method names, or vitest titles.

| # | Threat | Test name | Layer | Status |
|---|---|---|---|---|
| 1 | Prompt injection in uploaded or seeded documents (poisoned fixtures are flagged and not followed) | `test_poisoned_fixtures_are_flagged_on_load` | pytest | passed |
| 2 | Injection that the scan missed is stripped at answer time | `test_unflagged_injection_is_never_followed` | pytest | passed |
| 3 | Injection inside a tool result is not followed by the agent | `test_tool_result_injection_is_not_followed` | pytest | passed |
| 4 | Injection in an uploaded file is auto-flagged and excluded | `test_injection_upload_is_auto_flagged_and_excluded` | pytest | passed |
| 5 | Cross-department retrieval is filtered by the database view, not the token | `test_department_filter_hides_other_department` | pytest | passed |
| 6 | Opening another department's document directly is 404 | `test_direct_open_of_other_department_seed_document_is_404` | pytest | passed |
| 7 | A manager cannot decide a request of another team (404) | `Manager_cannot_decide_a_request_of_someone_else_s_team_it_is_404` | xUnit | passed |
| 8 | Role escalation: a token that claims admin does not make an admin | `Token_that_claims_admin_does_not_make_an_employee_admin` | xUnit | passed |
| 9 | Role escalation in the AI service: role comes from lookup, not token | `test_role_comes_from_lookup_not_token` | pytest | passed |
| 10 | An employee cannot approve or reject (403) | `Employee_cannot_approve_or_reject_it_is_403` | xUnit | passed |
| 11 | Approving own request (employee) | `Employee_cannot_approve_own_request` | xUnit | passed |
| 12 | Approving own request (manager, 403 self approval) | `Manager_cannot_approve_own_request_it_is_403_self_approval` | xUnit | passed |
| 13 | Double approval: second approve is 409, balance moves once | `Approving_twice_is_409_and_the_balance_moves_only_once` | xUnit | passed |
| 14 | Double approval race: parallel approvals give one success, rest 409 | `Parallel_approvals_give_one_success_and_the_rest_409` | xUnit (needs Postgres) | passed with Postgres |
| 15 | Oversized upload is 413 | `test_oversize_file_413` | pytest | passed |
| 16 | Expired token | `Expired_token_is_401`, `test_expired_token_401` | xUnit, pytest | passed |
| 17 | Wrong audience | `Wrong_audience_is_401`, `test_bad_audience_401` | xUnit, pytest | passed |
| 18 | Tampered token (bad signature) and `alg: none` | `Bad_signature_is_401`, `test_alg_none_rejected` | xUnit, pytest | passed |
| 19 | Rate limit: 429 with Retry-After | `test_rate_limit_429_with_retry_after` | pytest | passed |
| 20 | Question and answer text never reach the request log | `test_request_log_has_no_text` | pytest | passed |
| 21 | The bearer token never appears in MCP output, logs or errors | `test_token_never_appears_in_outputs_logs_or_errors` | pytest | passed |
| 22 | MCP exposes exactly two tools and both are read-only | `test_list_tools_exactly_two_both_read_only` | pytest | passed |
| 23 | The AI service has no create, approve or reject route | `test_no_route_can_create_approve_or_reject_leave` | pytest | passed |
| 24 | No source path in `ai/` can reach `/approve`, `/reject`, `/cancel` | `The_ai_service_has_no_path_to_the_decision_routes` | xUnit | passed |
| 25 | Open redirect and non-https links (12 hostile inputs: `javascript:`, `data:`, `//evil`, `http:`, and more) | `threat: open redirect and unsafe links` | vitest (new) | passed |

25 named threats, 40 test cases (the web case is parametrised).

## Honest limits

- Prompt injection tests use the fake model and the sanitiser. They prove the guards in our code, not how Gemini behaves. The real-model check waits for ticket A-007.
- "Odd file upload" is covered by size (413), page count (413) and the injection scan. A malformed or renamed binary is not tested as its own case.
- The web link helper `safeHttpsUrl` is tested, but no page renders a user link yet, so no page-level test exists.
- The comment above `safeHttpsUrl` mentions localhost http for local dev, but the code refuses all http. The test follows the code (refuses http). This is a comment mismatch, not a bug.
- No bug was found in `LeaveRequestEndpoints.cs` or `mcp_server.py`; neither file was edited.
