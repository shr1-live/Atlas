Owner: shr1-live (repo owner)
Last updated: 2026-12-04
Update when: a test layer is added, a test count changes by more than 10%, or a QA method changes.

# QA

## Honest state today

All of this is local. Nothing is deployed, no CI run exists, and no real Gemini call was made: every model result below comes from a fake model. Counts are from commands run on the integration branch (`integration/week3-clean`); the evidence page that holds the output is named on each line. Counts marked "reported" were given to this page's author by the owner on 2026-12-04 and were not re-run while writing it (a re-run of the Python suite in this worktree hit the 5 minute limit before it finished, so it proves nothing either way).

## Test layers and the last known result

| Layer | Command (repo root) | Last known result | Proof |
|---|---|---|---|
| Python: AI service, agent, leave workflow, MCP, seed, scripts | `python -m pytest ai/tests scripts/tests -q` | 754 passed, 140 skipped (reported 2026-12-04). Earlier run 2026-12-03: 751 passed, 140 skipped. The skips are the Postgres variants (marker `pg`, off by default) | `evidence/w5d4.md` section 3 |
| Python with Postgres variants | `ATLAS_TEST_PG=1 python -m pytest ai/tests/test_store_pg.py -q` | 28 passed on a scratch Postgres with pgvector, 2026-12-03. The whole suite with Postgres variants (10+ minutes) was not repeated; an earlier worker reported 589 passed | `evidence/w5d4.md` |
| Python threat tests | `python -m pytest ai/tests -m threat -q` | 45 passed, 18 skipped (2026-12-03) | `evidence/threat-suite.md` |
| .NET Core API | `ATLAS_TEST_DB=<throwaway Postgres on loopback> dotnet test api/Atlas.sln` | 214 total, all passed on 2026-12-03 (2 min 44 s). Needs a Postgres; the variants that need it count in the 214 | `evidence/w5d4.md` |
| Web | `cd web && npx tsc --noEmit && npm test && npm run build` | 122 tests (reported 2026-12-04; 121 passed in 12 files on 2026-12-03), type check and build pass | `evidence/w5d4.md` |
| Local end to end | `ATLAS_TEST_DB=... python scripts/e2e_local.py` | 48 of 48 steps. Real .NET API and real Python service on one machine, test signing key, in-memory AI store, no model | `evidence/w5-wiring.md` |
| Evals | `python evals/run_evals.py` (fake model) | 40 of 40 cases, gate PASS, 0 injections obeyed, 0 unauthorized disclosures, 0 forbidden tool calls. It proves the runner and guard structure, not model quality. See `EVALS.md` | `evidence/w5d3.md` |
| Hook tests | `python -m pytest .claude/hooks/tests -q` | 100 passed (2026-12-03) | `evidence/guardrail-tests.md` |
| Docs check | `python scripts/docs_check.py` and `python scripts/check-context.py` | both PASS (see the run on the commit that last changed docs) | this commit |
| Browser pass | none in the repo | One manual pass in mock mode only (Playwright and axe installed in a temp folder, not in `web/package.json`): 5 pages, 2 widths, light and dark, 0 axe violations. The Documents, Users and Draft pages have no axe run | `evidence/w5-browser/README.md` |

## What is not covered

- No Playwright journeys in the repo (plan A-062 not done) and no axe in `web/package.json`.
- The web was never run against the real API and AI service in a browser.
- No real Gemini: no real-model correctness, citation validity, latency or quota figure. `run_evals.py --real-model` is built but needs a key: without one it exits 2 and writes nothing. `create_app_from_env()` builds a Gemini client only when `GEMINI_API_KEY` is set. Neither was run against the real model.
- No k6 load check, no p50 or p95.
- Dependency checks ran once by hand on 2026-12-03 (`pip-audit` 0 findings; `npm audit` found 4 advisories in react-router, fixed by the upgrade to 7.18.7; .NET vulnerable-package check 0): see `evidence/dependency-audit.md`. Not run: them in CI, gitleaks (not installed), CodeQL, and a mutation tool. Only hand-made mutations were done (for example the leave log tests in `evidence/w3d3.md`).
- No rollback or restore drill; nothing is deployed.
- Core API has no rate limit, no body cap and no HSTS or CSP of its own (W5-X4). `web/vercel.json` still has `YOUR-...` placeholders in the CSP (W5-X8).
- Real Supabase tokens (magic link, JWKS) were never used; tests use locally signed tokens.

## AI-assisted QA

- The `qa-engineer` agent reads each diff, proposes tests and edge cases, and checks that claims in docs match command output.
- The AI writes test drafts. The owner reads them.
- Validation: a test counts only if it fails when the code is broken on purpose. Hand-made mutations on the access rules and the leave rules are recorded in `evidence/w5d4.md` and `evidence/w3d3.md`. A mutation tool was not run.
- Rule: a claim needs command output next to it. The 2026-11-30 QA review found unsupported claims in the Day 4 and Day 5 evidence (see `AI-DEVELOPMENT.md`). The same review habit found stale counts again on 2026-12-03, which is why this page lists what was reported and what was run.

## Known gaps

- CI does not run: `.github/workflows/` has `ci.yml`, `security.yml` and `evals-real.yml`, but nothing was pushed to a host that ran them. `evals-real.yml` calls `run_evals.py --real-model`, which exits 2 until a real run is built, so it would fail (W5-X2). The owner has a reviewed replacement for `ci.yml` in `owner-install/github-workflows/` that is not installed.
- Tests can fail for lack of disk space or when two .NET runs share one Postgres; run them one after the other (`docs/RUNBOOK.md`).
- The real Gemini quota is not measured (A-007).
