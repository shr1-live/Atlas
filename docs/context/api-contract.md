# API contract summary

Source: `contracts/atlas-api.openapi.json` (OpenAPI 3.1.1, "Atlas Core API", v1).

All `/api/v1/*` routes require a Supabase JWT Bearer token. Health routes are anonymous.

| Method | Path | Operation | Auth | Notes |
|---|---|---|---|---|
| GET | `/health/live` | `HealthLive` | no | Liveness check. |
| GET | `/health/ready` | `HealthReady` | no | Readiness check. |
| GET | `/api/v1/me` | `GetMe` | yes | Current user profile, role, departments, manager. |
| GET | `/api/v1/leave/types` | `GetLeaveTypes` | yes | Leave type list. |
| GET | `/api/v1/leave/balance` | `GetLeaveBalance` | yes | Own balance; optional `year` query. |
| GET | `/api/v1/leave/working-days` | `GetWorkingDays` | yes | Working day count; `start_date`, `end_date` query. |
| GET | `/api/v1/holidays` | `GetHolidays` | yes | Holidays; optional `year` query. |
| GET | `/api/v1/audit` | `GetAudit` | yes | Audit page; `entity_type`, `entity_id`, `cursor`, `limit` query. Admin role enforced by API. |
| GET | `/api/v1/team/calendar` | `GetTeamCalendar` | yes | Team approved leave window; `from` query. |
| POST | `/api/v1/leave/requests` | `CreateLeaveRequest` | yes | Create leave request; `Idempotency-Key` header. |
| GET | `/api/v1/leave/requests` | `ListLeaveRequests` | yes | List requests; `status`, `scope`, `cursor`, `limit` query. |
| GET | `/api/v1/leave/requests/{id}` | `GetLeaveRequest` | yes | Request detail. |
| POST | `/api/v1/leave/requests/{id}/cancel` | `CancelLeaveRequest` | yes | Cancel request. |
| POST | `/api/v1/leave/requests/{id}/approve` | `ApproveLeaveRequest` | yes | Approve request (human flow, not AI). |
| POST | `/api/v1/leave/requests/{id}/reject` | `RejectLeaveRequest` | yes | Reject request with reason body. |

Errors use the standard body: `{ "error": { "code", "message", "request_id", "details?" } }`.

- `POST /api/v1/access-requests` is public (no token, 202 with one fixed reply, throttled, 8 KB). Admin routes for it: `GET /api/v1/access-requests`, `POST /api/v1/access-requests/{id}/approve` and `POST /api/v1/access-requests/{id}/reject`. It never creates a user. See `docs/API-CONTRACT.md`.
