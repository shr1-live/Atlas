Owner: shr1-live (repo owner)
Last updated: 2026-12-04
Update when: a route, a role rule, an error code or a rate limit changes.

# Atlas API contract

This page lists the routes that exist in the code today, for the two services. It was written from the code on 2026-12-04, not from the plan. Sources: `api/Atlas.Api/Endpoints/*.cs`, `api/Atlas.Api/Auth/Auth.cs`, `api/Atlas.Api/Http/Errors.cs` (Core API) and `ai/atlas_ai/service/app.py`, `auth.py`, `errors.py`, `config.py` (AI service). The machine-readable file for Core is `contracts/atlas-api.openapi.json` (25 operations; a test compares it with the code). The AI service has no OpenAPI file; this page is its only contract. A shorter route list for workers is `docs/context/api-contract.md`.

Nothing here is deployed. There is no live URL. Both services ran only on a local machine with test signing keys (`docs/evidence/w5-wiring.md`).

## Rules for both services

- Sign-in: every route except the health routes needs `Authorization: Bearer <Supabase JWT>`. Each service checks the token itself (issuer, audience, signature, expiry). A missing or bad token is 401 `unauthorized`.
- Roles are `employee`, `manager`, `admin`. The role is read from the database (Core) or from Core `GET /api/v1/me` (AI service). It is never read from the request body or a token claim.
- Error body for every failure: `{"error": {"code", "message", "request_id", "details"?}}`. `details` is optional. `request_id` is also in the `X-Request-Id` header.
- Dates are `YYYY-MM-DD`. Core uses snake_case JSON.
- Lists in Core use `limit` and `cursor` (opaque text from `next_cursor`). A bad cursor is 400 `bad_request`. The answer is `{items, next_cursor}`.
- Core limits (W5-X4): 120 requests a minute per signed-in user (per client address when there is no valid token), counted on `/api` only; over it is 429 `rate_limited` with `Retry-After` (seconds). Request bodies over 1 MB (`Content-Length` or chunked) are 413 `too_large`; Core has no upload route. Both are set with `Limits__RequestsPerMinute` (0 turns the limit off) and `Limits__MaxBodyBytes`. Every `/api` response has `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; outside Development every response has `Strict-Transport-Security: max-age=31536000` (no preload). Behind a proxy the address is the proxy's unless `Proxy__ForwardedHeaders=true` is set (default off). When on, only `X-Forwarded-For` and `X-Forwarded-Proto` are honoured, one hop (the last entry, the one the nearest proxy appended; anything the client put before it is ignored), and known proxies are cleared, so set it only where the host is reachable through its trusted proxy alone (Render). When off, those headers are ignored and cannot be spoofed. Tests: `ForwardedHeadersTests.cs`. Chunked bodies (no `Content-Length`): Kestrel enforces the cap while reading and the API maps that to 413 `too_large`; the in-memory test server does not enforce `MaxRequestBodySize`, so automated tests prove only the 413 mapping (the body is made to throw what Kestrel throws) and record the limitation (`HttpLimitsTests.cs`). The Kestrel enforcement itself is not covered by an automated test; check it by hand against a real run with a chunked `curl`.
- One public route exists besides the health routes: `POST /api/v1/access-requests` (below). It needs no token, has its own limit (`Limits__AccessRequestsPerMinute`, default 5 a minute per client address, 0 turns it off; over it is 429 `rate_limited` with `Retry-After`) and its own 8 KB body cap (413 `too_large`). The 120 a minute limit above applies to it as well.
- A thing the caller may not see is 404, not 403, where the code says so (leave requests, documents, invites).

## Core API (.NET, `api/`)

Base path `/api/v1`. All routes need a token and an active Atlas account, except the public `POST /api/v1/access-requests`. A valid token with no account is 403 `no_account`; a disabled account is 403 `account_disabled`. A role that lacks a route gets 403 `forbidden`. Rate limit and body cap: see Core limits above.

| Method | Path | Roles | What it does | Errors besides 401 and 403 |
|---|---|---|---|---|
| GET | `/health/live` | none (anonymous) | `{status: ok}` | none |
| GET | `/health/ready` | none (anonymous) | `{status, db, ai}`; `ai` is `up`, `down`, `asleep` or `not_configured` | 503 `auth_not_configured`, 503 `db_unavailable` |
| GET | `/api/v1/me` | any | The caller: id, name, email, role, departments, manager | none |
| GET | `/api/v1/leave/types` | any | Leave types with `max_days_per_request` and `needs_approval` | none |
| GET | `/api/v1/leave/balance?year=` | any | The caller's own balance rows (entitled, used, pending, available). There is no `user_id` parameter | 400 `bad_request` (year outside 2020 to 2100) |
| GET | `/api/v1/leave/working-days?start_date=&end_date=` | any | Working days in a range, without weekends and holidays | 400 `bad_dates` (invalid date, end before start, range over 366 days) |
| GET | `/api/v1/holidays?year=` | any | Holidays of the organisation for a year | 400 `bad_request` (year) |
| GET | `/api/v1/team/calendar?from=` | any | Approved leave of people in the caller's departments for a 31-day window. Label is always "Away"; no leave type, no user id | 400 `bad_dates` (bad `from`, or outside one year back and two years ahead) |
| GET | `/api/v1/audit?entity_type=&entity_id=&cursor=&limit=` | admin | Audit rows, newest first (limit 1 to 50, default 25) | 400 `bad_request` (cursor) |
| GET | `/api/v1/audit/export?entity_type=&entity_id=` | admin | CSV file (`text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="atlas-audit-<yyyy-MM-dd>.csv"`, `Cache-Control: no-store`). Same filters as the list, newest first, at most 10,000 rows; `X-Row-Limit-Reached: true` when cut. Columns: `time_utc,actor,action,object_type,object_id,request_id` (actor is the display name, never the e-mail; no before/after, no IP, no free text). RFC 4180 quoting; a cell that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`; NUL is removed and CR becomes LF. The export is audited as `audit.export` (row count and filter, not the data). Cross-origin callers can read `Content-Disposition` and `X-Row-Limit-Reached` | 401, 403 `forbidden` |
| POST | `/api/v1/leave/requests` | any | Create a leave request. Header `Idempotency-Key` (8 to 64 characters) is required. Body: `leave_type`, `start_date`, `end_date`, `half_day` (`am` or `pm`, optional), `reason` (up to 500, optional), `source` (`web` or `agent`, default `web`). 201 with the request. Same key and same body replays the first answer (header `Idempotent-Replay: true`) | 400 `idempotency_key_required`, `idempotency_key_invalid`, `bad_request`, `bad_dates` (end before start, in the past, crosses a calendar year, half day over several days, no working day); 409 `idempotency_key_reused` (same key, other body), 409 `overlapping_request`, 409 `conflict` (balance changed at the same moment); 422 `too_many_days`, 422 `insufficient_balance` |
| GET | `/api/v1/leave/requests?scope=&status=&cursor=&limit=` | any | List requests, newest start date first (limit 1 to 50, default 25). Employee: own. Manager: own and direct reports. Admin: the whole organisation, read only. `scope=mine` limits to own; `scope=team` is accepted | 400 `bad_request` (status, scope or cursor not valid) |
| GET | `/api/v1/leave/requests/{id}` | any | One request, if the caller may see it (owner, the owner's manager, or admin) | 404 `not_found` |
| POST | `/api/v1/leave/requests/{id}/cancel` | any (owner only) | Cancel the caller's own pending request. Releases the pending days | 404 `not_found` (not the owner's), 409 `not_pending` |
| POST | `/api/v1/leave/requests/{id}/approve` | manager, admin | Approve a pending request. Only the requester's manager, or an admin when the requester has no manager. Never the requester | 403 `self_approval`, 403 `not_approver`, 403 `forbidden` (employee), 404 `not_found` (cannot see it), 409 `not_pending`, 409 `balance_missing` |
| POST | `/api/v1/leave/requests/{id}/reject` | manager, admin | Same rules as approve. Body `{reason}` of 5 to 500 characters is required | 400 `reason_required`, plus the errors of approve |
| POST | `/api/v1/invites/accept` | signed-in person with no account yet (the web page `/accept-invite` signs the person in first, then calls this; the token travels only in this body) | Body `{token, display_name?}`. Turns a pending invite into an account when the token e-mail is verified and equals the invite e-mail. 201 with the caller's profile | 400 `bad_request` (no token, name over 80), 404 `not_found` (one answer for unknown, used, revoked, expired, wrong e-mail or unverified e-mail), 409 `user_exists` |
| POST | `/api/v1/admin/invites` | admin | Create an invite. Body: `email`, `role`, `departments` (slugs, up to 10), `manager_id?`, `expires_in_days?` (1 to 30). 201 with the one-time token and `email_sent` (true only when the invite e-mail was handed to the mail server; false when e-mail is not configured or sending failed, the invite exists either way) | 400 `bad_request` (details name the field), 409 `user_exists`, 409 `invite_exists` |
| GET | `/api/v1/admin/invites?cursor=&limit=` | admin | List invites (limit 1 to 200, default 100) | 400 `bad_request` (cursor) |
| DELETE | `/api/v1/admin/invites/{id}` | admin | Revoke an invite. 204; revoking an already revoked invite is also 204 | 404 `not_found`, 409 `invite_accepted` |
| POST | `/api/v1/access-requests` | none (anonymous) | Public "Request access" form. Body `{email, full_name, department?, reason?}`; only these four fields are read. Email is trimmed, lowercased, up to 254 characters and must look like an address; `full_name` 1 to 80; `department` up to 80; `reason` up to 500 (new lines allowed); control characters are refused. Always 202 `{status: "received", message}` when the body is valid: the same answer for a new address, a repeat of a pending request, a person who already has an account and an address with a pending invite, so the route cannot be used to find out who exists. It never creates a user, an invite or a role. The request goes to the one default organisation (`AccessRequests__OrgId`, else the only organisation; with several and none set nothing is stored and the answer is still 202). Only one pending request per address is kept | 400 `bad_request` (details name the field), 413 `too_large`, 429 `rate_limited` |
| GET | `/api/v1/access-requests?status=&cursor=&limit=` | admin | Requests of the caller's organisation, newest first (limit 1 to 200, default 100). `status` is `pending` (default), `approved`, `rejected` or `all`. Items: `id, email, full_name, department, reason, status, created_at, decided_at`. The text was typed by a stranger: show it as plain text | 400 `bad_request` (status, cursor) |
| POST | `/api/v1/access-requests/{id}/approve` | admin | Body `{role, departments (slugs), manager_id?, expires_in_days?}`: the admin chooses, never the requester. Runs the normal create-invite code and marks the request approved in the same transaction. 200 with the invite, its one-time token and `email_sent` (same meaning as create invite; a mail failure never fails the approval). Audited as `admin.access_request_approve` | 400 `bad_request` (same rules as create invite), 404 `not_found` (other organisation), 409 `request_not_pending`, 409 `user_exists`, 409 `invite_exists` |
| POST | `/api/v1/access-requests/{id}/reject` | admin | Marks the request rejected. 204. Audited as `admin.access_request_reject`. The person may ask again later | 404 `not_found`, 409 `request_not_pending` |
| GET | `/api/v1/admin/users?cursor=&limit=` | admin | List people (limit 1 to 200, default 100) | 400 `bad_request` (cursor) |
| PATCH | `/api/v1/admin/users/{id}` | admin | Body `{status}` with `active` or `disabled`. Nothing else can be changed | 400 `bad_request` (other field, bad status), 404 `not_found`, 409 `cannot_disable_self`, 409 `last_admin`, 409 `not_accepted` |

Notes:

- The AI service may call only `GET /api/v1/me`, `leave/balance`, `leave/working-days` and `team/calendar` (its Core client has three GET methods, the access check adds `/me`). Create, cancel, approve and reject are never called by it.
- Approve, reject and refused attempts write an audit row. Pending days are reserved on create, released on cancel or reject, and moved to used on approve. A leave type that needs no approval is approved at once.
- Creating a request accepts `source: agent`. The web sets it when the form was pre-filled by the draft.

## AI service (Python, `ai/atlas_ai/service`)

No `/api` prefix. The browser calls it with the same Supabase JWT. Role and departments come from Core `GET /api/v1/me` with the caller's own token (default when `ATLAS_CORE_URL` is set) or from a local dev users file. CORS allows only the web origin (`GET, POST, PATCH, DELETE`). Request bodies are capped (16,384 bytes for JSON, 3,000,000 bytes for an upload): too large is 413 `payload_too_large`.

Limits per person per minute (from `config.py`): ask 10, leave draft 10, documents 60, feedback 30. Failed sign-ins: 20 per minute per client IP, checked before authentication. Over a limit is 429 `rate_limited` with a `Retry-After` header.

Errors on every authenticated route: 401 `unauthorized`, 403 `account_disabled` (no access), 429 `rate_limited`, 503 `core_unavailable` (Core could not give the role), 422 `validation_error` (body shape; `details.fields` holds `loc` and `type` only, never the input).

| Method | Path | Roles | What it does | Errors besides the common ones |
|---|---|---|---|---|
| GET | `/health/live` | none | `{status: ok}` | none |
| GET | `/health/ready` | none | `{status: ok, db: ok, fake or down}` | 503 `{status: down}` |
| POST | `/v1/ask` | any | Body `{question, document_id?}` (question 2 to 500 characters). `document_id` answers from that one document only. A summary request ("what is this document about", "summarise ...") reads the document's first passages instead of searching; its sources have `similarity: null`. Returns `{request_id, answer, refused, reason, cited, generator, sources, ...}`. Each source is `{n, document_id, title, excerpt, similarity, page?}`; `page` (the PDF page the passage starts on) is present only for PDF documents. Refusal is a 200 with `refused: true` and `reason` (`no_evidence`, `unsafe_content`, or `pick_document`: a summary with no document named) | 422 `validation_error` (question too short); 404 `not_found` (`document_id` unknown, flagged, or not readable by the caller) |
| POST | `/v1/leave/draft` | any | Body `{text (2 to 500), key?}` (`key` 8 to 64 letters, digits or `-`, to answer a question). Returns `{status, key, proposal, question, refusal, injection_suspected}`. `status` is `done`, `needs_input`, `refused` or `error`. The proposal always has `saved: false`. Nothing is stored, approved or rejected | 503 `core_not_configured` (no Core URL), 503 `core_unavailable` or `deadline` (Core kept failing), 502 `core_refused` or `bad_core_reply` (error body has `details.key`) |
| GET | `/v1/documents` | any | Documents the caller may read (own departments or organisation-wide, ready only). Admin sees all, with `flag_reasons` | none |
| POST | `/v1/documents` | admin | Upload one file (`multipart/form-data`: `file`, `department`, `visibility` = `department` or `org`, `title?`). Types txt, md, pdf, docx; up to 2 MB, a pdf up to 10 MB (env `ATLAS_MAX_PDF_BYTES`). A pdf keeps a page number for each passage. A document with more than 3000 passages (env `ATLAS_MAX_CHUNKS`) is refused. 201 with `{id, title, chunks, status, flag_reasons, warning}`. A file with instruction-like text is stored as `flagged` and excluded from answers | 403 `forbidden`, 409 `duplicate_document`, 413 `file_too_large`, 413 `document_too_complex`, 413 `too_many_chunks`, 415 `unsupported_type`, 422 `validation_error`, `document_unreadable`, `document_empty`, `extract_timeout` |
| GET | `/v1/documents/{id}` | any | One document with its numbered passages, if the caller may read it | 404 `not_found` (also for a document the caller may not see) |
| PATCH | `/v1/documents/{id}` | admin | Body `{action}` = `flag` or `clear`. Returns the document | 403 `forbidden`, 404 `not_found` |
| DELETE | `/v1/documents/{id}` | admin | Delete a document and its passages. 204 | 403 `forbidden`, 404 `not_found` |
| POST | `/v1/feedback` | any | Body `{request_id, helpful}` for an answer the caller got. 204. No free text | 404 `not_found` (unknown request id, or not the caller's) |
| GET | `/v1/admin/stats?days=7` | admin | `days` 1 to 30 (default 7). Counts and timings from `ai.request_log`, never question, answer, file name or user id: `totals` per kind (`ask`, `upload`, `leave_draft`, `feedback`), `answered`, `refused`, `errors`, `refusals_by_reason[{reason,count}]`, `latency_ms` per kind `{count,p50,p95,max}`, `model_use{calls_today,daily_cap_per_user,model_enabled}`, `documents{total,flagged}`, `since`, `days`, `retention_days` (30) and `source` (`memory` resets on restart, `postgres` is kept) | 403 `forbidden`, 422 `validation_error` (days out of range) |

Notes:

- The role name for the admin is `admin` (the old value `hr_admin` is mapped to it).
- There is no approve, reject or create-leave route in the AI service. The local end-to-end script checks that guesses such as `/v1/leave/approve` answer 404 or 405.
- No real Gemini call is part of any route in a recorded run. `GeminiModel` exists, and `create_app_from_env()` builds one only when `GEMINI_API_KEY` is set (tested with a fake transport, never called for real); without a key `generator` is the extractive passage.
- The MCP server (`ai/atlas_ai/mcp_server.py`, stdio only, not HTTP) is described in `docs/mcp.md`: tools `search_documents`, `check_leave_balance`, `list_team_calendar`, all read-only.

## Open gaps

- The AI service has no OpenAPI file and no drift test of its own; this page is checked by reading the code.
- No route was run against a real Supabase token or from a real browser.
