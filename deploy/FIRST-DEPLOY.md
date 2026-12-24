# First deploy: steps for the owner

DRAFT, NOT DEPLOYED, NOT RUN ON A HOST. No step below was run against Supabase, Render or Vercel. Expect to fix details.

Owner: shr1-live. Update when: a step is run for real or a setting changes.

Rules: you type every secret yourself in the host or in your own shell. Never paste a secret in chat or in a file. Synthetic data only.

## 0. Before you start

- Merge the branch you want to deploy into `main` (ADR-0065: Render builds from `main`).
- Images are built by Render from the Dockerfiles (no Docker on the laptop, ADR-0052). The Dockerfiles have never been built yet, so the first Render build is the first test.
- Read `deploy/ENVIRONMENT.md` for every setting.

## 1. Create the Supabase project

1. Create a project named `atlas-prod` (free plan). Choose a strong database password. Keep it in your password manager only.
2. Database, Extensions: switch on `vector` (pgvector).
3. Note the project ref (the part before `.supabase.co`). Issuer is `https://YOUR-PROJECT-REF.supabase.co/auth/v1`.
4. Authentication: create the demo users (synthetic emails). Note their user ids for the seed step.

## 2. Run the migrations once, as the owner

From the repo root on your laptop, with the owner connection string (Supabase, Database, Connection string) in a shell variable you type yourself:

```
set ConnectionStrings__Core=<owner connection string>
dotnet run --project api/Atlas.Api -- migrate
```

Expected output: `migrations applied`. The migrations create the `core` schema, the roles `atlas_core` and `atlas_ai` (both NOLOGIN) and their grants. Migrations are additive, except `RemoveLeave` (20261218103748), which DROPS the old leave tables and their data: deploy the new API and web first, take a `pg_dump`, and run `migrate` last. Merging does not apply it (RUNBOOK, rollback section). Take a `pg_dump` first if the database has data.

Optional, synthetic data: `dotnet run --project api/Atlas.Api -- seed` (uses `ATLAS_SEED_AUTH_IDS` and `ATLAS_SEED_DIR`, see ENVIRONMENT.md).

## 3. Give the API role a login

In the Supabase SQL editor, as the owner, type a new password (do not paste it anywhere else):

```
alter role atlas_core login password 'TYPE-A-NEW-PASSWORD';
```

Build the connection string from the pooler host shown in Supabase (user name `atlas_core.YOUR-PROJECT-REF`) and put it in `ConnectionStrings__Core` in Render. Check that the role can reach the database: if the pooler refuses it, use the direct host.

`atlas_ai` stays a NOLOGIN group role: no service connects as it. The AI service connects as `atlas_ai_svc`, which you create in step 4, and it reads people and departments from the API over HTTP (`ATLAS_ACCESS_SOURCE=core`). Do not give `atlas_ai` a login.

## 4. Set up the ai schema and the limited service login, once, as the owner

The AI service runs no database set-up on start (since the review fixes, `ATLAS_APPLY_SCHEMA` is for local scratch databases only). You do it once in the Supabase SQL editor, as the owner. The same steps are in `ai/README.md`, section "Database set-up (once, by the owner)".

1. Run `ai/atlas_ai/service/sql/001_ai_schema.sql` (safe to run again). It needs `create extension vector`. It creates `ai.documents`, `ai.chunks`, `ai.daily_counters` and turns on row level security.
2. Run `ai/atlas_ai/service/sql/002_ai_service_role.sql`. It creates the LOGIN role `atlas_ai_svc` (member of `atlas_ai`, no superuser, no BYPASSRLS), gives it rights on schema `ai` only, takes every right on schema `core` away and adds the row level security policies for that role.
2b. Run `ai/atlas_ai/service/sql/003_assist_tenants.sql` (safe to run again): `ai.tenants` and `ai.documents.external_id`, for other apps that use Atlas as their assistant (`docs/ASSIST-PLATFORM.md`). Then `ai/atlas_ai/service/sql/004_tenant_ai_model.sql` (the per-app AI switch; until it is run every app counts as off). Then `ai/atlas_ai/service/sql/005_knowledge.sql` (owner and review day of a document, and the list of missing topics; until it is run everything else works and those two answer 503). Then `ai/atlas_ai/service/sql/006_security.sql` (security events and blocked addresses; until it is run they are kept in memory).
3. Set its password in the SQL editor, typed there and nowhere else: `alter role atlas_ai_svc password 'TYPE-A-NEW-PASSWORD';`
4. Build the connection string for `atlas_ai_svc` (user name `atlas_ai_svc.YOUR-PROJECT-REF` on the pooler host) and put it in `ATLAS_DB_URL` in Render. It must NOT be the owner login: the owner can read `core.invites` and the invite token hashes.

UNVERIFIED on Supabase: the pooler, the pgvector version (0.8 or newer uses `relaxed_order`, older versions fall back to an exact scan), and whether the extension can be created from the SQL editor. If a step fails, report the error to Claude. Do not give `atlas_ai_svc` any right on `core` to make it work.

Check after the first deploy: as `atlas_ai_svc`, `select * from core.invites` and `select * from core.chats` must say permission denied.

## 5. Create the Render services

1. Render dashboard, New, Blueprint, pick the repo and `deploy/render.yaml` (or copy it to the repo root first). Both services are on the free plan with auto deploy off.
2. Enter every `sync: false` value (see ENVIRONMENT.md): `ConnectionStrings__Core`, `Auth__Issuer`, `Cors__Origins__0`, and for the AI service `ATLAS_DB_URL`, `ATLAS_WEB_ORIGIN`, `ATLAS_CORE_URL`, `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`. The URLs of each service are known only after Render creates them: deploy once, then fill the URLs and redeploy.
3. Optional on the very first start of the AI service: set `ATLAS_SEED=1` to load the synthetic documents, then remove it.

## 6. Web

In Vercel, set the web environment as the web README says, the CSP in `web/vercel.json` already allows `*.supabase.co` and `*.onrender.com`, so nothing to replace.

## 7. Smoke checks

Free services sleep after 15 minutes: the first call can take 30 to 60 seconds. Run from the repo root:

```
python deploy/smoke.py --api https://YOUR-API.onrender.com --ai https://YOUR-AI.onrender.com
```

Without a token it checks both health routes and that protected routes answer 401. For the full check, sign in as a synthetic user in the web app, copy the access token, and put it in your own shell only:

```
set ATLAS_SMOKE_TOKEN=<access token>
python deploy/smoke.py --api ... --ai ...
```

The token expires in about an hour. The script never prints it. All lines must say PASS. Then do one real question in the web app and look for a cited answer or a clear refusal.

Also check by hand: the `atlas_ai` permission check from step 4, and that a user from another department cannot see a document (the department filter is in SQL).

## 8. Rollback

- Services: Render, the service, Events or Deploys, pick the previous good deploy, Rollback. Or redeploy the previous commit.
- Web: Vercel, Deployments, previous deployment, Promote (instant rollback).
- Database: no down migrations. Fix forward with a new additive migration. Restore from the `pg_dump` only if data is damaged.
- After a rollback, run the smoke script again.

## 9. After the first deploy

Record the real outcome (what worked, what failed, dates) in `docs/RUNBOOK.md` and `docs/AI-DEVELOPMENT.md`, and remove the DRAFT lines from the files in `deploy/` that you ran.
