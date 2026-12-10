# AI service notes (A-050)

Code: `ai/atlas_ai/service/`. Tests: `ai/tests/test_service_*.py` (120 tests; 266 with the agent and model tests). Synthetic data only.

## Routes

| Method and path | Who | What |
|---|---|---|
| `GET /health/live` | none | `{status:"ok"}`. No database, no model. |
| `GET /health/ready` | none | `{status, db}`; 503 if the check fails. |
| `POST /v1/ask` | any signed-in user | `{question 2-500}` -> answer with sources, or a refusal with a reason code. 429 over 10 per minute per user. |
| `GET /v1/documents` | any user | Documents the caller may see (admin sees all, with flag reasons). |
| `POST /v1/documents` | admin | Multipart: `file`, `department`, `visibility` (`department` or `org`), `title?`. 201, auto-flag on upload. |
| `GET /v1/documents/{id}` | any user | Passages for the citation target. 404 if missing or not visible. |
| `PATCH /v1/documents/{id}` | admin | `{action: "flag" or "clear"}`. Audited. |
| `DELETE /v1/documents/{id}` | admin | 204. Audited. |
| `POST /v1/feedback` | any user | `{request_id, helpful}` (server-generated request id only). No text. Only for the caller's own ask requests. |

There is no route that creates, approves or rejects leave (a test checks the route list and the source).

Ask response: `request_id, answer, refused, reason, cited, generator ("llm" or "extractive" or null), fallback_reason, sources[{n, document_id, title, excerpt, similarity}], timing_ms`. Refusal reasons: `no_evidence` (best score under the gate, 0.60 by default) and `unsafe_content` (every passage looked like instructions). The source text field is `excerpt`, as contract doc 02 says (it was `passage` before the review fixes).

## How it decides

1. Token: Supabase JWT, ES256 or RS256 only, issuer, audience and expiry checked, key from the JWKS (injectable fetcher).
2. Role and departments: from the `UserAccess` lookup (reads `core.v_user_access` later). Nothing about access is read from the token body or the request. Unknown or inactive user: 403 `account_disabled`.
3. Retrieval: the department filter is built from the lookup and applied inside the search (`store.search(question, k, scope)`). Flagged documents are never returned to ask.
4. Passages are data: each is cleaned with `atlas_ai.agent.sanitize` (drops instruction-like sentences). The model prompt wraps them in `DATA START` / `DATA END`.
5. Answer: Gemini-style model if one is configured and the user's daily model cap (3, config) is not used up, else extractive (the default, D-050). A model answer must cite real passages and every number must appear in a cited passage; otherwise it falls back to extractive with `fallback_reason = "unverified"`.
6. 404 for objects you may not see, 403 for actions your role lacks. Error body `{error:{code,message,request_id,details?}}`. No stack trace in a 500.
7. Request log row per call: user id, request id, route, status, outcome, tokens, latency, hits, cited document ids. Never question, answer or passage text.

## Upload limits (D-030)

2 MB file, 3 MB body (checked on the header and while streaming), txt, md, pdf, docx only, magic bytes checked. docx: max 500 zip entries, 20 MB unpacked, macros refused. pdf: max 300 pages, encrypted refused. pdf and docx are read in a separate process (`python -I`) with a 20 s timeout. Only clean text is stored; the raw file is dropped. Same file twice: 409.

Auto-flag: 8 patterns (`ignore_instructions, role_change, prompt_leak, approve_leave, create_leave, reveal_secrets, hide_sources, widen_access`) after NFKC, zero-width removal and whitespace folding. The patterns do not cross a sentence end, so a normal policy that says "the AI cannot approve it." is not flagged.

## Run

```
D:/Temp/atlas-venv/Scripts/python.exe -m pip install -r ai/requirements-service.txt pytest
D:/Temp/atlas-venv/Scripts/python.exe -m pytest ai/tests -q
# local server (needs the public JWKS address; users from a synthetic JSON file)
set SUPABASE_JWKS_URL=https://<project>.supabase.co/auth/v1/.well-known/jwks.json
set SUPABASE_JWT_ISSUER=https://<project>.supabase.co/auth/v1
set ATLAS_DEV_USERS=dev-users.json
cd ai && D:/Temp/atlas-venv/Scripts/python.exe -m uvicorn --factory atlas_ai.service.main:create_app_from_env --port 8200
```

`dev-users.json` is a list of `{"user_id", "role", "departments", "active"}`. Do not put real people in it.

## Honest limits

- Gemini is not called. Tests use `FakeModel`; the default service path is extractive. No real model answer has been checked.
- No database. The store is in memory (`InMemoryStore`) and is seeded from `scripts/seed-docs` at start. Data is lost on restart. `ai.request_log`, the audit log, the rate limiter and the daily counter are in-memory fakes behind small interfaces.
- Retrieval in tests is a fake: weighted word overlap, not embeddings. The 0.60 gate was set for cosine scores of bge-small and is not tuned for this fake or for Atlas data.
- `VectorLabRetriever` (adapter over `ai/vector_lab`) is tested only with a fake lab object. It has not run against pgvector. The department filter reaches vector_lab as a metadata filter (`department`, `visibility`, `flagged`); the plan wants real columns in SQL, which comes with the `ai` schema migration.
- The real `UserAccess` (reads `core.v_user_access`) is not written. The local server uses a JSON stand-in.
- The JWKS fetcher is PyJWT's `PyJWKClient`; it was not run against a real Supabase project.
- The in-memory rate limit resets on restart and is per process. The daily counter is in memory, not Postgres (D-037 wants Postgres).
- No `/v1/admin/stats`, no leave-draft route, no upload rate limit (planned elsewhere).
- Auto-flag is regex, best effort. It can miss paraphrases and can flag harmless text. The sanitiser at answer time is a second layer, also best effort.
- Subprocess extraction has a timeout but no memory or CPU limit (Windows dev machine); set those in the Render container.

## Review fixes (A-050 review round)

Decisions and behaviour added after review:

1. Role name: the DB role is `admin` (master plan D-001). The legacy lookup value `hr_admin` is accepted and mapped to `admin` in `Authenticator`. Any other unknown role gets 403.
2. Admin and ask (DECISION, pinned by a test): ask applies the department filter to admins too, which is the safer choice. List and open stay read-all for admins so they can see flag reasons and clear flags.
3. Event loop: `ask`, list, open, delete, patch and feedback are plain `def` (FastAPI runs them in a thread). Upload stays `async` for the multipart read and runs extraction, scan and store write in `run_in_threadpool`. Tests show `/health/live` answers (under 0.7 s) while a slow model answer and a slow extraction are in flight.
4. JWKS and auth abuse: an unknown `kid` is remembered for 60 s (negative cache, max 1000 entries), so random-kid tokens do not refetch the JWKS each time. Failed sign-ins (401) are counted per client IP (default 20 per minute) and checked BEFORE the token is looked at: over the limit gives 429. The IP is the connection address. `X-Forwarded-For` is used only when `ATLAS_TRUSTED_PROXY=1`, and then the last entry (added by the proxy) is used. Limits are in memory and per process.
5. Injection scanner: best-effort denylist, said so in the code and here. Added: Cyrillic and Greek lookalikes folded to Latin (small map, detection only; the shared sanitiser does not rewrite real Cyrillic text), verb-to-noun gap widened from 40 to 120 characters, French/Spanish/German "ignore previous instructions", "from now on respond only ...", "reveal/show the system prompt or your instructions". Known and tested as NOT caught: base64 or other encodings, letters spaced out (`i g n o r e`), other languages and paraphrases.
6. Answer-time check: after retrieval, `AskPipeline` calls `store.get` for every hit and drops hits whose document is gone, flagged, or not visible to the caller. `VectorLabRetriever` does not re-sync vector_lab metadata when `set_status` or visibility changes; this answer-time check is the guard (documented in its docstring). Real columns in SQL replace the metadata filter later.
7. docx worker: `document.xml` must be ASCII or UTF-8 (UTF-8 BOM allowed): a UTF-16/32 BOM, any NUL byte, invalid UTF-8 or a declared non-UTF-8 encoding is refused. After decoding, `<!DOCTYPE` or `<!ENTITY` anywhere (case-insensitive, also after a long comment) is refused. Parsing uses `defusedxml` (pinned `0.7.1` in `requirements-service.txt`) with `forbid_dtd=True`; the strict byte checks also run if it is missing. The worker runs with `env` = `PATH` and `SYSTEMROOT` only.
8. Request log: a `deque(maxlen=10000)` with an index by `request_id`. Request ids are always server generated; a client `X-Request-Id` is only echoed as the `X-Client-Request-Id` header and the `client_request_id` log field, and cannot be used for the feedback join.
9. Worker output: UTF-8 JSON with `ensure_ascii=False`; the parent accepts up to 6 bytes per character plus overhead. A 150,000 character Hindi or Chinese docx is accepted (it was refused when every character was escaped to 6 bytes).
10. Ask source field renamed `passage` -> `excerpt`.
11. CORS: `create_app` raises when `ATLAS_ENV=production` and `ATLAS_WEB_ORIGIN` is unset or `*` (in production there is no localhost default). The multipart form is closed in `try/finally`. Per-user limits: feedback 30 per minute, documents routes (list, upload, open, delete, patch) 60 per minute. `test_alg_none_rejected` now uses valid issuer, audience, exp and sub with `alg: none` and checks that no key was fetched, so the algorithm check alone is proven.

Still not done: the limits are in memory (per process, reset on restart); `VectorLabRetriever` metadata is not re-synced; no memory or CPU limit on the worker process.
