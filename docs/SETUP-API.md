# Setup API (v0.5.0)

Goal: an admin can set Atlas up from the web app, with no SQL. No database schema change: every route uses the existing tables (`orgs`, `departments`, `leave_types`, `leave_balances`, `holidays`).

Rules for every route below:
- Prefix `/api/v1/admin`, admin only (403 `forbidden` for others), org taken from the caller, never from the body.
- JSON in snake_case, like the rest of the API. Errors use the existing error shape (`code`, `message`, `request_id`).
- Every write adds one audit row (actions named below) in the same transaction.
- Validation errors are 400 with a plain-English `message`.

## Read

`GET /admin/setup?year=2026` (year defaults to the current UTC year)

```json
{
  "org": { "id": "uuid", "name": "Atlas" },
  "year": 2026,
  "departments": [{ "id": "uuid", "slug": "engineering", "name": "Engineering", "people": 2 }],
  "leave_types": [{ "id": "uuid", "code": "annual", "name": "Annual", "max_days_per_request": 20, "needs_approval": true }],
  "holidays": [{ "date": "2026-12-25", "name": "Christmas Day", "region": "national" }],
  "allowance": [{ "leave_type_id": "uuid", "people_with_balance": 2, "people_without_balance": 0 }],
  "people": { "active": 2, "without_manager": 1, "without_department": 0 }
}
```
`people` counts active users. `allowance` is for `year`.

## Company

`PATCH /admin/org` body `{ "name": "Acme" }` (1 to 80 characters) returns `{ "id", "name" }`. Audit `org.renamed`.

## Departments

- `POST /admin/departments` body `{ "name": "Sales" }` (1 to 60 characters). The slug is made from the name (lower case, letters, digits and `-`). Returns 201 with the department (`people: 0`). 409 `duplicate_department` if the slug exists. Audit `department.created`.
- `PATCH /admin/departments/{id}` body `{ "name": "..." }` renames (the slug stays). 404 if not in the caller's org. Audit `department.renamed`.
- No delete (people and documents point at departments).

## Leave types

- `POST /admin/leave-types` body `{ "name": "Annual", "code": "annual" (optional, made from the name), "max_days_per_request": 20 (1 to 60), "needs_approval": true }`. 201 with the type. 409 `duplicate_leave_type` if the code exists. Audit `leave_type.created`.
- `PATCH /admin/leave-types/{id}` body with any of `name`, `max_days_per_request`, `needs_approval`. 200 with the type. Audit `leave_type.updated`.
- No delete.

## Holidays

- `POST /admin/holidays` body `{ "date": "2026-12-25", "name": "Christmas Day" }`. Region is `national`. 201 with the holiday. 409 `duplicate_holiday` if that date exists. Audit `holiday.added`.
- `DELETE /admin/holidays/{date}` 204, or 404. Audit `holiday.removed`.

## Yearly allowance

- `POST /admin/allowance` body `{ "leave_type_id": "uuid", "year": 2026, "entitled_days": 24 }` (0 to 365, steps of 0.5). Creates a balance for every ACTIVE person in the org who has none for that type and year. Never changes an existing balance. Returns `{ "created": 3, "skipped": 2 }`. Audit `allowance.applied` (one row, counts in the detail).
- `PUT /admin/users/{id}/balances` body `{ "leave_type_id": "uuid", "year": 2026, "entitled_days": 26 }` sets one person's entitlement, creating the row if missing. 409 `below_used` if `entitled_days` is less than used plus pending. Uses the row version, so a concurrent change gives 409 `stale_version`. Returns the balance (`leave_type`, `year`, `entitled_days`, `used_days`, `pending_days`, `remaining_days`). Audit `balance.set`.

## Approvals: who may decide

Leave request objects returned by `GET /leave/requests` and `GET /leave/requests/{id}` gain `"can_decide": true|false`: true only when the request is pending and the caller may approve or reject it now (the same rule as the approve route, `LeaveRules.WhyNotApprover`). The web app shows Approve and Reject only when it is true, and otherwise "Waiting for their manager".
