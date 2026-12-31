# Atlas AI

Python part of Atlas. It uses synthetic data only. The local paths use fakes: no live Gemini call and no real Supabase project.

Run commands from the repository root unless a section says otherwise.

## Install

```bash
D:/Temp/atlas-venv/Scripts/python.exe -m pip install -r ai/requirements-service.txt -r ai/requirements.txt
```

To run the tests also install `ai/requirements-test.txt` (pytest and `pgserver`, a scratch Postgres). It is never installed on a server.

## Environment variables

`ai/atlas_ai/service/config.py` reads these variables. The examples are safe local values. Keep real tokens, real JWKS addresses and database connection strings outside this repository.

| Variable | Safe example | Meaning |
|---|---|---|
| `ATLAS_ENV` | `development` | Environment name. `production` makes CORS fail unless the web origin is set. |
| `ATLAS_WEB_ORIGIN` | `http://localhost:5173` | Allowed browser origin. Production must set it. |
| `ATLAS_CORE_URL` | `http://localhost:5199/api/v1` | Core API root. Also used by the MCP Core client. |
| `ATLAS_ACCESS_SOURCE` | `dev` | `dev` uses a synthetic JSON user file. `core` asks Core `GET /me`. Default is `core` when `ATLAS_CORE_URL` is set. |
| `SUPABASE_JWT_ISSUER` | `https://example.supabase.co/auth/v1` | Expected JWT issuer. |
| `SUPABASE_JWT_AUDIENCE` | `authenticated` | Expected JWT audience. |
| `SUPABASE_JWKS_URL` | `https://example.supabase.co/auth/v1/.well-known/jwks.json` | Public JWKS address. The service requires this to start. |
| `ATLAS_TRUSTED_PROXY` | `0` | `1` trusts `X-Forwarded-For`; `0` does not. |
| `ATLAS_MIN_SCORE` | `0.60` | Retrieval score gate for an answer. |
| `ATLAS_DAILY_MODEL_ANSWERS` | `3` | Daily cap for model answers. |
| `ATLAS_DEEPER_SEARCH`, `ATLAS_SOFT_MIN_SCORE`, `ATLAS_RERANK`, `ATLAS_OCR`, `ATLAS_MCP`, `ATLAS_SLACK_SIGNING_SECRET`, `ATLAS_TEAMS_TOKEN`, `LLAMACPP_MODEL` | see `deploy/ENVIRONMENT.md` | The optional parts. Each is off unless set, except the deeper search (on when a model is set). |
| `ATLAS_MAX_PDF_BYTES` | `10000000` | Largest PDF upload (other files stay at 2 MB). The body cap follows it. |
| `ATLAS_MAX_CHARS` | `2000000` | Most clean text per document. |
| `ATLAS_MAX_CHUNKS` | `600` | Most passages per document; more is a 413 `too_many_chunks`. |
| `ATLAS_CHUNK_OVERLAP` | `60` | Characters repeated at the start of the next passage. |
| `ATLAS_EMBED_BATCH` | `32` | Passages embedded and inserted per batch (Postgres store). |
| `ATLAS_AGENT_MAX_STEPS` | `6` | Agent step limit. Whole number from 1 to 20. Read by `agent_config_from_env()` in `ai/atlas_ai/agent/agent.py` (not by `config.py`). A bad value uses 6 and logs one warning. |
| `ATLAS_AGENT_TIME_LIMIT_S` | `30` | Agent wall-clock limit in seconds. Whole number from 1 to 300. Same function. A bad value uses 30 and logs one warning. |
| `ATLAS_STORE` | `memory` | `memory` (fake, default) or `pg` (Postgres and pgvector). |
| `ATLAS_DB_URL` | (host settings only) | Connection string of the LIMITED login role `atlas_ai_svc`, never the owner. Only with `ATLAS_STORE=pg`. |
| `ATLAS_PUBLIC_URL` | empty | This service's public https address (http only on localhost), put into the `<atlas-assist>` snippet that the admin gets when an app is registered. Empty: the address of the request is used. |
| `ATLAS_ORG_ID` | `single-org` | The one organisation this service serves. Core's `GET /me` has no organisation id yet, so the service is single-organisation: every caller and document gets this value, and the store checks it in the access clause (a second organisation needs the scope to carry its own id). |
| `ATLAS_APPLY_SCHEMA` | unset | `1` runs `001_ai_schema.sql` at start. Local scratch databases only; it needs the owner role. |
| `ATLAS_SEED` | unset | `1` seeds an empty real database once. |

Other variables used by the entry points, not by `config.py`: `ATLAS_DEV_USERS` is a path to a JSON file of synthetic dev users; `ATLAS_MCP_USER_ID` is a demo-only MCP identity; `ATLAS_MCP_USER_TOKEN` is a caller token and must stay in host settings; `VECTOR_LAB_DB_URL` is a local database connection string and must stay in host settings.

## Database set-up (once, by the owner)

The service runs no DDL. Before the first start with `ATLAS_STORE=pg`, the database owner does this once in a SQL console (the owner URL is never put into the service settings):

1. Run `ai/atlas_ai/service/sql/001_ai_schema.sql` (needs `create extension vector`; idempotent). An existing database needs this run once more for the new nullable `ai.chunks.page` column (W5C-2); old chunks keep page null.
2. Run `ai/atlas_ai/service/sql/002_ai_service_role.sql`. It creates the LOGIN role `atlas_ai_svc` (member of `atlas_ai`, no superuser, no BYPASSRLS), gives it rights on schema `ai` only, takes every right on schema `core` away, and adds the row level security policies.
3. Type the password outside the repository: `alter role atlas_ai_svc password '...';`.
4. Put the connection string of `atlas_ai_svc` into `ATLAS_DB_URL` in the host settings. It must NOT be the owner role: the owner can read `core.invites` and the token hashes.
5. Run `ai/atlas_ai/service/sql/003_assist_tenants.sql` once more (idempotent) to let other apps use Atlas as their assistant: it creates `ai.tenants` and the column `ai.documents.external_id` (see `docs/ASSIST-PLATFORM.md`). Until it is run, uploads work as before and the app routes answer 503 `assist_not_ready`. Then `ai/atlas_ai/service/sql/004_tenant_ai_model.sql` (the per-app AI switch; until it is run every app counts as off).
6. Run `ai/atlas_ai/service/sql/005_knowledge.sql` (idempotent): owner and review day of a document, and `ai.knowledge_gaps`. Until it is run the review route and the list of missing topics answer 503; everything else works.
   Then `010_workflow_runs.sql` (safe to run again): the steps of "Check now" on the Missing topics page. Until then that button answers 503.

If the schema is missing the service stops with a message that names step 1. Test: `test_the_limited_service_role_has_no_right_on_core_tables`.

Retrieval notes: pgvector 0.8 or newer uses `hnsw.iterative_scan = relaxed_order` so a filter that matches few rows (a small department) is still found; older pgvector falls back to an exact scan when the index returns too few rows. The active mode is logged at start. The daily counter day is the UTC date; old rows stay until `PgDailyCounter.prune()` is called by a scheduled job. If the embedding model is changed and documents are not re-added, searches find nothing and the store logs a warning.

## Run the service

Start it from `ai/`. The store is in memory and is seeded with synthetic documents at startup.

```bash
SUPABASE_JWKS_URL=https://example.supabase.co/auth/v1/.well-known/jwks.json D:/Temp/atlas-venv/Scripts/python.exe -m uvicorn --factory atlas_ai.service.main:create_app_from_env --port 8200
```

The service listens on `http://127.0.0.1:8200`. Stop it with Ctrl+C.

## Run the MCP server

Set `VECTOR_LAB_DB_URL`, `ATLAS_CORE_URL` and one caller identity in your shell first. A local demo identity uses `ATLAS_ENV=local` and `ATLAS_MCP_USER_ID=demo-user`. The server is stdio only, takes no arguments and exposes three read-only tools. Start it from `ai/`:

```bash
D:/Temp/atlas-venv/Scripts/python.exe -m atlas_ai.mcp_server
```

The server refuses to start with `ATLAS_ENV=production` or `prod`. Tool calls need the real local backends; startup alone does not contact them.

## Run the agent demo

Run from the repository root. This uses a fake model and fake tools. It prints a JSON trace and writes `docs/evidence/w3d2/trace.fake.json`.

```bash
D:/Temp/atlas-venv/Scripts/python.exe ai/atlas_ai/agent/demo.py
```

## Run the tests

Run from the repository root. Tests use fakes, so a pass proves code behaviour, not model quality.

```bash
D:/Temp/atlas-venv/Scripts/python.exe -m pytest ai/tests -q
```

Verification on 2026-12-01: `420 passed in 155.14s (0:02:35)`.

## Check the docs

Run from the repository root.

```bash
D:/Temp/atlas-venv/Scripts/python.exe scripts/docs_check.py
```

Verification on 2026-12-01: `PASS docs-exist`, `PASS links`, `PASS failure-log-fresh`.
