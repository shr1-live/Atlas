# Atlas as the capstone: every topic, and the next phase

Owner: shr1-live. Written 2026-12-31. Update when: a topic changes its state, or a next-phase item starts.
Source: the 25 topics of the study plan. Checked against the code on `develop01` plus this branch, not against older pages. Where `docs/evidence/LEARNING-MAP.md` disagrees, this page wins.

States: **Built** = code and tests are in Atlas. **Needs you** = the code is there, and one step only the owner can do is open.

## 1. All 25 topics

| Topic | Where Atlas shows it | State |
|---|---|---|
| W1.1 LLM basics, choosing a model | `ai/atlas_ai/llm/` (Claude, Gemini, Ollama, llama.cpp; timeout, retry, tokens, cost). **New:** `python evals/rag_quality.py --answers` runs every model that is set up on the same 94 questions and recommends one. A picture as input (`service/picture.py`) | Needs you: a key |
| W1.2 Prompts | The live prompts are versioned files in `ai/atlas_ai/prompts/`, filled by `service/prompts.py`; `evals/compare_prompts.py`; typed words and documents are data, never orders | Needs you: a key for real numbers |
| W1.3 Structured output, tools | The task assistant (`service/tasks.py`, ADR-0080): the model chooses one of four tools, code checks each call, the result goes back to the model. Compare (`service/compare.py`): a typed reply, each quote checked. Atlas Code asks before it changes a file | Built |
| W1.4 Evaluation, guardrails | 36-case gate in CI, `evals/run_evals.py`. **New:** a model as judge, and a test of the judge itself (kappa); four checks on every AI answer with an eval of 127 cases (`docs/GUARDRAILS.md`). 30 cases for Compare (`evals/compare_quality.py`), not run with a real model yet | Built. Judge and Compare: need a key |
| W1.5 End-to-end app | Web, Core API, AI service, streaming, chats, limits, live on Vercel and Render | Built |
| W2.1 RAG architecture | `docs/ARCHITECTURE.md`; upload, search and answer are separate steps; a clear refusal | Built |
| W2.2 Chunking, embeddings | **New:** five ways to cut a document compared on the same questions (fixed, words, sentences, headings, meaning), size and overlap can be set | Built |
| W2.3 Vector search | pgvector with HNSW, department filter inside the query, optional reranker. **New:** words, meaning and both compared at Top-K 1, 3, 5, 10 with recall, precision, MRR, nDCG and time | Built |
| W2.4 RAG quality | **New:** says for every wrong answer if the search or the writing lost it; support of each sentence (counted by code, it does not understand text); right source. Earlier gain, measured with the real search model: 40 to 46 of 70, 52 with the reranker (`docs/evidence/search-quality.md`) | Built |
| W2.5 RAG application | Upload, answers with sources, departments, own space per app, hidden orders in files are caught | Built |
| W3.1 MCP | Server over stdio and over HTTP. **New:** the HTTP server also gives resources (the documents you may read) and prompts, not only tools | Built |
| W3.2 Agents | `ai/atlas_ai/agent/`: at most 6 steps and 30 seconds, a named reason for every stop, a log line per step | Built |
| W3.3 Workflows | **New, was missing:** the old workflow left with the leave feature. Now "is this missing topic covered?" (`service/workflow.py`): two branches, retry with growing pauses, a checkpoint after each step, goes on after a crash, nothing happens twice | Built. Claude runs `sql/010` after the merge (P12-5); until then "Check now" says it is not set up |
| W3.4 Human approval, security | **New:** the same workflow waits for an admin's yes; yes and no are both recorded with who and when; employees get 403. Also access requests and the audit log | Built |
| W3.5 Agent quality, proposal | `docs/evidence/w3d5.md`, `docs/PROPOSAL.md` | Needs you: send it to the mentor |
| W4.1 Agentic coding | One ticket, one branch, plan, review, proof: `TASKS.md` | Built |
| W4.2 Context for AI | `CLAUDE.md` per folder, `scripts/check-context.py`, one paired run with and without | Built |
| W4.3 Skills, subagents, MCP | Reviewer agents, hooks, Supabase and Render over MCP | Built. The skill `add-safe-tool` is still a draft |
| W4.4 AI-assisted QA | `scripts/mutation_check.py`, `docs/evidence/findings-ledger.md`, `docs/AI-DEVELOPMENT.md` | Built |
| W4.5 Delivery | CI, Dockerfiles, health checks, live check, error reports | Needs you: one rollback and one restore, written down |
| W5.1 Discovery, design | `docs/CAPSTONE-BRIEF.md`, the decisions in `docs/decisions/` | Needs you: mentor review |
| W5.2 Build I | Core API, data model, web, sign-in, tests | Built |
| W5.3 Build II | AI answers, outside services, limits, what happens when a service is down; a second AI takes over when the first fails (`llm/backup.py`) | Needs you: a key for real cost and speed |
| W5.4 Hardening | Security watch, threat tests, runbook. **New:** where the time of a request went (one log line, and `Server-Timing` in the browser), and a load test (`perf/ask_load.py`) | Built |
| W5.5 Final demo | `docs/evidence/w5d5.md`, `docs/HANDOVER.md` | Needs you: the recording |

**Count: 16 built, 9 need one step from you.** Nothing on this list is missing code, except the skill `add-safe-tool` (rule 10: `.claude/` needs your unlock).

### Measured on 2026-12-31

`python perf/ask_load.py`, one process in the cloud workspace, documents in memory, no AI model:

| People at once | Failed | Median ms | p95 ms | Questions per second |
|---|---|---|---|---|
| 1 | 0 | 2.2 | 3.0 | 401 |
| 4 | 0 | 8.4 | 12.3 | 470 |
| 16 | 0 | 28.4 | 40.2 | 543 |
| 32 | 0 | 55.6 | 83.2 | 537 |

The number of questions per second stops growing at 16 people: one process is then full. The next step for more people is a second process. The free plan is much slower than this.

`python evals/rag_quality.py` ran only with `--offline`, a simple stand-in for the search model, because the real one could not be downloaded there. Those numbers prove that the tool works. They say nothing about Atlas, so they are not printed here.

## 2. The steps only you can do

1. **A model key** (Gemini or Claude) on the AI service in Render, and as an environment variable where the tests run. Then `python evals/rag_quality.py --answers --judge claude --out evals/results/rag-answers.md`. It closes W1.1, W1.2, W1.4 and W5.3. Never paste the key into a chat.
2. **Rollback and restore**, once each (`docs/RUNBOOK.md`). Write down the time it took.
3. **Mentor review** of the proposal and the brief.
4. **Recording** of the demo.
5. Read the 16 cases in `evals/search/judge_cases.jsonl`. The labels were written by the assistant. A human must agree with them before the judge counts as checked.

## 3. The next phase: Atlas for a company

In this order. Each line is one ticket when you say go.

| # | What | Why a company asks for it | Size |
|---|---|---|---|
| 1 | Sign-in with the company account (Entra ID or Google) and a second step for admins | Nobody wants one more password; people who leave lose access at once. The second step is already built in `wave/pending` | M |
| 2 | Paid hosting: no sleep, daily backup with a tested restore, two copies of the AI service | The free plan sleeps after 15 minutes and has 512 MB. That also keeps the reranker off (52 instead of 46 right) | S |
| 3 | Access per document and per group, taken from the source (SharePoint, Drive) | Departments alone are too coarse. An answer must never show what the person cannot open | L |
| 4 | Documents that stay fresh: connect a folder, changes come in by themselves, old ones are marked | Uploading by hand stops after a month | L |
| 5 | Rules for keeping and deleting: how long, export of all data of a person, real delete | Data protection law, and the first question of every audit | M |
| 6 | Cost per department with a limit, and quality over time on the AI quality page | Somebody pays the bill, and a new model must not make answers worse unseen | M |
| 7 | A quality gate with the real search model in CI | Today CI checks the rules, not how well Atlas finds things. Needs your unlock of `.github/` | S |
| 8 | Pictures and tables in documents | A lot of company knowledge is in tables and drawings. Scanned text already works | M |

Start with 1, 2 and 7: small, and every later step stands on them.
