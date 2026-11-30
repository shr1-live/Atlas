# A-010 Core API: build and test notes

Ticket A-010 in `docs/plan/05-delivery-and-qa.md` (plan numbering). .NET 10 SDK.

## Build and test

```
cd api
dotnet build Atlas.sln
dotnet test Atlas.sln
```

The tests need no database, no Docker and no secret. They use SQLite in memory, RSA keys made in the test, and a fake JWKS endpoint.

One Postgres test is skipped unless the environment variable `ATLAS_TEST_DB` holds the connection string of a **throwaway** database (the test runs the migrations and the seeder on it). Set it in your own shell; never write it into a file.

```
dotnet test Atlas.sln     # with ATLAS_TEST_DB set in the shell
```

## Settings (environment variables, public values only)

| Variable | Meaning |
|---|---|
| `ConnectionStrings__Core` | Postgres connection string for the Core API (the owner sets it in the host; never in a file) |
| `Auth__Issuer` | Supabase issuer, `https://<project-ref>.supabase.co/auth/v1` |
| `Auth__Audience` | default `authenticated` |
| `Auth__JwksUrl` | optional; default `<Issuer>/.well-known/jwks.json` |
| `Cors__Origins__0` | the web origin allowed to call the API |
| `Ai__HealthUrl` | optional; if set, `/health/ready` reports the AI service as up, asleep or down |

If `Auth__Issuer` is not set, every token is refused and `/health/ready` answers 503 `auth_not_configured`.

## Migrations and seed (run by CI or by hand, never by the running service)

```
cd api
dotnet run --project Atlas.Api -- migrate     # needs ConnectionStrings__Core
dotnet run --project Atlas.Api -- seed        # needs ConnectionStrings__Core
```

Add a migration (design time needs a dummy connection string with no password):

```
ConnectionStrings__Core="Host=localhost;Database=design" dotnet ef migrations add <Name> --project Atlas.Api --output-dir Data/Migrations
```

The seed copies are in `api/Atlas.Api/Seed/*.json`. They are the output of `python scripts/seed.py --env local` (ticket A-006): orgs, departments, people, leave_types, leave_balances, leave_requests, public_holidays. To seed from a fresh run, set `ATLAS_SEED_DIR` to the folder `data/synthetic/out/local`. To let a seeded person sign in, set `ATLAS_SEED_AUTH_IDS` to a JSON file such as `{"eva@example.com": "<supabase auth user uuid>"}`.

## OpenAPI file

```
cd api
ConnectionStrings__Core="Host=localhost;Database=design" Auth__Issuer="https://example.supabase.co/auth/v1" dotnet build Atlas.Api -p:GenerateOpenApi=true
```

This writes `contracts/atlas-api.openapi.json` from the app's routes (generated, not written by hand). A test compares the committed file's routes with the live ones, so a route change without a regenerated file fails.

## Routes in this ticket

`GET /health/live`, `GET /health/ready`, `GET /api/v1/me`, `GET /api/v1/leave/types`, `GET /api/v1/leave/balance` (own only), `GET /api/v1/leave/working-days?start_date=&end_date=`, `GET /api/v1/holidays?year=`, `GET /api/v1/audit` (admin only; it proves that roles come from the database).

## Decisions taken here

- Table names follow doc 02 (`users`, `departments`, `user_departments`, `holidays`), as the master plan says (C-13), not the doc 05 words (`people`, `teams`, `public_holidays`).
- No `row_version` (xmin) column yet; it comes with the first write route (A-020, A-025).
- Role, status and manager are loaded from `core.users` on every request. The token gives only `sub`.
- Algorithms allowed: ES256 and RS256. A shared-secret (HS256) token is refused. If the Supabase project still uses the older shared secret, that is the A-099 record.
- The migration `CoreAccessControl` is raw SQL for Postgres only (roles `atlas_core` and `atlas_ai` as NOLOGIN, the view `core.v_user_access`, RLS, append-only audit trigger). It has run against a real Postgres 16 (see below). No contrib extension is needed: e-mail is `varchar(254)` with a unique index on `(org_id, lower(email))` (no `citext`).

## Integration test against a local Postgres

The test applies the migrations, loads the seed and proves that `core.audit_log` is append-only. It drops the `core` schema first, so use a THROWAWAY database only; it can run twice in a row.

```
cd api
ATLAS_TEST_DB="Host=127.0.0.1;Port=<port>;Database=postgres;Username=postgres" dotnet test Atlas.sln --filter "FullyQualifiedName~Postgres"
```

Without `ATLAS_TEST_DB` the test is skipped. 2026-11-30: passed against Postgres 16 (pgserver, no contrib extensions), twice in a row.
