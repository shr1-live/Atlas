# Conventions

Facts verified in repo files and config.

- **Languages/layout**: `api/` is .NET 10 (`net10.0`), `ai/` and `scripts/` are Python, `web/` is React 18 + Vite + TypeScript.
- **API paths**: Core routes are under `/api/v1/` and documented in `contracts/atlas-api.openapi.json`. Health routes are `/health/live` and `/health/ready`.
- **Auth/roles**: Core API expects Supabase JWT Bearer. Role and departments come from database/auth context, not request body (see `api/CLAUDE.md`, `CLAUDE.md`).
- **Errors**: Core API uses typed errors with standard envelope `{error:{code,message,request_id,details?}}` (`api/Atlas.Api/Http/Errors.cs`, OpenAPI description).
- **Tests/checks**: `python scripts/docs_check.py`; `python -m pytest scripts/tests -q`; `python -m pytest ai/tests -q`; `cd ai/vector_lab && python -m pytest -q` (needs local Postgres); `dotnet test api`; `web/`: `npm run typecheck`, `npm test`, `npm run build`.
- **Data**: Synthetic data only, `example.com` emails for seed users. No secrets in files; env vars/.env.local.
- **Line endings**: Keep existing line endings; LF for new files (`AGENTS.md`).
- **Git**: One ticket, one git worktree and branch (made once with `git worktree add`; never switch branches inside it); never push; never edit `.claude/`, `.githooks/`, `.github/`, `.gitattributes`, or the eval baseline file (not created yet; owner-locked).
