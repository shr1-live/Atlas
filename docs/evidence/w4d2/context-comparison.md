Owner: shr1-live (repo owner)
Last updated: 2026-11-30
Update when: a folder `CLAUDE.md` changes, or a real with and without run is done.

# Context comparison: folder-level CLAUDE.md files (W4 D2, A-038 to A-040)

## Status of this page (read first)

This page is REASONED, not measured. No agent was run twice (once with the folder files, once without) for this page. There are no counts of files touched, time or defects. The plan ticket A-039 asks for a real paired run; that run is NOT done and stays open (see the last section).

What is real: the commits cited below exist in this repo, and each mistake was found and fixed in them. What is reasoned: that a worker who had read the folder file would have avoided the mistake.

## What was added

Four short files, each under 30 lines: `ai/CLAUDE.md`, `api/CLAUDE.md`, `web/CLAUDE.md`, `evals/CLAUDE.md`. Each has: stack, how to run tests, hard rules taken from the ADRs, and a "do not" list. Every named path, command and value was checked against the code in this branch. They add to the root `CLAUDE.md`; they do not replace it.

Before: a worker read only the root `CLAUDE.md` (26 lines). It has the global rules (rule 6: the AI can never approve leave; the role comes from the database) but no per-folder facts: which tests run, the role name in the database, what the Core client may call.

## Task 1: Add a field to the balance answer (folder: `ai/`)

Small task: "Show the sick-leave carry-over in the answer."

Without the folder file, a worker may pass the whole balance dictionary from the tool to the model, because that is the shortest change. This is a real mistake: the first agent version (before commit `ee8c73a`, "A-016: review fixes (time limit, no raw exceptions, injection, PII, ...)") handed the tool result on without a field list. The review fix added `BALANCE_FIELDS` so only five named fields reach the model.

What the file prevents: `ai/CLAUDE.md` says only the listed balance fields reach the model and that tool results are data. The worker adds the field to the list on purpose, and adds a test, instead of widening the data.

Reasoned only. Not run.

## Task 2: Support the admin role in a new route (folder: `ai/`, also `api/`)

Small task: "Let admins see flagged documents."

Without the folder file, a worker would write `role == "hr_admin"` or read the role from the request. This is a real mistake: the older lookup used the value `hr_admin`, but the decision (D-001) names the role `admin`. Commit `6a53e86` ("A-050: review fixes (roles, ...)") added `LEGACY_ROLES = {"hr_admin": "admin"}` in `ai/atlas_ai/service/auth.py` so a record with the old value no longer got a wrong role. The same commit's review also hardened JWKS handling.

What the file prevents: both `ai/CLAUDE.md` and `api/CLAUDE.md` say the role and departments come from `core.v_user_access`, that the DB role name is `admin`, and that a hidden object is 404 while a missing role is 403. The worker uses the existing `Caller` and the right error type.

Reasoned only. Not run.

## Task 3: Write a test for a "show the right answer" claim (folder: `evals/`, and docs)

Small task: "Add an eval case and report the result."

Without the folder file, a worker may report "eval gate passes, the agent is safe". This is a real pattern in `docs/AI-DEVELOPMENT.md`: section 6 lists "claims made without running a check", and the 2026-11-30 QA row records evidence pages with unsupported counts. The same gap exists here: the eval gate uses a fake model (TASKS B-030: "proves the runner, not model quality"). A worker could also lower a threshold to turn a case green.

What the file prevents: `evals/CLAUDE.md` says a fake-model pass proves the runner only, that no real Gemini run exists (A-007), that thresholds are zero tolerance and are never lowered (ADR-0058), and the exact command to run.

Reasoned only. Not run.

## A fourth mistake the files do not fix

Commit `c000dea` ("Migrations apply on plain Postgres: no citext ...") fixed a database extension that the owner's plain Postgres did not have. `api/CLAUDE.md` now says "no `citext`, no contrib extensions", which would help the next migration. But a worker with no knowledge of this machine would still guess wrong on a different environment problem. A context file only helps with facts someone already wrote down.

## Honest limits

- A context file cannot enforce a rule. The hooks and CI do that (root `CLAUDE.md`, rule 10). These files only tell a worker what to do.
- Files go stale. Nothing yet checks that a path in a folder `CLAUDE.md` still exists (the plan's `scripts/check-context.py` is NOT built). Until then the files list only paths that exist today.
- The files cost tokens every time a worker reads that folder. Measured token count: NOT done (plan A-040 asks for one).
- The commits cited were mostly fixed by review after the fact. That shows the mistakes happened; it does not prove a folder file would have stopped the same worker.

## What is still open

1. A-039 real run: the same small task twice by a fresh session, once without the folder files (throwaway branch, never merged) and once with them. Compare files touched, rule breaks, tests, review defects, time. Replace the "reasoned" labels here only with that result.
2. `scripts/check-context.py` (fails when a path named in a context file is missing).
3. Token count of the context files.
4. The plan's `docs/context/*` files (repo map, api contract pointer, conventions, do-not) are not written; these four folder files cover only part of A-038.
