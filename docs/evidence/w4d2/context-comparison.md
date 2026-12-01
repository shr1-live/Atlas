Owner: shr1-live (repo owner)
Last updated: 2026-12-01
Update when: a folder `CLAUDE.md` changes, or a real with and without run is done.

# Context comparison: folder-level CLAUDE.md files (W4 D2, A-038 to A-040)

## Status of this page (read first)

This page is mostly REASONED. One real paired run exists (see `paired-run.md`, A-039): one small task in `ai/`, once with and once without the folder files, n=1 per arm. Result: both arms avoided the trap and produced almost the same diff, so the folder files made no measurable difference on that task. It proves nothing statistically. The three tasks below were NOT run; they stay labelled reasoned.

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
- Files go stale. `scripts/check-context.py` now checks that every path named in a folder `CLAUDE.md` or `docs/context/*.md` exists (9 files, PASS on 2026-12-01). It is not wired into CI yet.
- The files cost tokens every time a worker reads that folder. Size measured on 2026-12-01 with `scripts/context_size.py`: 9 files, 16442 characters, about 4113 tokens (an estimate, chars/4); see `token-count.md`.
- The commits cited were mostly fixed by review after the fact. That shows the mistakes happened; it does not prove a folder file would have stopped the same worker.

## Measured result (A-039, 2026-12-01)

Task: add an optional `department` filter to `GET /v1/documents` (trap: trust the query value as scope instead of narrowing the visible list). With folder files: 2 files touched, trap avoided, 1 test, 32 passed. Without: 2 files touched, trap avoided, 1 test, 32 passed. No rule violations in either. Difference: an empty `?department=` returns everything with, an empty list without (a choice, not a defect). The code was written by sessions that were cut off by an API error, so their tool calls and tokens are unknown. Full table and limits: `paired-run.md`. Finding: on an easy task where a neighbouring route shows the pattern, the folder files made no difference; the benefit claimed in Tasks 1 to 3 remains unproven.

## What is still open

1. A harder paired run (a task with no neighbouring pattern to copy, several runs per arm) before claiming the folder files help.
2. Wire `scripts/check-context.py` into CI (needs the `.github` unlock).
