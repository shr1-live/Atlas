# QA and security review, Week 3 Day 1 to 5

Reviewer: independent QA pass on branch `ticket/n-qa` (diff `0643a9a..HEAD`). Date: 2026-12-03.
Status words: CONFIRMED (a failing test showed it), FIXED (confirmed, fixed, test added), NOT REPRODUCED (checked, no bug found).

## What was checked

- `ai/atlas_ai/leave/workflow.py`, `checkpoint.py`, `http_core.py`: node limits, needs_input rounds, retries, resume, logging, rules versus Core's create rules.
- `ai/atlas_ai/agent/agent.py`: step and time limits, env parsing, tool result validation, per-step logging, citation checks.
- `ai/atlas_ai/mcp_server.py`: input limits, token handling, environment guard, redirects, error text.
- `ai/atlas_ai/service/app.py` leave draft route: key scoping per user, store bounds, role and body fields.
- `evals/run_evals.py`: new metrics with empty groups, `--real-model` guard.
- `api/` leave create, list, approve, reject, and the authorization matrix test.
- `web/src/api/real.ts` and `pages/Approvals.tsx`: field names and the calls sent to Core.

## Findings

| # | Finding | Status | Evidence |
|---|---------|--------|----------|
| 1 | The leave draft proposed requests that Core refuses on Send: a range across two years (Core: 400 `crosses_year`), a half day over several days (400 `needs_one_day`), and a range with no working day (400 `no_working_days`). The employee got a pre-filled form that could never be sent. | FIXED | `ai/tests/test_leave_qa_w3.py` (3 tests, failed first). The old test `test_balance_year_follows_the_start_date_across_a_year_end` encoded the wrong behaviour and was replaced by `test_range_across_a_year_end_is_refused_like_core_does`. |
| 2 | The Approvals page listed the manager's own pending requests (Core answers `scope=team` with own plus direct reports). The Approve button then ended in 403 `self_approval`. | FIXED | `web/src/test/approvals.test.tsx` "does not offer a manager to decide her own request": 3 buttons before, 2 after. |
| 3 | Authorization matrix for approve and reject (anonymous, requester, colleague, other-team manager, admin with manager, the manager; double decision) | NOT REPRODUCED (holds) | `LeaveDecisionTests`: 25 passed. |
| 4 | Leave reason or request text in logs, prompts to Core, Core calls | NOT REPRODUCED | `_note` logs fixed words and numbers only; existing test `test_reason_never_reaches_a_prompt_a_core_call_or_a_log_line` passes. The reason does sit in the checkpoint state (by design, needed for the proposal). |
| 5 | Checkpoint key collision between users (IDOR on the draft) | NOT REPRODUCED | The route builds the key as `user_id:key`; the file store hashes the key; key pattern is `^[A-Za-z0-9-]{8,64}$`. |
| 6 | Env parsing (`ATLAS_AGENT_MAX_STEPS`, `ATLAS_AGENT_TIME_LIMIT_S`): `0`, `21`, `6.0`, `+6`, unicode digits, `1e1`, huge numbers, blank | NOT REPRODUCED | Only ASCII whole numbers in range are accepted; others use the default with a fixed-words warning. |
| 7 | Unbounded loops: agent (max_steps and wall clock), workflow (`max_node_runs`, deadline, retries) | NOT REPRODUCED | All loops have a bound. See residual risk 3. |
| 8 | web to API field names: `user_id/user_name` to `requester`, `updated_at` to `row_version`, `web` to `form`, reject sends `reason` | NOT REPRODUCED | Matches `LeaveRequestDto` and `RejectBody`. Approve sends `note` which Core ignores (no approve body) and the UI never sends one. |
| 9 | Evals: metrics with empty groups, `--real-model` | NOT REPRODUCED | `_rate` returns 0.0 for an empty whole; `--real-model` exits 2. |

## Checks run

- `pytest` (PYTHONNOUSERSITE=1): agent, agent_w3d2, evals_runner, leave_http_core, leave_resilience, leave_workflow, leave_w3d3, leave_qa_w3, mcp_server: 295 passed.
- `dotnet test --filter LeaveDecisionTests`: 25 passed.
- `vitest run`: 12 files, 122 passed; `tsc --noEmit` clean.
- Not run here: `test_leave_draft_route.py` and other FastAPI tests (fastapi is not installed in this Python environment).

## Residual risks (not changed)

1. MCP `ATLAS_MCP_USER_ID` (demo identity) is accepted when `ATLAS_ENV` is unset; only `production`, `prod` and any non-dev value are refused. This is a tested design choice (`test_demo_user_id_allowed_in_dev_environments` includes `None`), but a deployment that forgets `ATLAS_ENV` would send a user id as the bearer token. Core would reject it, so it is a hardening gap, not a bypass.
2. MCP `search_documents` has no per-caller scope: it searches every chunk in the vector store. Fine for synthetic demo data; it must not be pointed at real documents.
3. `_BoundedStore` evicts with `next(iter(dict))` and has no lock. Concurrent saves from request threads can in rare cases raise "dictionary changed size". The same key run twice at once does the work twice (no side effects: a draft saves nothing). A workflow that keeps failing with status `error` and is retried accumulates `node_runs` until `node_limit` refuses it.
4. `agent_config_from_env()` is not read by the HTTP service yet (documented in `w3d2.md`).
5. Timed-out tool calls (`call_with_timeout`) leave the worker thread running until the tool returns.
6. The draft checks the balance of the start year only; a request is single-year after fix 1, so this is now consistent with Core.
