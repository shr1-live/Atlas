# Atlas tasks

Last updated: 2026-11-30 (A-006 done on branch ticket/A-006)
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
- [ ] A-122 [any] Compare 3 versions of the ask prompt on the same cases | needs: A-030 | check: results stored under evals/results/
- [ ] A-123 [any] ARCHITECTURE section: RAG vs fine-tuning vs long context; reranking and multimodal as Studied | needs: A-080 | check: section present, no claim of built
- [ ] A-124 [any] Streaming note (Studied): why phases and Stop (D-049) | needs: A-080 | check: section present
- [ ] A-125 [any] Re-embedding test: change a document, re-ingest, no duplicates, embed_model recorded | needs: A-005 | check: pytest count
