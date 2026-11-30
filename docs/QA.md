Owner: shr1-live (repo owner)
Last updated: 2026-11-30
Update when: a test layer is added, a test count changes by more than 10%, or a QA method changes.

# QA

## Honest state today

No product code exists yet. No product test has run. There are no pass counts in this file because there is nothing to count.

One thing did run: `scripts/check-machine.ps1` (10 PASS, 6 WARN, 1 FAIL: C: has 0.14 GB free), per `TASKS.md` A-002a.

## Test plan (summary, from `plan/05-delivery-and-qa.md`)

| Layer | What it covers | State |
|---|---|---|
| API unit and integration (.NET) | Roles, departments, leave rules, audit log | Not written |
| AI service tests (Python) | Retrieval, department filter, refusals, injection | Not written. 81 tests exist in `vector-lab` in the training repo, not imported yet |
| Web unit and end-to-end | Ask, answer with source, leave flow | Not written |
| Evals | See `EVALS.md` | 5 sample cases only |
| Hook tests | Each guardrail blocks what it should | Hooks not built (A-101) |
| Docs check | `python scripts/docs_check.py` | Written in A-008 |

## AI-assisted QA

- The `qa-engineer` agent reads each diff, proposes tests and edge cases, and checks that claims in docs match command output.
- The AI writes test drafts. The owner reads them.
- Validation: a test counts only if it fails when the code is broken on purpose. The training repo used a mutation check on the access rules. Atlas will do the same for department access.
- Rule: a claim needs command output next to it. The 2026-11-30 QA review found unsupported claims in the Day 4 and Day 5 evidence (see `AI-DEVELOPMENT.md`).

## Known gaps

- Tests could not run properly when C: was full (21 passed, 60 errored in one Postgres run). Disk space is ticket A-002b.
- gitleaks is not installed, so the pre-commit hook has not run.
- CI does not exist yet (A-004). Nothing has run in CI.
- The real Gemini quota is not measured (A-007).
