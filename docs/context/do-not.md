# Do not

Rules verified from `CLAUDE.md`, folder `CLAUDE.md` files, and task instructions.

- Do not push, and do not run `git config`, `git reset`, `git checkout`, `git switch`, or `git stash`.
- Do not edit `.claude/`, `.githooks/`, `.github/`, `.gitattributes`, or `evals/baseline.json`.
- Do not write secrets, keys, passwords, or connection strings. Do not commit real data; synthetic data only.
- Do not add AI approve/create/reject leave capabilities in `ai/`; AI cannot approve leave. Core approval routes are for people.
- Do not read role/department from request body or token claims for authorization decisions; use database/Core access.
- Do not return 403 when object should be hidden; use 404 where required by access rules.
- Do not edit applied migrations; add a new migration.
- Do not point tests at real/shared databases.
- Do not lower eval thresholds or delete failing eval cases to get green.
- Do not claim checks passed without running them.
