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

Expected output: `migrations applied`. The migrations create the `core` schema, the roles `atlas_core` and `atlas_ai` (both NOLOGIN) and their grants. Migrations are additive (RUNBOOK, rollback section). Take a `pg_dump` first if the database has data.

Optional, synthetic data: `dotnet run --project api/Atlas.Api -- seed` (uses `ATLAS_SEED_AUTH_IDS` and `ATLAS_SEED_DIR`, see ENVIRONMENT.md).

## 3. Give the two roles a login

In the Supabase SQL editor, as the owner, type a new password for each (do not paste it anywhere else):

```
alter role atlas_core login password 'TYPE-A-NEW-PASSWORD';
alter role atlas_ai   login password 'TYPE-ANOTHER-NEW-PASSWORD';
```

Build the two connection strings from the pooler host shown in Supabase (user name `atlas_core.YOUR-PROJECT-REF`, `atlas_ai.YOUR-PROJECT-REF`). Check that the role can reach the database: if the pooler refuses it, use the direct host.

## 4. Apply the ai schema once, as the owner

Run the file `ai/atlas_ai/service/sql/001_ai_schema.sql` in the SQL editor (it is safe to run again). It creates `ai.documents`, `ai.chunks`, `ai.daily_counters` and turns on row level security with no policy.

Then let the limited login own that schema, so it can read and write the tables:

```
alter schema ai owner to atlas_ai;
alter table ai.documents owner to atlas_ai;
alter table ai.chunks owner to atlas_ai;
alter table ai.daily_counters owner to atlas_ai;
```

Why: the service runs the same schema file on every start (`apply_schema` in `store_pg.py`), and the tables have row level security with no policy. A login that is neither the table owner nor a bypass role would see no rows, and could not run `alter table`. Making `atlas_ai` the owner is the smallest fix. It is UNVERIFIED on Supabase (pooler, pgvector version, whether `create extension if not exists vector` is accepted for a non-superuser). If the first start fails here, do not give `atlas_ai` more rights on `core`. Report the error to Claude: the likely fix is a code change to skip the schema step when the tables exist.

The role `atlas_ai` must still have no rights on `core` tables (only SELECT on `core.v_user_access`). After the first deploy, check it: as `atlas_ai`, `select * from core.leave_requests` must say permission denied.

## 5. Create the Render services

1. Render dashboard, New, Blueprint, pick the repo and `deploy/render.yaml` (or copy it to the repo root first). Both services are on the free plan with auto deploy off.
2. Enter every `sync: false` value (see ENVIRONMENT.md): `ConnectionStrings__Core`, `Auth__Issuer`, `Cors__Origins__0`, and for the AI service `ATLAS_DB_URL`, `ATLAS_WEB_ORIGIN`, `ATLAS_CORE_URL`, `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`. The URLs of each service are known only after Render creates them: deploy once, then fill the URLs and redeploy.
3. Optional on the very first start of the AI service: set `ATLAS_SEED=1` to load the synthetic documents, then remove it.

## 6. Web

In Vercel, set the web environment as the web README says, and replace the three placeholder hosts in the CSP in `web/vercel.json` (`connect-src`) with the real Supabase and Render hosts. This is a change in `web/`, to be done in its own commit.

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
