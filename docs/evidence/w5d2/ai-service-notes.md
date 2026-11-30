# AI service notes (A-050)

Code: `ai/atlas_ai/service/`. Tests: `ai/tests/test_service_*.py` (77 tests). Synthetic data only.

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
| `POST /v1/feedback` | any user | `{request_id, helpful}`. No text. Only for the caller's own ask requests. |

There is no route that creates, approves or rejects leave (a test checks the route list and the source).

Ask response: `request_id, answer, refused, reason, cited, generator ("llm" or "extractive" or null), fallback_reason, sources[{n, document_id, title, passage, similarity}], timing_ms`. Refusal reasons: `no_evidence` (best score under the gate, 0.60 by default) and `unsafe_content` (every passage looked like instructions). Note: the contract in doc 02 names the source text field `excerpt`; here it is `passage`, as the ticket asked. Change one side before the web uses it.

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
- Admin sees every document in list and open (to manage and clear flags). Ask applies the department filter to admins too.
- The in-memory rate limit resets on restart and is per process. The daily counter is in memory, not Postgres (D-037 wants Postgres).
- No `/v1/admin/stats`, no leave-draft route, no upload rate limit (planned elsewhere).
- Auto-flag is regex, best effort. It can miss paraphrases and can flag harmless text. The sanitiser at answer time is a second layer, also best effort.
- Subprocess extraction has a timeout but no memory or CPU limit (Windows dev machine); set those in the Render container.
