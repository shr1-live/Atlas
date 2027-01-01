Owner: shr1-live (repo owner)
Last updated: 2026-12-11
Update when: a route, a role rule, an error code or a rate limit changes.

# Atlas API contract

This page lists the routes that exist in the code today, for the two services. It was written from the code on 2026-12-04, not from the plan. Sources: `api/Atlas.Api/Endpoints/*.cs`, `api/Atlas.Api/Auth/Auth.cs`, `api/Atlas.Api/Http/Errors.cs` (Core API) and `ai/atlas_ai/service/app.py`, `auth.py`, `errors.py`, `config.py` (AI service). The machine-readable file for Core is `contracts/atlas-api.openapi.json` (the operations listed below; a test compares it with the code). The AI service has no OpenAPI file; this page is its only contract. A shorter route list for workers is `docs/context/api-contract.md`.

Nothing here is deployed. There is no live URL. Both services ran only on a local machine with test signing keys (`docs/evidence/w5-wiring.md`).

## Rules for both services

- Sign-in: every route except the health routes needs `Authorization: Bearer <Supabase JWT>`. Each service checks the token itself (issuer, audience, signature, expiry). A missing or bad token is 401 `unauthorized`.
- Roles are `employee`, `manager`, `admin`. The role is read from the database (Core) or from Core `GET /api/v1/me` (AI service). It is never read from the request body or a token claim.
- Error body for every failure: `{"error": {"code", "message", "request_id", "details"?}}`. `details` is optional. `request_id` is also in the `X-Request-Id` header.
- Dates are `YYYY-MM-DD`. Core uses snake_case JSON.
- Lists in Core use `limit` and `cursor` (opaque text from `next_cursor`). A bad cursor is 400 `bad_request`. The answer is `{items, next_cursor}`.
- Core limits (W5-X4): 120 requests a minute per signed-in user (per client address when there is no valid token), counted on `/api` only; over it is 429 `rate_limited` with `Retry-After` (seconds). Request bodies over 1 MB (`Content-Length` or chunked) are 413 `too_large`; Core has no upload route. Both are set with `Limits__RequestsPerMinute` (0 turns the limit off) and `Limits__MaxBodyBytes`. Every `/api` response has `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; outside Development every response has `Strict-Transport-Security: max-age=31536000` (no preload). Behind a proxy the address is the proxy's unless `Proxy__ForwardedHeaders=true` is set (default off). When on, only `X-Forwarded-For` and `X-Forwarded-Proto` are honoured, one hop (the last entry, the one the nearest proxy appended; anything the client put before it is ignored), and known proxies are cleared, so set it only where the host is reachable through its trusted proxy alone (Render). When off, those headers are ignored and cannot be spoofed. Tests: `ForwardedHeadersTests.cs`. Chunked bodies (no `Content-Length`): Kestrel enforces the cap while reading and the API maps that to 413 `too_large`; the in-memory test server does not enforce `MaxRequestBodySize`, so automated tests prove only the 413 mapping (the body is made to throw what Kestrel throws) and record the limitation (`HttpLimitsTests.cs`). The Kestrel enforcement itself is not covered by an automated test; check it by hand against a real run with a chunked `curl`.
- One public route exists besides the health routes: `POST /api/v1/access-requests` (below). It needs no token, has its own limit (`Limits__AccessRequestsPerMinute`, default 5 a minute per client address, 0 turns it off; over it is 429 `rate_limited` with `Retry-After`) and its own 8 KB body cap (413 `too_large`). The 120 a minute limit above applies to it as well.
- A thing the caller may not see is 404, not 403, where the code says so (documents, invites, chats).

## Core API (.NET, `api/`)

Base path `/api/v1`. All routes need a token and an active Atlas account, except the public `POST /api/v1/access-requests`. A valid token with no account is 403 `no_account`; a disabled account is 403 `account_disabled`. A role that lacks a route gets 403 `forbidden`. Rate limit and body cap: see Core limits above.

| Method | Path | Roles | What it does | Errors besides 401 and 403 |
|---|---|---|---|---|
| GET | `/health/live` | none (anonymous) | `{status: ok}` | none |
| GET | `/health/ready` | none (anonymous) | `{status, db, ai}`; `ai` is `up`, `down`, `asleep` or `not_configured` | 503 `auth_not_configured`, 503 `db_unavailable` |
| GET | `/api/v1/me` | any | The caller: id, name, email, role, departments, manager | none |
| GET | `/api/v1/audit?entity_type=&entity_id=&cursor=&limit=` | admin | Audit rows, newest first (limit 1 to 50, default 25) | 400 `bad_request` (cursor) |
| GET | `/api/v1/audit/export?entity_type=&entity_id=` | admin | CSV file (`text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="atlas-audit-<yyyy-MM-dd>.csv"`, `Cache-Control: no-store`). Same filters as the list, newest first, at most 10,000 rows; `X-Row-Limit-Reached: true` when cut. Columns: `time_utc,actor,action,object_type,object_id,request_id` (actor is the display name, never the e-mail; no before/after, no IP, no free text). RFC 4180 quoting; a cell that starts with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`; NUL is removed and CR becomes LF. The export is audited as `audit.export` (row count and filter, not the data). Cross-origin callers can read `Content-Disposition` and `X-Row-Limit-Reached` | 401, 403 `forbidden` |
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
| GET | `/api/v1/chats` | any (own chats only) | The caller's saved chats, newest `updated_at` first, at most 100: `[{id, title, updated_at}]` | none |
| GET | `/api/v1/chats/{id}` | any (owner only) | One chat: `{id, title, doc, items, updated_at}`. `doc` is `{id, title}` or null; `items` is the JSON array the web client saved, returned unchanged | 404 `not_found` (missing, or another person's, also for admins), 422 `validation_error` (bad id) |
| PUT | `/api/v1/chats/{id}` | any (owner only) | Create or replace the caller's chat. Body `{title, doc, items}`: `title` 1 to 120 characters after trimming; `doc` null or `{id (1 to 64), title (up to 120)}` (other doc fields are dropped); `items` a JSON array of at most 400 entries and 200 KB. 200 `{id, updated_at}`. The key is (caller, id): an id another person also uses creates the caller's own chat and never touches theirs. Saving a 101st chat removes the caller's oldest chats (by `updated_at`) so 100 stay | 400 `bad_request` (not valid JSON), 413 `too_large` (items over 200 KB), 415 `unsupported_type` (not JSON), 422 `validation_error` (bad id, title, doc or items; details name the field), 422 `too_many_items` |
| DELETE | `/api/v1/chats/{id}` | any (owner only) | Delete one of the caller's chats. 204 | 404 `not_found`, 422 `validation_error` (bad id) |
| DELETE | `/api/v1/chats` | any | Delete all of the caller's chats. 204, also when there were none | none |

Notes:

- The AI service may call only `GET /api/v1/me` (the access check). It never creates, changes, approves or rejects anything in Core.
- Admin actions and refused attempts write an audit row in the same transaction.
- Chats are private: every chat query is filtered by the caller's id from the token. No role, admin included, can list, read, change or delete another person's chat; the answer is 404. Chat ids are 1 to 64 characters of letters, digits and dashes (422 `validation_error` otherwise). Titles and items hold questions and answers: they are never logged and not written to the audit log. Chats are stored in `core.chats` (items and doc as `jsonb`; RLS on, the AI service role has no access) and are removed with their owner's user row. Disabling a person keeps their chats.

## AI service (Python, `ai/atlas_ai/service`)

No `/api` prefix. The browser calls it with the same Supabase JWT. Role and departments come from Core `GET /api/v1/me` with the caller's own token (default when `ATLAS_CORE_URL` is set) or from a local dev users file. CORS allows only the web origin (`GET, POST, PATCH, DELETE`). Request bodies are capped (16,384 bytes for JSON, 3,000,000 bytes for an upload): too large is 413 `payload_too_large`.

Limits per person per minute (from `config.py`): ask 10, documents 60, feedback 30. Failed sign-ins: 20 per minute per client IP, checked before authentication. Over a limit is 429 `rate_limited` with a `Retry-After` header.

Errors on every authenticated route: 401 `unauthorized`, 403 `account_disabled` (no access), 429 `rate_limited`, 503 `core_unavailable` (Core could not give the role), 422 `validation_error` (body shape; `details.fields` holds `loc` and `type` only, never the input).

| Method | Path | Roles | What it does | Errors besides the common ones |
|---|---|---|---|---|
| GET | `/health/live` | none | `{status: ok}` | none |
| GET | `/health/ready` | none | `{status: ok, db: ok, fake or down}` | 503 `{status: down}` |
| POST | `/v1/ask` | any | Body `{question, document_id?}` (question 2 to 500 characters). `document_id` answers from that one document only. A summary request ("what is this document about", "summarise ...") reads the document's first passages instead of searching; its sources have `similarity: null`. Returns `{request_id, answer, refused, reason, cited, generator, sources, ...}`. Each source is `{n, document_id, title, excerpt, similarity, page?}`; `page` (the PDF page the passage starts on) is present only for PDF documents. A question with several parts ("compare A and B", "A vs B", two questions in one) also returns `searches`: `[{query, found}]`, at most 3; a part with `found: false` is also named in the answer text. With `reworded: true` the `searches` are other wordings of one question instead (the first search found too little, a model is set). Refusal is a 200 with `refused: true` and `reason` (`no_evidence`, `unsafe_content`, or `pick_document`: a summary with no document named) | 422 `validation_error` (question too short); 404 `not_found` (`document_id` unknown, flagged, or not readable by the caller) |
| GET | `/v1/admin/security?hours=24` | admin | `{source, hours, your_address, can_block, totals, alerts, events, blocks}` (`docs/SECURITY-WATCH.md`). Counts and codes only | 422 hours not 1 to 720 |
| GET | `/v1/admin/actions?limit=50` | admin | `{source, items: [{at, actor, action, target}]}`, newest first, up to 200. Ids and action names only. Kept for a year after `sql/007_audit.sql` | 422 |
| POST | `/v1/admin/security/block` | admin | `{ip, hours}` (1 to 168). 204. The address then gets 403 `address_blocked` everywhere except `/health` | 409 `own_address`; 409 `address_unchecked` until `ATLAS_PROXY_HOPS` is set; 422 not a public address |
| DELETE | `/v1/admin/security/block/{ip}` | admin | 204 | 404 |
| POST | `/v1/admin/security/seen` | admin | `{id, last_at}` (both from the alert) hides it until the same thing happens again. 204 | 422 |
| POST | `/v1/assistant/command` | admin | `{text, pages}` -> `{command, text}`: one name of a fixed list or null. Runs nothing | 429 |
| POST | `/v1/assistant/understand` | admin | `{text, pages, apps}` (text 2 to 2000 characters; `apps`: titles of the apps on the person's computer) -> what the person wants, decided by the model and not by a word list: `{do: "ask"}`, `{do: "command", command, text}`, `{do: "build", title, what, from, tech, server}`, `{do: "change", project, what}`, `{do: "code", what}` or `{do: "question", question}`. `{do: null, reason}` when it could not decide: `no_model`, `key_rejected`, `quota` (300 a day), `model_error`, `slow`, `unclear`, or `secret` (looks like a password: not given to the model). Runs nothing; the words are not logged | 429 |
| GET, POST | `/v1/tasks` | any | The person's own to-do list. GET: `[{id, title, due, done, created_at}]`. POST `{title, due}` (title 1 to 200 characters, `due` a date or null) -> 201 with the task | 409 `tasks_full` (200); 503 `tasks_not_ready` until `sql/011_tasks.sql` has run |
| PATCH, DELETE | `/v1/tasks/{id}` | any | PATCH any of `{title, due, done}` returns the task; DELETE 204 | 404, also for a task of somebody else |
| POST | `/v1/tasks/ask` | any | `{text, today}` (`today`: the date of the person's device) -> `{say, actions: [{what, task, before?}], tasks, confirm, trouble}`. `actions` is written by code: what was really done; `before` is the old title when it was changed. `confirm`: asked to be deleted, nothing is deleted yet (ADR-0080). `trouble`: `no_model`, `secret`, `quota` (60 a day), `timeout`, `key_rejected`, `model_error`, `too_many_steps` | 422 when `today` is more than a day off |
| POST | `/v1/compare` | any | `{kind: "people" or "documents", requirements, items: [{name, text}]}` (one requirement per line, up to 12; 1 to 5 items of up to 8000 characters) -> `{requirements, not_checked, items: [{name, results: [{n, met, quote}], left_out, trouble, provider}], trouble}`. `met`: `yes`, `partly`, `no`, `not_stated`, `unclear`. No score, no order, nothing stored, the `name` field is not given to the model | 422 `too_many_requirements`, `requirement_too_long` |
| POST | `/v1/compare/read` | any | Multipart `file` (txt, md, pdf, docx up to 2 MB) -> `{name, text, cut}`. Not stored. Scanned pages are not read here. 5 a minute, one file at a time for everybody | 413, 415, 422 `no_text`, 429 `busy` |
| POST | `/v1/ask/image` | any | Multipart `file` (PNG, JPEG or WebP up to 4 MB, checked by its first bytes) and `question` (2 to 500 characters), optional `provider` as on `/v1/ask` (then only that one gets the picture) -> `{answer, trouble, generation}`. Not stored | 409 `provider_unavailable`, 413, 415, 422 |
| (reply) | `backup` on `/v1/llm/status` | any | Providers that answer when the default one fails, in this order. Empty unless `ATLAS_BACKUP=1` | |
| GET | `/v1/briefing` | admin | `{days, documents, new_documents, overdue, flagged, missing_topics?}`; each part is `{count, titles}` (at most 3 titles). Counted by code, no AI | 403 |
| (field) | `previous` on `/v1/ask`, `/v1/ask/stream`, `/v1/ask/context` | any | Optional, at most 1100 characters: the question before this one. When the new one leans on it, both are read together, both readings are searched with the caller's access, and the reply has `standalone_question` | 422 when too long |
| (field) | `fresh` on `/v1/ask`, `/v1/ask/stream` | any | `true`: do not use a kept answer ("Regenerate") | |
| (field) | `general` on `/v1/ask`, `/v1/ask/stream` | any | `true`: when the documents hold no answer and no `document_id` is sent, the model may answer from general knowledge. The reply then has `generator: "general"`, `refused: false` and no `sources`. Left out: documents only. A question about the company is still refused with `no_evidence` | |
| (field) | `previous_answer` on `/v1/ask`, `/v1/ask/stream` | any | Optional, at most 6000 characters: the last general answer of this chat, so "make it shorter" is understood. Used only with `general` | 422 when too long |
| (reply) | `calculations`, `second`, `reused` on `/v1/ask`, `/v1/ask/stream` | any | `calculations`: list of texts such as `3 × 180 = 540`, worked out by code. `second`: `{provider, verdict}` with `agrees`, `doubts` or `not_checked`; only when two answer engines are set (`ATLAS_SECOND_CHECK=0` turns it off). `reused: true`: the same prompt with the same passages was answered in the last 6 hours, so no model was called (memory only, `ATLAS_KEEP_ANSWERS=0` turns it off) | |
| PUT | `/v1/documents/{id}/review` | admin | Body `{owner?, review_by?, confirm}` (`review_by` is a date). `confirm: true` marks the content as checked now. Returns the document. Documents carry `owner`, `review_by`, `verified_at`, `review` (`none`, `verified`, `overdue`); a source carries `review` when it is not `none` | 422 a past `review_by` with `confirm`; 503 `review_not_ready` until SQL 005 is run |
| POST | `/v1/gaps` | any | Body `{question}`. The person asks for a topic to be covered. 204. This is the only way a question is stored; the name is not | 429 (10 per minute, or `gaps_full`); 503 `gaps_not_ready` |
| GET | `/v1/admin/gaps` | admin | `[{key, question, people, last_asked, done}]`, open and most asked first | 503 `gaps_not_ready` |
| PATCH, DELETE | `/v1/admin/gaps/{key}` | admin | Body `{done}` for PATCH. 204 | 404 |
| POST | `/v1/admin/gaps/{key}/check` | admin | Asks the topic again with the admin's own access. `{id, status, step, result, titles, trace, answer?}`. `status: waiting` = a document answers it now and an admin must decide; `answer` is there only then. `result`: `still_missing`, `covered`, `rejected`, `gone`. A check that stopped goes on where it stopped | 409 `conflict` (it runs right now); 503 `workflow_not_ready` until `sql/010` has run; 429 |
| POST | `/v1/admin/gaps/checks/{id}/decision` | admin | Body `{covered: true or false}`. Closes the topic or leaves it open. Same reply | 404; 409 when it was decided or replaced |
| (header) | `Server-Timing` | any | Where the time went (`search`, `model`), as milliseconds. Not on streams | |
| POST | `/mcp` | any | Only with `ATLAS_MCP=1`. See `docs/mcp.md` | JSON-RPC errors |
| GET | `/v1/remote` | admin | Only when `ATLAS_FIXER_KEY` is set. `{online}`: is the own computer connected | 404 |
| POST | `/v1/remote/orders` | admin | `{op, body}` for the own computer; `op` is one of info, sites, sites-check, projects, build, job, cancel, computer. 202 `{id}` | 409 `computer_offline`, 413, 422, 429 |
| GET | `/v1/remote/orders/{id}` | admin | `{done, status, answer}`. Only for the person who gave the order; the answer can be read once | 404 |
| POST | `/v1/fixer/orders/{id}` | `X-Atlas-Fixer-Key` | `{status, answer}` from the computer. 204 | 401, 404, 413 |
| POST | `/v1/fixer/next` | `X-Atlas-Fixer-Key` | Only when `ATLAS_FIXER_KEY` is set. `{job: {id, text, by} or null, open_pr: [id]}` (`docs/CHAT-FIX.md`) | 401, 429 |
| POST | `/v1/fixer/{id}` | `X-Atlas-Fixer-Key` | `{status: working, waiting, done or failed, note, url}`. The url must be a pull request on github.com. 204 | 401, 404, 422 |
| POST | `/v1/chat/slack`, `/v1/chat/teams` | signed by the chat app | Only when the secret is set. See `docs/CHAT-APPS.md` | 401 when the signature or the time is wrong |
| POST | `/v1/ask/stream` | any | The same question and the same answer as `/v1/ask`, sent as server-sent events while it is written (`text/event-stream`, `Cache-Control: no-cache, no-store`, `X-Accel-Buffering: no`). Same body, sign-in, ask rate limit (shared with `/v1/ask`), daily model share, document check, passage cleaning and request log (route `/v1/ask/stream`; feedback accepts its `request_id`). The events are listed below | Before the stream starts, as JSON with the status code (same as `/v1/ask`): 401, 422 `validation_error`, 429 `rate_limited`, 404 `not_found`. After it started: an `error` event |
| GET | `/v1/llm/status` | any | Which answer engines this server has: `{"providers":[{"id":"extractive\|gemini\|claude\|ollama","available":bool,"model":str\|null,"reason":"not_configured\|not_running\|model_not_installed\|temporarily_failing\|null"}],"default":id}`. Only the `ollama` entry also has `models` (names Ollama reports; `[]` when not running). 60 requests a minute per person. |
| GET | `/v1/documents` | any | Documents the caller may read (own departments or organisation-wide, ready only). Admin sees all, with `flag_reasons` | none |
| POST | `/v1/documents` | admin | Upload one file (`multipart/form-data`: `file`, `department`, `visibility` = `department` or `org`, `title?`). Types txt, md, pdf, docx; up to 2 MB, a pdf up to 10 MB (env `ATLAS_MAX_PDF_BYTES`). A pdf keeps a page number for each passage. A document with more than 600 passages (env `ATLAS_MAX_CHUNKS`) is refused. 201 with `{id, title, chunks, status, flag_reasons, warning}`. A file with instruction-like text is stored as `flagged` and excluded from answers | 403 `forbidden`, 409 `duplicate_document`, 413 `file_too_large`, 413 `document_too_complex`, 413 `too_many_chunks`, 415 `unsupported_type`, 422 `validation_error`, `document_unreadable`, `document_empty`, `extract_timeout` |
| GET | `/v1/documents/{id}` | any | One document with its numbered passages, if the caller may read it | 404 `not_found` (also for a document the caller may not see) |
| PATCH | `/v1/documents/{id}` | admin | Body `{action}` = `flag` or `clear`. Returns the document | 403 `forbidden`, 404 `not_found` |
| DELETE | `/v1/documents/{id}` | admin | Delete a document and its passages. 204 | 403 `forbidden`, 404 `not_found` |
| POST | `/v1/feedback` | any | Body `{request_id, helpful}` for an answer the caller got. 204. No free text | 404 `not_found` (unknown request id, or not the caller's) |
| GET | `/v1/admin/stats?days=7` | admin | `days` 1 to 30 (default 7). Counts and timings from `ai.request_log`, never question, answer, file name or user id: `totals` per kind (`ask`, `upload`, `feedback`), `answered`, `refused`, `errors`, `refusals_by_reason[{reason,count}]`, `latency_ms` per kind `{count,p50,p95,max}`, `model_use{calls_today,daily_cap_per_user,model_enabled}`, `documents{total,flagged}`, `since`, `days`, `retention_days` (30) and `source` (`memory` resets on restart, `postgres` is kept) | 403 `forbidden`, 422 `validation_error` (days out of range) |

Notes:

- The role name for the admin is `admin` (the old value `hr_admin` is mapped to it).
- There is no approve, reject or change route in the AI service. The local end-to-end script checks that guesses such as `/v1/approve/1` answer 404 or 405.
- Events of `POST /v1/ask/stream`, in this order. Each is `event: <name>` and one `data: <JSON>` line, then a blank line.
  - `status`, data `{"phase":"searching"}` first. Then `{"phase":"writing"}` once passages were found and the answer is being written. A refusal found while searching (no evidence, unsafe passages, pick a document) has no `writing`.
  - `delta`, data `{"text":"..."}`: text to append. With a model that streams (Claude, Gemini) these are the model's words as they come; they are not yet checked. Without a model (extractive) the final answer is sent in groups of about 4 words, 15 ms apart. All deltas after the last `reset` joined together equal `done.answer` (for a model answer, up to white space at the ends).
  - `reset`, data `{}`: drop all text streamed so far. Sent when the model's text fails the check (every citation must name a passage, every number must be in a cited passage), when the model fails or runs out of time mid-answer, or before a refusal that follows streamed text. The fallback answer (extractive) then follows as new `delta` events.
  - `done`, data: the full answer body, the same fields and values as the `/v1/ask` response (`request_id`, `answer`, `refused`, `reason`, `cited`, `generator`, `fallback_reason`, `sources`, `timing_ms`). This is the answer to show. Exactly one per stream; nothing follows it.
  - `error`, data `{"status","code","message","request_id"}` (for example `500`, `internal_error`): the answer failed after the stream had started. Sent instead of `done`; no message text from the exception is included.
  - A refusal sends no `delta`: the model's reply is held back while it could still be the word `REFUSE`.
  - Model text is plain text, never HTML. The client shows it as text.
  - When the client disconnects, the service stops: the model stream is closed and no `done` is sent; the request log row has outcome `cancelled`.
- No real model call (Gemini or Claude) is part of any route in a recorded run. `create_app_from_env()` chooses the model from env (`ATLAS_LLM=claude|gemini|none`; unset means Claude when `ANTHROPIC_API_KEY` is set, else Gemini when `GEMINI_API_KEY` is set, else none). `ClaudeModel` (default `claude-haiku-5-5`) is tested with a mock HTTP transport and `GeminiModel` with a fake transport, never called for real; without a key `generator` is the extractive passage.
- The MCP server (`ai/atlas_ai/mcp_server.py`, stdio only, not HTTP) is described in `docs/mcp.md`: one tool, `search_documents`, read-only.

### Apps that use Atlas as their assistant (P5, additive)

Full description: `docs/ASSIST-PLATFORM.md`. The Core OpenAPI file (`contracts/atlas-api.openapi.json`) describes Core only and is drift-tested by the .NET tests, so these AI service routes are listed here, not there.

| Method | Path | Auth | What it does | Errors besides the common ones |
|---|---|---|---|---|
| GET | `/v1/admin/apps` | admin (Supabase) | `[{id, name, origins, daily_questions, max_documents, max_bytes, enabled, created_at, key_fingerprint, documents, questions_today}]` | 403 `forbidden`, 503 `assist_not_ready` (003 not run) |
| GET | `/v1/admin/apps/{id}` | admin | One app | 404 `not_found` |
| POST | `/v1/admin/apps` | admin | `{name, id?, origins[], daily_questions?, max_documents?, max_bytes?}`. 201 `{app, private_key_pem, snippet:{widget_html, env_names}}`; the private key is shown once and never stored | 409 `duplicate_app`, 400 `reserved_id`, 422 |
| POST | `/v1/admin/apps/{id}/rotate-key` | admin | `{private_key_pem, key_fingerprint}`; the old key stops at once | 404 |
| PATCH | `/v1/admin/apps/{id}` | admin | `{enabled?, origins?, daily_questions?, max_documents?, max_bytes?, name?}` | 404, 422 |
| DELETE | `/v1/admin/apps/{id}` | admin | 204; removes the app and its documents | 404 |
| GET | `/v1/assist/health` | none | `{ok: true}` | none |
| POST | `/v1/assist/ask` | app token, scope `ask` | `{question, document_id?}`; the same reply as `/v1/ask` | 401, 403 `forbidden` / `app_disabled` / `origin_not_allowed`, 404, 429 `rate_limited` / `quota_exceeded` |
| PUT | `/v1/assist/documents/{external_id}` | app token, scope `ingest` | `{title, text, visibility: "tenant"\|"label", label?}`; upsert; `{id, external_id, status, chunks}` | 413 `file_too_large` / `too_many_documents` / `too_many_chunks`, 422, 429 `busy` |
| DELETE | `/v1/assist/documents/{external_id}` | app token, scope `ingest` | 204, also when missing | 401, 403 |
| GET | `/widget/atlas-assist.js` | none | The `<atlas-assist>` widget (`text/javascript`, cached 5 minutes) | none |

### Team tasks, notices and Quality (Phase 17, additive, ADR-0081)

The shapes are in `web/src/api/teamTypes.ts`. Every route answers 503 `team_not_ready` until `sql/012` has run. What a person may not see is a 404.

| Method | Path | Who | What it does | Errors besides the common ones |
|---|---|---|---|---|
| GET | `/v1/people` | any | Active colleagues of the own company from Core: id, name, "reports to me". No e-mail | 503 `core_unavailable` |
| GET, POST | `/v1/team/tasks` | any | GET: tasks I gave or got, those of my direct reports, all for an admin; finished ones for 30 days. POST `{title, details, due, assignee}` -> 201 and a notice | 409 `tasks_full`, 422 `unknown_person` |
| GET, PATCH, DELETE | `/v1/team/tasks/{id}` | giver, admin; receiver: the status | GET has the `history`. PATCH needs `rev`, the version the person saw. The task of a defect ends, and changes its person, only with the defect | 403, 404, 409 `changed`, `on_defect` |
| POST | `/v1/team/tasks/{id}/comments` | who sees it | `{text}` -> 201 `{history}` | 404, 422 |
| GET | `/v1/notices` | any | Own notices, newest first, and how many are new | none |
| POST | `/v1/notices/seen` | any | Marks own notices as seen. 204 | none |
| GET | `/v1/quality` | any | `{computer, connected, projects, offers, refused}`. `computer`: `ready`, `busy`, `limit`, `claude` (it gives no answers now), `off`. For admins: `offers`, repositories that can be added, and `refused`, `{repo, why}` for those the computer cannot use. A project has `watched`: false when the computer is there but does not have it in its list | none |
| POST | `/v1/quality/projects` | admin | `{repo, name, qa_user, members}`. Only a repository that the computer offers | 409 `not_offered`, `exists`, `full` |
| GET, PATCH, DELETE | `/v1/quality/projects/{id}` | people of the project; change: admin | The project with its reviews and defects | 404 |
| POST | `/v1/quality/projects/{id}/read` | QA, admin | Reads the project again. 202 | 403 |
| GET, POST | `/v1/quality/projects/{id}/questions` | people of the project | Ask about the code; the answer comes later in GET. 20 an hour | 409 `offline`, `limit`, 429 |
| POST | `/v1/quality/projects/{id}/defects` | people of the project | A defect that a person saw. 201 | 422 |
| GET | `/v1/quality/reviews/{id}` | people of the project | One merged pull request: summary, things to try, defects | 404 |
| POST | `/v1/quality/reviews/{id}/again` | QA, admin | Only for a review that failed. 202 | 409 `wrong_state` |
| GET | `/v1/quality/defects/{id}` | people of the project | The defect, its `history`, `can`: the steps this person may do now, and `atlas_fix`: `yes`, `no` (the owner of the computer did not allow it), `off` | 404 |
| POST | `/v1/quality/defects/{id}/step` | by step, see `STEPS` in `quality.py` | `fix`, `assign`, `fixed`, `reject`, `close`, `reopen`, with the `rev` the person saw. `fix`: 10 an hour for everybody together | 403, 409 `changed`, `wrong_state`, `offline`, `fix_off`, 422 `note_needed`, `not_a_member`, 429 |
| POST | `/v1/quality/defects/{id}/comments` | people of the project | `{text}` -> 201 `{history}` | 404, 422 |
| POST | `/v1/fixer/quality/next`, `/looked`, `/jobs/{id}` | `X-Atlas-Fixer-Key` | The computer: which repositories to watch and the next job; merged pull requests it saw, with fixes that were `closed` or merged `elsewhere` (`more`: another part follows); the result of a job (`later`: `wait` or `retry` puts it back). Only when `ATLAS_FIXER_KEY` is set | 401, 404, 413, 422 |

App token: RS256 JWT, `iss` = app id, `aud` = `atlas-assist`, `sub`, `iat`, `exp` (at most 10 minutes ahead), `labels` (up to 50 of `[a-z0-9_-]{1,40}`), `scope`. CORS on `/v1/assist/*` is per app origin (never `*`).

## Open gaps

- The AI service has no OpenAPI file and no drift test of its own; this page is checked by reading the code.
- No route was run against a real Supabase token or from a real browser.

### Choosing the answer engine, token speed (additive)
- `POST /v1/ask` and `POST /v1/ask/stream` take an optional `provider`: `extractive`, `gemini`, `claude` or `ollama` (case-insensitive). Unknown value: `422 validation_error`. Known but not set up on this server: `409 provider_unavailable`. Omitted: the server default, as before. If Ollama is chosen but is down, the answer falls back to the quoted (extractive) answer with `fallback_reason: "model_error"`.
- The stream may send `event: stats` with `{"tokens":int,"tokens_per_s":number|null}` at most every 0.5 s while the model text is shown, and once at the end. Clients must ignore events they do not know.
- Answer bodies may include `generation`: `{"provider":str,"model":str|null,"tokens_out":int,"tokens_per_s":number|null,"seconds":number}`. For extractive answers `provider` is `extractive`, `model` is null and `tokens_per_s` is null. For providers other than Ollama the speed is tokens divided by call time, so it is approximate.
