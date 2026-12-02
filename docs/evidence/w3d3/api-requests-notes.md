# A-020 and A-025: leave requests and approval in the Core API

Tickets A-020 (leave requests with idempotency) and A-025 (approval with audit trail), plan numbering. All of it is in `api/` (.NET 10). The AI service has no route to any write here.

## Routes (all under `/api/v1`, all need the Supabase JWT)

| Route | Who | Result |
|---|---|---|
| `POST /leave/requests` | the caller, for self | 201 with the request; 200 + `Idempotent-Replay: true` on a replay |
| `GET /leave/requests` | employee: own. Manager: own + direct reports. Admin: all (read only) | page `{items, next_cursor}`; filters `status`, `scope=mine\|team`, `limit`, `cursor` |
| `GET /leave/requests/{id}` | same visibility | 404 if you may not see it |
| `POST /leave/requests/{id}/cancel` | the owner, pending only | 404 for anyone else |
| `POST /leave/requests/{id}/approve` | the requester's manager | 403 employee, 403 self, 404 not your report, 409 not pending |
| `POST /leave/requests/{id}/reject` | the requester's manager, body `{reason}` 5 to 500 chars | 400 `reason_required` |

Admin approves or rejects only when the requester has no manager (D-002). Errors use `{error:{code,message,request_id,details}}` (D-032). The OpenAPI file `contracts/atlas-api.openapi.json` is regenerated (`dotnet build api/Atlas.Api -p:GenerateOpenApi=true`) and the drift test passes.

## Rules

| Rule | Where | Answer |
|---|---|---|
| `Idempotency-Key` header, 8 to 64 chars, per user and endpoint | create | 400 `idempotency_key_required` / `idempotency_key_invalid` |
| Same key + same body: first response again, no new row (D-036) | create | 200 replay |
| Same key + other body (hash of type, dates, half day, reason, source) | create | 409 `idempotency_key_reused` |
| Parallel calls with one key | create | one row; the rest replay |
| Dates valid, end not before start, not in the past, one calendar year, half day = one day | create | 400 `bad_dates` |
| Working days from the A-010 helper (no weekends, seeded holidays); 0 working days refused | create | 400 `bad_dates` |
| More days than the type allows | create | 422 `too_many_days` |
| Overlap with own pending or approved request (cancelled and rejected do not count) | create | 409 `overlapping_request` |
| Balance: entitled - used - pending >= days | create | 422 `insufficient_balance` |
| Reason at most 500 chars; `source` = `web` or `agent` (D-045) | create | 400 |
| `pending_days` reserved on create; released on cancel and reject; moved to `used_days` on approve | all | tested |
| Statuses `pending`, `approved`, `rejected`, `cancelled`; only pending moves (D-045, D-061) | all | 409 `not_pending` |
| Optimistic concurrency: the decision first does `UPDATE ... WHERE status = 'pending'` in a transaction; one caller gets the row, the others get 409. Balance is changed with SQL deltas after that gate | approve, reject, cancel | one 200, rest 409 |
| `audit_log` row for every create, cancel, approve, reject (before and after status, actor, request id) and for every refused decision (`*_refused`) | all | tested |
| `outbox` row with status `would_send` on approve and reject; no email service (D-052) | decision | tested |
| Database: status check, source check, approver is never the requester, RLS on the new tables, `atlas_ai` has no rights on them | migration `LeaveRequests` | tested on Postgres |

## Tests (exact counts, run on 2026-11-30)

```
cd api
dotnet build            -> 0 Warning(s), 0 Error(s)
dotnet test             -> Passed: 136, Skipped: 6, Failed: 0, Total: 142
ATLAS_TEST_DB=<throwaway Postgres 16.2, no extensions> dotnet test
                        -> Passed: 142, Skipped: 0, Failed: 0, Total: 142
```

87 of the 142 are new in `api/Atlas.Tests/LeaveRequestTests.cs` (82 run without a database, 5 need `ATLAS_TEST_DB`): rule unit tests, create, replay, 409 on another body, overlap, balance, past dates, cancel, role matrix (manager, non-report 404, self 403, employee 403, admin 403 or allowed), reject reason, double approve, list scoping, audit rows, outbox rows, pending-days movements. The 5 Postgres tests: 6 parallel approvals give one 200 and five 409 (balance moves once, one audit row, one outbox row); approve and reject at the same time give one decision; parallel creates with one key make one row; the new tables are closed to `atlas_ai` and the audit log stays append only; the database refuses a self decision and a bad status. The Postgres tests ran 8 times in a row with no failure after the fix below.

A finding from the race test: the first version read the balance before the decision was final, so a loser of two simultaneous approvals could write `pending_days = -5` and hit the database check (500). Fixed by the status gate and SQL deltas described above.

## Honest limits

- No email is sent; the outbox row is the "would send" record (D-052).
- Cancelling an approved request is refused (409); it is a COULD in D-061. No manager withdraw.
- Idempotency records are kept for ever (no clean-up job yet). The replay body is the stored first response.
- The audit "from where" is the request id only; no IP address is stored.
- Race tests ran on one local Postgres 16.2; no load test. A parallel create by the same user for different dates can lose the balance race and gets 409 `conflict` (retry).
- The role checks use the role in the database, never the request body. The approve and reject routes are not in the AI service call path (a test reads the `ai/` sources).
- Not done here: web screens (A-026), the LangGraph workflow (A-021), the team calendar (A-035).
