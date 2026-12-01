# Atlas AI

Python part of Atlas. It uses synthetic data only. The local paths use fakes: no live Gemini call and no real Supabase project.

Run commands from the repository root unless a section says otherwise.

## Install

```bash
D:/Temp/atlas-venv/Scripts/python.exe -m pip install -r ai/requirements-service.txt -r ai/requirements.txt
```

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

Other variables used by the entry points, not by `config.py`: `ATLAS_DEV_USERS` is a path to a JSON file of synthetic dev users; `ATLAS_MCP_USER_ID` is a demo-only MCP identity; `ATLAS_MCP_USER_TOKEN` is a caller token and must stay in host settings; `VECTOR_LAB_DB_URL` is a local database connection string and must stay in host settings.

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
