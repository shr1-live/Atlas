# History note: leave was removed

Atlas is a company assistant that answers only from documents a person may read, with a verified source on every answer (or an honest "the documents do not say"). Admin tools and developer tools (Atlas Code, Atlas Fixer, MCP server, browser extension) sit around it.

Earlier plans, ADRs, evidence pages and task history describe a leave workflow (leave requests, manager approval, balances, holidays, team calendar). That was only an example the owner gave once, and a whole system was built around it by mistake. It was removed on 2026-12-18.

- Files under `docs/evidence/`, `docs/decisions/ADR-*`, `docs/plan/` and the old `TASKS.md` entries are dated records. They are kept as written and are not current.
- The current documents are `README.md`, `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/API-CONTRACT.md` and `docs/mcp.md`.
- Core migration `RemoveLeave` drops the old leave tables. It is not applied to any database yet.
