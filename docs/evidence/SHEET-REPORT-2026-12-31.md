# Atlas against the training sheet: test report

Date: 2026-12-31. Code tested: `main` at `ddd564d` (v0.14.1). Owner: shr1-live.

## Result

| Result | Rows | Meaning |
|---|---:|---|
| **Met** | 10 of 25 | Every acceptance point has code, and a test or a recorded run |
| **Partly** | 13 of 25 | Some acceptance points are missing. Each one is named below |
| **Not met** | 2 of 25 | Workflow orchestration (Week 3) and the final demonstration (Week 5) |

Atlas does not contain the sheet's example apps: the recruitment assistant and the task-management assistant. Those rows are judged on what Atlas does show, and are marked Partly.

## Test results

GitHub ran these on the tested code ([CI run](https://github.com/shr1-live/Atlas/actions/runs/52923267784), passed):

| Part | Result |
|---|---|
| AI service (Python) | 1517 passed, 326 skipped |
| Core API (.NET) | 236 passed, 16 skipped |
| Web | 1357 passed, 1 skipped (52 files passed, 1 skipped) |
| Safety hooks | 100 passed |
| Answer-quality gate | 36 of 36 cases. **This uses a fake model**: it proves the rules around the model, not how good a real model is |
| Documents, secret scan, code scan | passed |

Live on the same day: the [live check](https://github.com/shr1-live/Atlas/actions/runs/52923267804) passed, and both health pages answered ok ([AI](https://atlas-ai-vjt0.onrender.com/health/ready), [Core](https://atlas-d2ir.onrender.com/health/ready)). Live app: https://atlas-wheat-eta.vercel.app

**Not tested:** no person walked through the live site for this report, and there is no automated browser journey test.

## Real-model results

| What | Result | How sure |
|---|---|---|
| Search, real search model, 94 questions | Right passage reaches the answer in 46 of 70 (40 before the fix); 56 put the right passage first with a reranker, 45 without | Saved: [search-quality.md](search-quality.md) |
| "What does the person want" with Claude, 60 sentences | 55 of 60 | Run on 2026-12-30. Output **not saved** in the repository |
| General questions with Claude, 40 questions | 40 of 40 | Run on 2026-12-30. Output **not saved** in the repository |
| Gemini on the live service | **Not confirmed.** The daily limit that blocked it was fixed on 2026-12-31; no question has been asked since | |

## Week 1: LLM fundamentals

| Row | Result | Shown in Atlas | Missing |
|---|---|---|---|
| Fundamentals and model selection | Partly | One model interface for Claude, Gemini, Ollama and llama.cpp (`ai/atlas_ai/llm/`); timeouts, retries, errors, tokens and latency logged; keys only in environment settings | Two models compared on the same questions, with a recommendation |
| Prompt engineering | Partly | Three stored prompt versions, a repeatable comparison script, refusal instead of invention | Comparison with a real model (the [saved one](../../evals/results/prompt-comparison.md) uses a fake model); recruitment assistant |
| Structured outputs and tool calling | Partly | Model replies are checked against a schema; code, not the model, runs tools; confirmation before actions | The task-management assistant with create, list and update tools |
| Evaluation and guardrails | Partly | 36 cases in 6 groups, including 15 prompt-injection cases; gate in CI | The 30-case recruitment set; a saved before-and-after run with a real model |
| End-to-end application | Partly | Web, AI service and Core, live; streaming, loading and error states, request log, CI | Recruitment assistant; demo |

## Week 2: RAG

| Row | Result | Shown in Atlas | Missing |
|---|---|---|---|
| RAG architecture | Met | Ingest, retrieve and answer are separate; every answer has sources or an honest refusal; [ARCHITECTURE.md](../ARCHITECTURE.md) | |
| Chunking and embeddings | Met | Configurable chunking strategies in `ai/vector_lab`; metadata and source kept; re-embedding tested | The strategy comparison was done in earlier training work, reused here |
| Vector search | Met | pgvector HNSW index, hybrid search, access filter inside the query, configurable Top-K; reranker measured | The reranker is off by default |
| RAG evaluation | Partly | Retrieval measured with the real search model, with a recorded improvement; questions with no answer included | Answer quality scored separately with a real model |
| RAG application | Partly | Upload, ask, citations, follow-ups, permissions, hostile documents tested, logs | Demo |

## Week 3: MCP and agents

| Row | Result | Shown in Atlas | Missing |
|---|---|---|---|
| MCP | Met | Read-only MCP server (local and over HTTP); unauthorised and malformed calls tested; [setup](../mcp.md) | Resources and prompts, which the topics list names |
| Agent fundamentals | Partly | Atlas Code: an agent with several tools, a turn limit, permissions and a log. The search agent has step and time limits and a trace | One saved run with a real model showing two tools and both limits. The search agent has one tool |
| Workflow orchestration | **Not met** | A leave workflow with branches, retry and resume existed and was **removed on 2026-12-18** ([why](../HISTORY-NOTE.md)). Its evidence pages are history | A workflow with two branches, a simulated failure and resume from a checkpoint without doing anything twice |
| Human approval and security | Met | Nothing is built or changed before "Yes"; Atlas Code asks before risky tools and logs denials; admin approves access requests; injection tests | |
| Agent quality and proposal | Partly | Evaluation with more than 10 scenarios; [proposal](../PROPOSAL.md) and [capstone brief](../CAPSTONE-BRIEF.md) written | A multi-step business workflow agent; the proposal sent to the mentor |

## Week 4: agentic coding

| Row | Result | Shown in Atlas | Missing |
|---|---|---|---|
| Agentic coding workflow | Met | Plan first, tests, reviewed pull requests; [how AI was used](../AI-DEVELOPMENT.md) | The owner explaining the code (a live check) |
| Context engineering | Met | Context files per folder; [one paired run](w4d2/paired-run.md), with and without | The paired run is a single try and showed no difference |
| Skills, subagents and MCP | Met | Reviewer and developer agents, commands such as `/verify` and `/eval`, safety hooks with tests, MCP tool | |
| AI-assisted QA and review | Met | Regression tests, threat tests, checked AI findings ([ledger](findings-ledger.md)), reviewed pull requests | |
| Production delivery | Partly | Deployed, health checks, logs, CI, live check; rollback steps written ([runbook](../RUNBOOK.md)) | The rollback steps have never been tried |

## Week 5: capstone

| Row | Result | Shown in Atlas | Missing |
|---|---|---|---|
| Discovery and design | Partly | Brief, user stories, architecture, decision records, risks | Mentor review |
| Implementation I | Met | Working application with data kept and tests | |
| Implementation II | Partly | AI answers with evaluation cases, unsupported input and failure handling, limits | Cost and latency summary; a confirmed live Gemini answer |
| Hardening | Partly | Deployed; dependency and secret scans; known limits listed | Recovery drill; load test |
| Final demonstration | **Not met** | A demo script exists | The demonstration, the recording and the questions |

## What closes the gaps

| Who | Step | Rows it helps |
|---|---|---|
| Developer | Small multi-step workflow with two branches, retry and resume | Week 3 orchestration, agent quality |
| Developer | Save real-model runs: two models, three prompts, answer scoring, cost and latency | Week 1, Week 2 evaluation, Week 5 implementation II |
| Developer | MCP resources and prompts; browser journey tests | Week 3 MCP, hardening |
| Owner | Ask one question on the live site, so the Gemini answer can be confirmed | Week 5 implementation II |
| Owner | Try the Vercel and Render rollback once; restore a database backup | Production delivery, hardening |
| Owner | Send the brief to the mentor; record the demo | Week 3 proposal, Week 5 |
| Owner and mentor | Decide whether the recruitment and task assistants must exist, or Atlas replaces them | Week 1 |
