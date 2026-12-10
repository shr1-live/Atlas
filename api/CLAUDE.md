# api/ (.NET Core API). Read the root `CLAUDE.md` first.

Stack: .NET 10 (`net10.0`), minimal APIs + EF Core, Postgres 16 in production, JWT check in `Auth/Auth.cs`. Projects: `Atlas.Api`, `Atlas.Tests`.
Layout: `Endpoints/` (routes), `Domain/` (leave rules, working days), `Data/` (DbContext, migrations, seeder), `Http/` (error body, OpenAPI), `Seed/` (synthetic JSON), `Email/` (invite e-mail sender, off by default).

## Run tests
- `dotnet test api` runs against SQLite; the Postgres tests are skipped unless `ATLAS_TEST_DB` points at a THROWAWAY Postgres (the test drops schema `core`). Report skipped counts.
- The OpenAPI file in `contracts/atlas-api.openapi.json` has a drift test. After changing a route or model, update it in the same commit and run the tests.

## Hard rules (ADR-0001, 0002, 0005, 0021, 0022, 0026; root rule 6)
- Role and departments come from the database (`core.v_user_access`), never from the request body or token body.
- 404 for an object the caller may not see (no existence leak). 403 for an action the role lacks. Use `ApiException.NotFound()` / `Forbidden()` in `Http/Errors.cs`; every error has the standard body.
- The requester cannot approve their own request (`self_approval`). Refused attempts are audited too.
- `POST` leave requests need an `Idempotency-Key` header (8 to 64 characters).
- Approval routes are for people, not the AI service. The AI service reaches Core only through three GET routes.
- Schema changes go through a new EF migration. Migrations must apply on plain Postgres (no `citext`, no contrib extensions).
- Seed data is synthetic, `example.com` emails only. No secrets or connection strings in files; they are in env vars and host settings.

## Do NOT
- Do not read `role` or `department` from a request DTO.
- Do not return 403 where the object should be hidden (404).
- Do not edit an applied migration; add a new one.
- Do not point tests at a real or shared database.
