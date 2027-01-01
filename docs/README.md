# Atlas README

Owner: shr1-live. Last updated: 2026-11-30. Update when: a command or a folder is added, or a service is built.

## What Atlas is

Atlas answers questions from uploaded documents. The files are txt, md, pdf and docx. An answer has a citation. If the documents do not say, Atlas gives a clear refusal.

Atlas also gives admins tools to run it (documents, department access, invites, users, audit log, AI quality) and gives developers Atlas Code, Atlas Fixer, an MCP server and a browser extension. The AI never takes a consequential action without a person. Atlas is not a leave system.

All data is synthetic. There are no real customer or employer files. Only synthetic text is sent to Gemini.

Status today: Sprint 0 setup and early Week 3 work. The API, the web app and the AI service are being built. Nothing is deployed. `docs/evidence/LEARNING-MAP.md` says what is Built, Reused, Studied or Gap.

## What can be run today

Run commands from the repository root. Use Python 3.12.

| Thing | Command | Status today |
|---|---|---|
| Docs check | `python scripts/docs_check.py` | Written. Run it after doc edits. |
| Machine check | `powershell -File scripts/check-machine.ps1` | Built. Last run: 10 PASS, 6 WARN, 1 FAIL (C: low on space). |
| Hook tests | `python -m pytest .claude/hooks/tests -q` | Built. Last run: 100 passed on 2026-11-30. |
| Seed data | `python scripts/seed.py --env local` | **Planned** (A-006, A-081). The file is not here yet. Run twice and compare counts. Poisoned documents stay local. `--env prod` is refused unless `--i-know` is given. |
| `vector-lab` tests | `python -m pytest ai/tests -q` | **Planned** (A-005). The earlier `vector-lab` work is disclosed in `docs/DISCLOSURE.md`. The plan target is 81 tests passing in CI. Not imported in this branch. |
| Product tests | `dotnet test api`, `python -m pytest ai/tests -q`, `npm --prefix web test` | **Planned**. No product test count is proven on this branch. |

Do not read the planned commands as proof. A command counts only with output next to it.

## Folder map

From `CLAUDE.md`. Details are in `docs/plan/00-master-plan.md` section 4.

| Folder | Plan use | Status today |
|---|---|---|
| `api/` | .NET core API: users, roles, invites, departments, access requests, chats, audit | Being built |
| `ai/` | Python AI service: ask, documents, agents, MCP | Being built |
| `web/` | React + Vite + TypeScript frontend | Being built |
| `contracts/` | Two OpenAPI files | Planned |
| `evals/` | Eval runner, cases and results | Planned; 5 sample cases exist |
| `scripts/` | Seed, smoke, docs check, machine check, pipeline | `docs_check.py`, `check-machine.ps1` and `pipeline/` exist |
| `notebooks/` | Only on days that need one | Planned |
| `docs/` | Product, architecture, decisions, QA, evidence and plan | Present |

## Documents

| Document | What it holds |
|---|---|
| [Root README](../README.md) | Short product summary and status |
| [PRODUCT.md](PRODUCT.md) | Users, stories, scope, proposal and success criteria |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Study notes on RAG, reranking, multimodal and streaming |
| [QA.md](QA.md) | Test plan and honest test state |
| [QUALITY.md](QUALITY.md) | Quality: the guide for QA, developers and admins |
| [EVALS.md](EVALS.md) | Evaluation sets and results |
| [AI-DEVELOPMENT.md](AI-DEVELOPMENT.md) | How AI was used, including the failure log |
| [DISCLOSURE.md](DISCLOSURE.md) | Earlier work and third-party material |
| [AI-USAGE-POLICY.md](AI-USAGE-POLICY.md) | What AI may do and what data it may see |
| [RUNBOOK.md](RUNBOOK.md) | Local steps, demo plan, cost, limits and rollback |
| [GO-LIVE.md](GO-LIVE.md) | Ordered owner checklist to go live: Supabase, SMTP, Gemini, Render, Vercel, GitHub, smoke test |
| [SECURITY.md](../SECURITY.md) | Threats, never-cut rules, secrets and known gaps |
| [decisions/README.md](decisions/README.md) | ADR index |
| [PIPELINE.md](PIPELINE.md) | Two-worker ticket flow |
| [CI.md](CI.md) | Planned CI jobs and checks |
| [MACHINE.md](MACHINE.md) | Machine setup notes |
| [plan/00-master-plan.md](plan/00-master-plan.md) | Master plan. It wins when plan files disagree. |
| [evidence/LEARNING-MAP.md](evidence/LEARNING-MAP.md) | Built / Reused / Studied / Gap for every programme topic |

`docs/API-CONTRACT.md` is planned. It is not written yet.
