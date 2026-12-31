# Learning map: every programme topic and where Atlas shows it

Owner: shr1-live. Written 2026-11-30 (ticket A-120); Week 3 rows updated 2026-12-03, Weeks 4 and 5 rows updated 2026-12-03 (branch `ticket/n-w45`). Update when: a day is built, a topic changes status, or a gap ticket is done.
Source: the programme sheet (5 weeks, 25 rows). Atlas is the capstone: it must show the whole path, not only Week 3 onward.

**Newer:** `docs/NEXT-PHASE.md` (2026-12-31) checks all 25 topics against the code. It wins where this page disagrees.

Status words (same rule as the daily evidence pages): **Built** = code and a test or run exist in Atlas; **Reused** = built earlier in the training repos and disclosed (`docs/DISCLOSURE.md`); **Studied** = explained in a doc, no code; **Gap** = not covered yet, with a ticket.

## Week 1: LLM fundamentals and building blocks (training repos, shown again in Atlas)

## Status update 2026-12-17 (the rows below were written 2026-12-03; where they disagree, this block wins)
Now **Built** (was Gap): deployed on Render, Vercel and Supabase with health checks (`scripts/live_check.py`, `.github/workflows/live-check.yml`); streaming (`POST /v1/ask/stream`); `--real-model` in `evals/run_evals.py`; the model is wired in the AI service (Claude, Gemini, Ollama from the environment) with temperature, token cap and a circuit breaker; `docs/ARCHITECTURE.md` and `docs/API-CONTRACT.md`; dependency audit and gitleaks (`docs/evidence/dependency-audit.md`); findings ledger ([findings-ledger.md](findings-ledger.md)); model notes ([model-notes.md](model-notes.md)); `scripts/wake.ps1`; `perf/k6-health.js` (written, not run); mutation check `scripts/mutation_check.py` (33 of 33 mutants killed in `limits.py`, `evals/results/mutation-limits.md`); background upload; Atlas Code audit log and injection tests.
Still **Gap** and not Claude's to close: real Gemini numbers (the key is set on Render only; `python evals/run_evals.py --real-model` must run where the key is an environment variable), rollback and restore drills, a red CI run on GitHub, mentor review, recording. Still **Gap** and buildable: a real reranker (Studied only), traces (Studied only), a Playwright config, the manager pending toggle.


| Sheet row | Topics | Where Atlas shows it | Status | Gap ticket |
|---|---|---|---|---|
| W1 D1 LLM fundamentals, model selection | tokens, context window, temperature, APIs, errors, usage and cost, model comparison, limits | `ai/atlas_ai/llm/` (A-015): one model interface, Fake, Extractive, Gemini, timeout, retry on 429/5xx, tokens, latency and cost logged. Training: 20-prompt comparison of 2 local models | Built (interface, errors, usage); Reused (comparison); **Gap**: model comparison on Atlas's own set; notes on tokenization, context window, temperature and hallucination | A-121 |
| W1 D2 Prompt engineering | zero/one/few-shot, roles, structure, templates, injection, iteration | Versioned prompt files `ai/atlas_ai/prompts/<purpose>_vN.md`, version in every log line (D-015); injection tests (A-027) | Built (versions, injection); Reused (7-version study); Built (A-122: `evals/compare_prompts.py`, 3 prompt files, results in `evals/results/prompt-comparison.md`; FAKE/extractive model only, so it shows prompt size, not answer quality); **Gap**: real-model comparison (needs A-007) | A-122 |
| W1 D3 Structured output, tool calling | JSON schema, validation, tool workflow, errors, permissions | Intent agent fills a typed intent and code calls tools (A-016); leave `parse` node fills a typed form (A-021); MCP schemas (A-011) | Built | none |
| W1 D4 Evaluation, guardrails | test sets, categories, injection, before/after, regression | Eval set 40 then 60 with the fake model, runner and CI gate (A-030, A-031); real-model set of 20 to 25 (D-082) | Built with the fake model (gate PASS, 40 of 40, on 2026-12-03); **Gap**: real-model set (see [w5d3.md](w5d3.md)) | none |
| W1 D5 End-to-end LLM app | frontend to backend, history, streaming, loading, retries, logs, deploy | Whole Atlas: web, API and AI service; phases and Stop instead of streaming (D-049) | Built locally (API and AI service wired by `scripts/e2e_local.py`, 48 of 48 steps on 2026-12-03; the web runs in mock mode only; not deployed); streaming Studied; written, see docs/ARCHITECTURE.md | A-124 |

## Week 2: RAG (Atlas imports and extends vector-lab, A-005)

| Sheet row | Topics | Where Atlas shows it | Status | Gap ticket |
|---|---|---|---|---|
| W2 D1 RAG architecture | ingest, retrieve, generate, citations, fallback, RAG vs fine-tuning vs long context | `/v1/ask` with sources or a clear refusal; architecture in `docs/ARCHITECTURE.md` | Built; written, see docs/ARCHITECTURE.md | A-123 |
| W2 D2 Chunking, embeddings | strategies, size and overlap, metadata, embedding choice, re-embedding | `ai/vector_lab` (paragraph and fixed window, configurable, 94 tests, imported); bge-small embeddings, model name stored per row (D-051) | Reused (18-setting comparison); Built (A-125: `ai/vector_lab/tests/test_reembedding.py`, 4 tests) | A-125 |
| W2 D3 Vector search | similarity, Top-K, filters, keyword vs hybrid, HNSW, reranking | pgvector HNSW, hybrid RRF, metadata and department filter in SQL | Reused; reranking **Studied only** (20 times slower in the training test); written, see docs/ARCHITECTURE.md | A-123 |
| W2 D4 RAG evaluation | retrieval vs answer quality, groundedness, unanswerable, improvement | Eval runner with failure labels, citation validity, refusal recall (D-082); vector-lab `run_rag_eval.py` | Reused; Built with the fake model; **Gap**: real-model evaluation | none |
| W2 D5 RAG application | upload, Q&A, citations, permissions, injection, tests, report | Document admin upload (admin only), department filter, flagging, poisoned test documents (A-006), threat tests | Built locally (see [w5d2.md](w5d2.md)); the admin web page was run in mock mode only | none |

## Week 3: MCP and agents (Atlas builds this now)

Week 3 status checked 2026-12-03 on `integration/week3-clean` (HEAD `bab3473`). Evidence pages are in [INDEX.md](INDEX.md).

| Sheet row | Atlas ticket | Status |
|---|---|---|
| W3 D1 MCP fundamentals | A-011, A-012 (stdio server, 3 read-only tools, tests), A-010 API base | **Built** (stdio, 3 read-only tools, 85 tests, real stdio call log with fakes, Inspector CLI on the fake launcher); resources and prompts **Studied**; HTTP transport cut (D-048) |
| W3 D2 Agent fundamentals | A-015, A-016, A-017 (6 steps, 30 s, named stop reasons) | **Built** with a fake model (269 tests: agent 90, llm 28, edges 123, step logging and limits 28; fake trace regenerated 2026-12-02), including a log line per step, model fields per step in the trace and limits from `ATLAS_AGENT_MAX_STEPS` and `ATLAS_AGENT_TIME_LIMIT_S`; planning and persistent memory **Studied**; **Gap**: real Gemini trace only (B-016 open, needs A-007) |
| W3 D3 Workflow orchestration | A-020 to A-023: 4-node leave graph, retry, resume, idempotency | **Built** with a fake model and Core (109 leave tests, full suite 742 passed and 139 skipped; one log line per node and retries in the trace added 2026-12-03; fake trace regenerated); local HTTP route `POST /v1/leave/draft`, which `web/src/api/real.ts` now calls; graph image drawn as `docs/evidence/w3d3-graph.svg` (2026-12-04); **Gap**: real Gemini run, browser journey, hosted run; .NET leave tests counted by reading (88), not re-run |
| W3 D4 Human approval and security | A-025 to A-028: manager approval, audit, threat tests, web shell | **Built** (214 dotnet tests with Postgres, 98 tagged threat tests, append-only audit trigger, role-by-action matrix, mutation-checked rules); web shell tested in mock mode and Chromium only; Gaps: audit IP hash not stored, no real Supabase or real-Core browser run |
| W3 D5 Agent quality, proposal | A-030 to A-033: 40-case eval, CI gate, proposal | **Partial**: eval set, fake-model gate, failure labels and extra metrics built (see [w3d5.md](w3d5.md)); proposal draft `docs/PROPOSAL.md` not sent to the mentor; CI never ran; no baseline file; no real-model run |

## Week 4: agentic coding workflow (the process is the evidence)

Status checked 2026-12-03 against `integration/week3-clean` (HEAD `bab3473`); counts re-run that day: Python 751 passed and 140 skipped, .NET 214, web 121, end to end 48 of 48, eval gate 40 of 40 (fake model). Nothing is deployed and no real Gemini call was made.

| Sheet row | Atlas ticket | Status |
|---|---|---|
| W4 D1 Agentic coding | A-035, A-036: team calendar, plan first, reviewed diff | **Built** (plan, route, 29 calendar dotnet tests, review fixes, web page in mock mode); **Gap**: browser pass of the page against real services, manager pending toggle (ADR-0044), reviewer agents not run on the first diff; see [w4d1.md](w4d1.md) |
| W4 D2 Context engineering | A-038 to A-040: folder CLAUDE.md files, with and without context | Built (9 context files, `scripts/check-context.py`, `scripts/context_size.py`, token estimate chars/4); **Gap**: with and without comparison is reasoned, not measured (A-039); day page [w4d2.md](w4d2.md); one real paired run found no difference (n=1, [w4d2/paired-run.md](w4d2/paired-run.md)); size in [w4d2/token-count.md](w4d2/token-count.md) |
| W4 D3 Skills, subagents, MCP | A-042 to A-044: skill `add-safe-tool`, `list_team_calendar` | **Partial**: `list_team_calendar` built (9 tests, a stdio call log with fakes); **Gap**: skill `add-safe-tool` exists only as a draft in `owner-install/claude-skills/` (needs A-003c and the `.claude/` unlock), no call against the live Core; see [w4d3.md](w4d3.md) |
| W4 D4 AI-assisted QA and review | regression tests, mutation, security checks, reviewed PR | **Partial**: review fixes, hand-made mutation checks (calendar, answer-time rules, six approval rules), 98 tagged threat tests; **Gap**: findings ledger, mutation tool, 5 evil changes red in CI, project reviewer agents not used in that session; see [w4d4.md](w4d4.md) |
| W4 D5 Production delivery | first deploy, health checks, logs, rollback drill (no Docker on the laptop: images built in CI) | **Gap**: health routes, runbook, local e2e script and draft deploy files (Dockerfiles, `deploy/`) exist; no deploy, no image built, no CI run on GitHub, no red CI run, no rollback drill; see [w4d5.md](w4d5.md) |

## Week 5: capstone delivery

Status checked 2026-12-03 (same commit and counts as Week 4 above).

| Sheet row | Atlas page | Status |
|---|---|---|
| W5 D1 Discovery and design | [w5d1.md](w5d1.md) | **Partial**: proposal text and draft (`docs/PROPOSAL.md`, not sent), simulated personas (Studied), 74 ADRs, risk register refreshed; ARCHITECTURE diagram and `docs/API-CONTRACT.md` are a Gap; mentor review **open (owner)** |
| W5 D2 Implementation I | [w5d2.md](w5d2.md) | **Partial**: document admin (service plus mock web page), admin API (hardened, race tested) and the Users and invite web page (mock) built; no Playwright journeys; Documents, Users and Draft pages have no browser run; web not run against real services |
| W5 D3 Implementation II | [w5d3.md](w5d3.md) | **Gap** (needs the A-007 key): fake-model fallback, cap and citation check built; no real call, quota, latency, cost or real-model eval; model not wired in the service; `--real-model` exits 2; no temperature, token limit or circuit |
| W5 D4 Hardening | [w5d4.md](w5d4.md) | **Partial**: defects found and fixed (W5-X1 fixed later, X3 X4 X8 X9 open), local suites re-run 2026-12-03, security checklist with Pass, Fail and Not run; rollback validation, k6, gitleaks and dependency audit **Gap** |
| W5 D5 Final demo | [w5d5.md](w5d5.md) | **Partial**: demo script, scorecard, handover and answers refreshed 2026-12-03; recording is the owner's; nothing hosted; [OWNER-HANDOVER.md](OWNER-HANDOVER.md) |

## Gaps and what Atlas does about them (tickets A-120 to A-125)

- **A-120** This map.
- **A-121** Model comparison on Atlas's own questions: Fake, Extractive and Gemini (and one local model if available): tokens, latency, cost, recommendation with reasons. Plus short notes on tokens and context window, temperature, hallucination. Needs A-007 for the Gemini numbers.
- **A-122** (done with a fake model only; real-model run still open) Three versions of the `ask` prompt compared on the same cases, results stored under `evals/results/`, the winner explained.
- **A-123** written, see docs/ARCHITECTURE.md.
- **A-124** written, see docs/ARCHITECTURE.md.
- **A-125** (done, 4 tests) Re-embedding test: change a document, re-ingest, old chunks gone, `embed_model` recorded, no duplicates.

Honesty rule: a topic marked Studied or Gap is never described as built in the demo or the sheet cells.
