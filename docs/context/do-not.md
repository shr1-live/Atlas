# Do not

Rules verified from `CLAUDE.md`, folder `CLAUDE.md` files, and task instructions.

- Do not push, and do not run `git config`, `git reset`, `git checkout`, `git switch`, or `git stash`. This does not conflict with "one branch per ticket": the branch is created once, together with the ticket's worktree (`git worktree add -b <branch> .worktrees/<name>`), and you stay on it. You never switch branches inside a worktree.
- Do not edit `.claude/`, `.githooks/`, `.github/`, `.gitattributes`, or the eval baseline file (not created yet; owner-locked).
- Do not write secrets, keys, passwords, or connection strings. Do not commit real data; synthetic data only.
- Do not add AI approve/create/reject/change capabilities in `ai/`. The AI never acts without a person. Core admin routes are for people. One exception: a person's own to-do list (ADR-0080).
- Do not read role/department from request body or token claims for authorization decisions; use database/Core access.
- Do not return 403 when object should be hidden; use 404 where required by access rules.
- Do not edit applied migrations; add a new migration.
- Do not point tests at real/shared databases.
- Do not lower eval thresholds or delete failing eval cases to get green.
- Do not claim checks passed without running them.
