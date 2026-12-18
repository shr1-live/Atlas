# Setup API (v0.5.0)

Goal: an admin can set Atlas up from the web app, with no SQL. No database schema change: every route uses the existing tables (`orgs`, `departments`). The old leave-type, holiday and allowance routes were removed on 2026-12-18.

Rules for every route below:
- Prefix `/api/v1/admin`, admin only (403 `forbidden` for others), org taken from the caller, never from the body.
- JSON in snake_case, like the rest of the API. Errors use the existing error shape (`code`, `message`, `request_id`).
- Every write adds one audit row (actions named below) in the same transaction.
- Validation errors are 400 with a plain-English `message`.

## Read

`GET /admin/setup`

```json
{
  "org": { "id": "uuid", "name": "Atlas" },
  "departments": [{ "id": "uuid", "slug": "engineering", "name": "Engineering", "people": 2 }],
  "people": { "active": 2, "without_manager": 1, "without_department": 0 }
}
```
`people` counts active users.

## Company

`PATCH /admin/org` body `{ "name": "Acme" }` (1 to 80 characters) returns `{ "id", "name" }`. Audit `org.renamed`.

## Departments

- `POST /admin/departments` body `{ "name": "Sales" }` (1 to 60 characters). The slug is made from the name (lower case, letters, digits and `-`). Returns 201 with the department (`people: 0`). 409 `duplicate_department` if the slug exists. Audit `department.created`.
- `PATCH /admin/departments/{id}` body `{ "name": "..." }` renames (the slug stays). 404 if not in the caller's org. Audit `department.renamed`.
- No delete (people and documents point at departments).
