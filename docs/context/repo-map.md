# Repo map

Short map of folders that exist in this repository.

- `api/` - .NET 10 API (`Atlas.Api`, `Atlas.Tests`). Endpoints, domain rules, EF Core data, auth, and OpenAPI wiring.
- `ai/` - Python AI service. `atlas_ai/` holds agent, leave workflow, LLM adapters, service routes, and MCP server. `ai/vector_lab/` holds imported lab code and tests.
- `web/` - React 18 + Vite + TypeScript frontend. `src/api/` has typed API clients; `src/auth/` has sign-in client.
- `contracts/` - Contract files. `contracts/atlas-api.openapi.json` is the Core API OpenAPI contract.
- `evals/` - Eval runner, cases, thresholds, and results for the Ask agent.
- `scripts/` - Utility scripts: `scripts/docs_check.py`, `scripts/seed.py`, `scripts/e2e_local.py`, `scripts/check-machine.ps1`, and `scripts/tests/`.
- `docs/` - Product, architecture, decisions, QA, evidence, plan, and policy docs.
- Synthetic seed output: written by `scripts/seed.py` into a git-ignored `data/` folder; it exists only after a seed run, so it is not in a fresh checkout.
- `notebooks/` - Notebooks, only when a task needs one.

Root files: `CLAUDE.md`, `AGENTS.md`, `TASKS.md`, `README.md`, `SECURITY.md`, `.env.example`.
