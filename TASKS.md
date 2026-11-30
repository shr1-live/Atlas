# Atlas tasks

Last updated: 2026-11-30 (Week 4 and 5 integration: browser pass, review fixes, local wiring)
Task count: see `python scripts/pipeline/queue.py status` (counted from the checkboxes; recount after every change)

Format: `- [ ] ID [worker] title | needs: IDs | check: command`. Workers: `claude`, `opencode`, `owner`, `any`. Detail for every ticket: `docs/plan/05-delivery-and-qa.md` and `docs/plan/00-master-plan.md` section 6. Tick a ticket only with proof written below it.
Owner gates (a worker stops here): `[owner]` tickets, merges, secrets, GitHub and host settings.
Assumed defaults until the owner says otherwise (A-001): name Atlas, folder `D:\Downloads\atlas`, repo `shr1-live/atlas` (default branch `develop`), MIT licence (not yet added), 5 to 6 Claude hours per day.

## Sprint 0 (setup)
- [ ] A-001 [owner] Confirm decisions: deadline and evaluator, public or private repo, licence, hours per day (plan section 7) | check: owner replies in chat; Claude writes the answers here
- [x] A-002a [claude] Write `scripts/check-machine.ps1` (disk, memory, tools, cache moves to D:) | needs: none | check: file exists and runs read-only
  - Proof: `powershell -File scripts/check-machine.ps1` ran 2026-11-30: 10 PASS, 6 WARN, 1 FAIL (C: 0.14 GB free). Prints setx lines only for variables not on D:.
- [ ] A-002b [owner] Free 10 GB on C: and run the machine check once | needs: A-002a | check: `df -h /c` shows free space
- [x] A-003a [claude] Repository skeleton, CLAUDE.md, AGENTS.md, opencode.json, settings.json, queue and worker scripts, plan copied to docs/plan | check: `git log --oneline` shows the first commit
- [x] A-003b [claude] 5 agents, 4 commands, `.githooks/pre-commit`, `.mcp.json` stub, AI usage policy | needs: A-003a | check: files exist; `bash -n .githooks/pre-commit`
  - Proof: 13 files created 2026-11-30; `bash -n .githooks/pre-commit` printed SYNTAX_OK. NOT run: the hook itself (gitleaks is not installed on this machine), `/review-all`.
- [ ] A-003c [claude] Vendor 3 to 5 superpowers skills (MIT) with `SOURCE.md` and `THIRD-PARTY-NOTICES.md`, plus the 2 own skills (`add-safe-tool`, `log-ai-failure`) | needs: A-003b | check: licence text present; each skill folder has SOURCE.md
- [ ] A-009 [owner] Install gitleaks (user-level install is enough) and run `git config core.hooksPath .githooks` in the repo | needs: A-003b | check: `gitleaks version`; a staged fake key is blocked on purpose
- [ ] A-010 [owner] Install native Postgres 16 with pgvector on D: (not on C:) | needs: A-002b | check: `psql --version`; `scripts/check-machine.ps1` shows PASS
- [x] A-101 [claude] The 3 hooks (`block-secrets`, `guard-bash`, `protect-files`) with tests and the owner-unlock rule (D-098) | needs: A-003b | check: `python -m pytest .claude/hooks/tests`
  - Proof: `python -m pytest .claude/hooks/tests -q` = 100 passed (run twice by the worker, once by the main session, 2026-11-30); a hand-fired force push exits 2, `git status` exits 0. NOT proven: the hooks firing inside a live Claude Code session (owner 5-step check in docs/evidence/guardrail-tests.md); MultiEdit/NotebookEdit/PowerShell input fields UNVERIFIED; known bypasses are listed in the evidence file.
- [ ] A-102 [owner] Run the 5-step live hook check in `docs/evidence/guardrail-tests.md` (start Claude inside the Atlas folder), tell Claude the result | needs: A-101 | check: each step is blocked as written
- [x] A-004 [claude] CI: `ci.yml`, `security.yml`, `evals-real.yml` | needs: A-003b | check: `actionlint` or a green run after the repo is on GitHub
  - Proof: 4 workflow/config files parse with PyYAML 2026-11-30; action tags checked with `git ls-remote`. NOT run: actionlint (not installed), any workflow on GitHub. Missing jobs (migration, keep-warm, commit-lint, license-check, e2e) are later tickets.
- [x] A-005 [opencode] Import `vector-lab` into `ai/` as one disclosed commit, pin requirements, drop langchain | needs: A-003b | check: `cd ai/vector_lab && python -m pytest -q` (exact count)
  - Proof (2026-11-30): `ai/vector_lab/` imported from FDE-Learning-Tracker-api/vector-lab as one disclosed commit; langchain and langgraph removed (local splitter identical to the original on 1,205 generated texts); `cd ai/vector_lab && python -m pytest -q` = 94 passed (81 original + 13 added for the splitter and pipeline; 59 s, local pgserver Postgres); requirements pinned; DISCLOSURE.md and ai/HISTORY-vector-lab.md updated. CI run of the 81 tests waits for the repo (A-100).
- [x] A-006 [opencode] Synthetic seed script, run twice, counts equal | needs: A-005 | check: `python scripts/seed.py --check`
  - Proof (2026-11-30, checked by the lead, built by opencode): `python scripts/seed.py --check` = CHECK OK, equal counts both runs (16 people, 8 documents, 3 poisoned test documents kept out of non-test loads, 32 balances, 8 requests, 6 holidays); output files byte-identical across two runs (same md5); `--env prod` without `--i-know` exits 2; only example.com emails; review fixes applied (path guard, hash-based --check, allowlist, half-day counts, prod poison cleanup); `pytest scripts/tests` = 11 passed (re-run by the lead), `--check` compares file hashes; docs/data/seed-summary.md written. The database load path waits for the repo and DB (A-081, A-010).
- [ ] A-007 [owner] Spikes with real keys: Gemini quota, Supabase pgvector, Render cold start, memory on a 2 MB ingest | needs: A-003b | check: results in `docs/evidence/spikes.md`
- [x] A-008 [claude] Day-one docs: AI-DEVELOPMENT.md, DISCLOSURE.md, QA.md, EVALS.md, 5 sample eval cases | needs: A-003b | check: `python scripts/docs_check.py`
  - Proof: `python scripts/docs_check.py` printed PASS x3 (exit 0) 2026-11-30. Plan-folder links are skipped until A-080 fixes them. 7 of the 12 docs still missing (allowed list in the script). Failure-log dates for history rows are the report date, not the true day.
- [x] A-080 [claude] Align the plan files and write the ADRs | needs: A-003b | check: grep in plan section A-080 finds no old names
  - Proof (2026-11-30): 74 ADRs in docs/decisions (index README.md); plan docs 01-05 and PIPELINE aligned to the master plan; `python scripts/docs_check.py` PASS x3; acceptance grep (excluding 00-master-plan.md and 06-independent-review.md) leaves only labelled History notes; code-reviewer and security review findings applied. Open for the owner: audit rows written by the AI service (doc 02), streaming wording in doc 03 (D-049).
- [ ] A-100 [owner] Create the empty GitHub repo `shr1-live/atlas`, set branch rules, add secrets in host settings | needs: A-003a | check: `git remote -v` shows origin

## Week 3 onwards
See `docs/plan/00-master-plan.md` section 5 and `docs/plan/05-delivery-and-qa.md`. Add each programme day's tickets here before starting it.

## Learning coverage (ticket A-120, 2026-11-30; map in docs/evidence/LEARNING-MAP.md)
- [x] A-120 [claude] Map every sheet topic to Atlas (built, reused, studied, gap) | check: docs/evidence/LEARNING-MAP.md lists all 25 sheet rows
- [ ] A-121 [any] Model comparison on Atlas questions (Fake, Extractive, Gemini): tokens, latency, cost, recommendation; notes on tokens, context window, temperature, hallucination | needs: A-015, A-007 | check: evals/results/model-comparison.md
- [x] A-122 [any] Compare 3 versions of the ask prompt on the same cases | needs: A-030 | check: results stored under evals/results/
  - Proof (2026-11-30): `python evals/compare_prompts.py --date 2026-11-30` wrote evals/results/prompt-comparison.md (33 of 40 cases; ask_v1/v2/v3 in ai/atlas_ai/prompts/, production inline prompt unchanged). FAKE/extractive model only: the extractive pass rate (16/33) is the same for all versions because it ignores the prompt; only prompt token size (avg 107.3 / 146.8 / 207.8) and structure differ. NOT done: a real-model comparison and a winner (needs A-007).
- [x] A-123 [any] ARCHITECTURE section: RAG vs fine-tuning vs long context; reranking and multimodal as Studied | needs: A-080 | check: section present, no claim of built
  - Proof (2026-11-30): docs/ARCHITECTURE.md sections 1 to 3 (comparison table; reranking Studied only with the 20 times slower training measurement; multimodal Studied, not built). `grep -n "^## " docs/ARCHITECTURE.md`; `python scripts/docs_check.py`.
- [x] A-124 [any] Streaming note (Studied): why phases and Stop (D-049) | needs: A-080 | check: section present
  - Proof (2026-11-30): docs/ARCHITECTURE.md section 4 (Studied only, D-049 / ADR-0039, what streaming would need).
- [x] A-125 [any] Re-embedding test: change a document, re-ingest, no duplicates, embed_model recorded | needs: A-005 | check: pytest count
  - Proof (2026-11-30): ai/vector_lab/tests/test_reembedding.py already proved old chunks gone, embed_model recorded, no duplicates (R01 to R03). Added: non-empty model name and parts 1..n assertions in R01, and R04 (other documents untouched). `cd ai/vector_lab && python -m pytest tests/test_reembedding.py -q` = 4 passed.

## Week 3 build, integration branch integration/week3-clean (2026-11-30)
Plan numbering note: `B-0nn` here = plan ticket `A-0nn` in docs/plan/05-delivery-and-qa.md. TASKS.md `A-010` above is the owner's Postgres install and is a different ticket from plan A-010 (the .NET API, here B-010).
Proof on the merged branch (run 2026-11-30): `pytest ai/tests scripts/tests` 344 passed; `ai/vector_lab` 97 passed; `dotnet test` 142 passed with Postgres 16 (0 skipped), 0 warnings; web `tsc` clean, `npm test` 32 passed; `docs_check.py` PASS x3; `evals/run_evals.py` gate PASS (fake model).
- [x] B-010 .NET API base: JWT, DB roles, balance, health, OpenAPI | proof: dotnet test 142 passed incl. Postgres migration test; contracts/atlas-api.openapi.json drift test
- [x] B-011 MCP server, 2 read-only tools (stdio) + B-012 MCP tests | proof: ai/tests/test_mcp_server.py, 60 tests in ai/tests at that branch; docs/mcp.md; call log used fakes
- [x] B-015 Model interface (Fake, Extractive, Gemini mocked) | proof: ai/tests/test_llm.py; NO live Gemini call yet (needs A-007)
- [ ] B-016 Agent with limits | built and tested (ai/tests/test_agent.py) but the plan evidence is a REAL Gemini trace: open until A-007; docs/evidence/w3d2/trace.fake.json is scripted
- [x] B-017 Agent tests | proof: ai/tests/test_agent.py (19+ tests)
- [x] B-020 Leave requests with idempotency + B-025 approval with audit | proof: dotnet test 142 passed incl. 5 Postgres race and RLS tests; docs/evidence/w3d3/api-requests-notes.md
- [x] B-021 Leave-draft workflow + B-022 failure and resume tests | proof: ai/tests/test_leave_workflow.py 28 passed; Core and model are fakes until the API is wired
- [x] B-027 Threat tests (15+ across API, AI service, web) | proof: 40 tagged threat tests pass (pytest -m threat 16, dotnet --filter Category=Threat 11 with Postgres, vitest -t "threat:" 13); 25 named threats mapped in docs/evidence/threat-suite.md; only the web link tests are new
- [x] B-026 Web shell (sign-in, Ask, My requests, Approvals, mock mode) | proof: web tsc clean, build ok, 32 tests; NOT yet viewed in a browser (no screenshots, axe or 375 px check)
- [x] B-030 Eval set v1 (40 cases) and runner | proof: evals/run_evals.py gate PASS; fake model, so it proves the runner, not model quality
- [ ] B-031 Regression gate in CI with a red run of a deliberately broken branch | needs: B-030, A-100
- [x] B-050 AI service: ask, documents, flagging, auth, limits | proof: ai/tests/test_service_*.py 120 passed after review fixes; Gemini, Postgres and JWKS are fakes until keys and DB
- [x] B-013 Day evidence W3 D1 to D3 pages | docs/evidence/w3d1.md, w3d2.md, w3d3.md (owner explains in own words)
- [x] B-130 Core docs: README, PRODUCT, SECURITY, RUNBOOK | docs_check PASS
- [ ] B-140 Wire the web, API and AI service together end to end with real sign-in | needs: A-007, A-100 (Supabase project)
  - Partial note (branch ticket/w5-wire, 2026-11-30): local fake-mode wiring is PROVEN, the ticket is NOT done. `python scripts/e2e_local.py` = 38 of 38 steps passed twice (API on scratch Postgres, AI service without a model, generated test key, no Supabase). Defect log: docs/evidence/w5-wiring.md (11 entries; all fixed in W6, see "Wiring defects W6"). STILL OPEN: Supabase JWKS and real keys, real Gemini, web in a browser, hosted run, the web calling the draft route, a database checkpoint store.
- [x] B-141 Browser pass on the web shell: screenshots at 375 px and laptop, keyboard, axe | proof: docs/evidence/w5-browser/README.md; Chromium via Playwright, mock mode, 5 pages + 3 states at 375 and 1280, light and dark: 0 axe violations in 32 runs, no horizontal scroll, all main actions reachable by Tab with visible focus; no defects found. Mock mode and Chromium only
- [ ] B-142 Pgvector-backed retrieval in the AI service (department filter in SQL), JWKS against a real Supabase project, daily counters in Postgres | needs: A-007, A-010

## Week 4 D2 context engineering (branch ticket/w4-context, 2026-11-30)
- [ ] A-038 [claude] Folder-level context files | check: files exist and name only real paths
  - Proof: `ai/CLAUDE.md`, `api/CLAUDE.md`, `web/CLAUDE.md`, `evals/CLAUDE.md` written (26, 23, 23, 19 lines); paths, commands and rules checked against the code and ADRs by reading. PARTLY DONE: plan A-038 also asks for `docs/context/*` and `scripts/check-context.py`; not written.
- [ ] A-039 [claude] With and without context comparison | check: docs/evidence/w4d2/context-comparison.md
  - Proof: page written with 3 tasks and cited commits (ee8c73a, 6a53e86, c000dea). It is REASONED, not measured: no paired agent run was done. Open until a real run.
- [ ] A-040 [claude] Day evidence W4 D2 | check: docs_check PASS
  - Proof: see A-039 page. Token count of context files NOT measured; owner explanation not done.

## Week 4 D1/D3 team calendar (branch ticket/w4-calendar, 2026-11-30)
- [x] A-035 [claude] Read-only team calendar: Core route `GET /api/v1/team/calendar`, approved leave of the caller's own department(s), 31 days, no migration | proof: api/Atlas.Tests/TeamCalendarTests.cs 16 tests incl. cross-department leak both ways, pending/rejected/cancelled hidden, no reason in output; `dotnet test api/Atlas.sln` 158 passed, 0 skipped (with scratch Postgres on port 64085); `contracts/atlas-api.openapi.json` regenerated (120 lines added, drift test passes). NOT run: the new route against Postgres specifically (only the SQLite factory runs it).
- [x] A-044 [claude] MCP third read-only tool `list_team_calendar` + docs/mcp.md + web Calendar page (mock client) | proof: `pytest ai/tests scripts/tests` 352 passed (was 344; ai/tests/test_mcp_server.py 68 passed, 2 existing assertions changed from two tools to three); web `tsc --noEmit` clean, `npm test` 36 passed (was 32), `npm run build` ok; notes in docs/evidence/w4d1/notes.md. NOT done: pending leave toggle for managers (ADR-0044), browser/axe pass, real stdio call log for the third tool.
- [x] Review fixes W4 [claude] Team calendar privacy (no leave type, no user_id, server `is_me`), `from` range 400, threat tags, web stale-response fix, compare_prompts guards | proof (2026-11-30, branch ticket/w5-fixes): `pytest ai/tests scripts/tests` 357 passed; `dotnet test api/Atlas.sln` with Postgres 165 passed, 0 skipped (one earlier run had 1 Postgres schema-race failure, re-runs passed); web `tsc --noEmit` clean, `vitest run` 51 passed, `npm run build` ok; `docs_check.py` PASS x3; threat suite 45 passed (18 pytest, 14 xUnit, 13 vitest). Details: docs/evidence/threat-suite.md.
- [x] QA gaps W6 [claude] Close W5 QA findings: calendar cross-org/disabled/request-org tests, Postgres calendar tests, answer-time re-check tests tagged threat, real-client calendar test, read-only tool name comment | proof (2026-11-30, branch ticket/w6-qagaps): `pytest ai/tests scripts/tests` 368 passed (-m threat 21); `dotnet test api/Atlas.sln` with Postgres 171 passed, 0 skipped (threat 19; 17 passed + 2 skipped without Postgres); web vitest 53 passed, tsc clean, build ok (threat 13); docs_check all PASS. Mutations went red: drop `r.OrgId` filter (1 test), drop `p.OrgId` (1), drop `Status != Disabled` (2, one on Postgres), drop department subquery (4, one on Postgres); ask.py re-check (scratch copy): no re-check (3 red), flagged (1), deleted (1), department (1); web real.ts wrong path or added query (1 red each), page `formatDays` hard-coded (1 red).
- [x] Wiring defects W6 [claude] Fix the open defects of docs/evidence/w5-wiring.md: D-5 MCP balance reads the real list reply, D-4 ROUTES match the contract, D-6 balance asked for the start date's year, D-7 `POST /v1/leave/draft`, D-8 OpenAPI 200 removed, D-10 `/health/ready` retry, D-11 Core `/me` access behind `ATLAS_ACCESS_SOURCE` plus seed departments | proof (2026-11-30, branch ticket/w6-defects): `pytest ai/tests scripts/tests` 431 passed (was 363); `dotnet test api/Atlas.sln` with Postgres 170 passed, 0 skipped (one earlier run: 5 Postgres failures while another worker shared the scratch Postgres, rerun alone passed); `python scripts/e2e_local.py` 48 of 48 steps passed (was 38; the D-5 KNOWN-DEFECT step is now a passing assertion); `python evals/run_evals.py` 40 of 40 gate PASS, result files restored with `git checkout`; `docs_check.py` PASS. NOT proven: a real cold Postgres for D-10, real Supabase, the web calling the draft route. Details: docs/evidence/w5-wiring.md.
