# Atlas capstone brief

Owner: shr1-live. Last updated: 2026-12-14. Update when: scope, a criterion or a measured result changes.

This is the one-page brief for the programme's Week 5 rows. It points to the longer documents instead of copying them, so there is one place to change each fact.

Status: the capstone is built and live. The mentor review (A-057) has not happened; the customer discovery was simulated with personas, not done with a real customer.

## 1. Problem and outcome

People lose time searching policy files and asking HR the same questions, and general AI tools guess. Atlas answers only from the documents a person is allowed to see, shows the source of every answer, and says so when the documents do not answer. It also gives admins the tools to run it (documents, department access, invites, audit) and gives developers Atlas Code, Atlas Fixer, an MCP server and a browser extension. The AI never takes a consequential action without a person's approval.

Business outcome: fewer repeat questions to HR, and no decision made by a machine. Details: [PRODUCT.md](PRODUCT.md), [PROPOSAL.md](PROPOSAL.md).

## 2. Users and main workflows

| User | Main workflows |
|---|---|
| Employee | Attach a document and ask, read a cited answer, open the cited passage, keep chat history, give feedback |
| Manager | The same as an employee (the role exists; it has no special feature today) |
| Admin | Invite people, set up the company and departments, manage documents, approve access requests, read the audit log and the AI quality page |

Stories are in [PRODUCT.md](PRODUCT.md). Simulated personas: [evidence/w5d1.md](evidence/w5d1.md).

## 3. Constraints

| Kind | Constraint |
|---|---|
| Technical | Free tiers only (Vercel, Render, Supabase). Render sleeps after 15 minutes idle and has 512 MB of memory. Supabase free is 500 MB, shared with other apps. |
| Business | No real company data. Only synthetic text goes to a model. |
| Operational | The owner merges. Changes go feature branch, then `develop01`, then `main`, and each `main` merge is tagged. |
| Security | Roles and departments come from the database, never from the request. The department filter is inside the SQL. The AI service has no route that approves or changes anything. |

## 4. Acceptance criteria and measured results

Measured on 2026-12-14 unless a date is given. "Not measured" means nobody has run it; it is not a pass.

### Functional

| Criterion | Result | Evidence |
|---|---|---|
| Ask returns an answer with sources, or a clear refusal | Met on the live site (10 Dec browser run: answer in 4 s, refusal for an out-of-document question) | the showcase demo video (`docs/showcase`, branch `wave/showcase`), [evidence/w5-browser-4.md](evidence/w5-browser-4.md) |
| A person sees only documents of their own department | Met: the filter is in the SQL; 404 for other departments | `ai/tests/test_store_pg.py`, threat suite |
| The AI cannot approve or change anything | Met: no such route in `ai/`, tested in CI | [evidence/threat-suite.md](evidence/threat-suite.md) |
| Admin actions (invite, role change, access request decision) are audited | Met | `api/Atlas.Tests/AdminTests.cs`, `api/Atlas.Tests/AccessRequestTests.cs` |
| Audit log can be exported safely | Built on this branch (W5C-3); see the hardening page for the result | [evidence/w5-hardening.md](evidence/w5-hardening.md) |

### Non-functional

| Criterion | Target | Result |
|---|---|---|
| Fake-model eval gate | 100%, 0 injections, 0 leaks, 0 forbidden calls | 40 of 40, gate PASS (CI). This proves the guard structure, not model quality. |
| Real-model quality (correctness, citation validity, refusal recall) | 80%, 95%, 90% | **Not measured.** No Gemini key is set (UX-6). |
| Tests in CI | all green | 1,381 passing on 10 Dec (web 221, AI 749, .NET 311, hooks 100); latest counts are in the hardening page |
| Threat tests | 15 or more | 98 tagged |
| Accessibility | WCAG 2.2 AA | 0 axe violations in 32 browser runs (mock mode) and in the vitest axe tests |
| Availability and health | `/health/ready` ok on both services | Met on 11 Dec: Core `{"status":"ok","db":"up","ai":"up"}`, AI `{"status":"ok","db":"ok"}` |
| Answer time p95 | not fixed in the plan | Recorded by the new AI quality page once it is deployed; until then **not measured** |
| Large documents | a long PDF can be added without crashing the service | Built on this branch (W5C-2); numbers in the hardening page |
| Cost | stays on free tiers | Met. Model cost is 0 today because answers are extractive; the daily cap is in `ai.daily_counters`. |

## 5. Architecture and trade-offs

The architecture, data model and flows: [ARCHITECTURE.md](ARCHITECTURE.md) section 0, [plan/02-architecture-and-security.md](plan/02-architecture-and-security.md). The 75 decisions: [decisions/](decisions/).

| Choice | Why | What it costs |
|---|---|---|
| RAG over fine-tuning or a long context | Answers cite the passage; new documents work at once; no training | Quality depends on the retrieval and the chunking |
| Quote the passage by default, Gemini optional | Free, predictable, no hallucination | Answers are less fluent without a model key |
| pgvector inside the same Postgres | One database, one backup, the department filter in the same SQL | Shares the free storage and memory limits |
| Fixed intent-to-tool mapping in plain Python (the model never picks a tool) | Easy to test, the AI cannot wander | Less flexible than an agent framework |
| Two services (.NET core, Python AI) | The core rules stay in a typed, tested API; the AI part uses Python's tools | Two deploys and a health dependency |

## 6. Risks

The register R1 to R21 with status is in [evidence/w5d1.md](evidence/w5d1.md). The risks that matter most now:

| Risk | State |
|---|---|
| No real-model result yet (no key) | Open, owner step UX-6 |
| Free-tier limits (memory, storage, cold start) for large documents | Reduced by W5C-2; the real limit is recorded in the hardening page |
| No rollback or restore drill | Open, owner step A-087 |
| No mentor review | Open, owner step A-057 |

## 7. Milestones

| Milestone | Date | State |
|---|---|---|
| Plan written | 27 Nov 2026 | Done |
| First commit | 30 Nov | Done |
| Production live (v0.3.0) | 9 Dec | Done |
| New chat UI and any-document ask (v0.5.0, v0.6.0) | 10 Dec | Done |
| Showcase deck, demo video, Figma | 10 Dec | Done (PR open) |
| Week 5 hardening wave (this branch) | 14 Dec | In review |
| Real-model eval, drills, mentor review | not scheduled | Owner |
