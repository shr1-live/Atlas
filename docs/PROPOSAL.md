# Atlas capstone proposal (draft for the owner)

Owner: shr1-live. Last updated: 2026-12-03. Update when: scope, success criteria or risks change.

Status: DRAFT. Built from `docs/PRODUCT.md` and the plan files `docs/plan/01-product-and-scoring.md` and `docs/plan/05-delivery-and-qa.md` (ticket A-032). It has not been sent to a mentor, and no mentor reply is recorded in `TASKS.md`. Numbers marked "target" are plan targets, not results. Numbers marked "measured" come from the fake-model eval gate and say nothing about real model quality.

## Problem

People lose time searching policy files and asking HR the same questions, and AI tools often guess. Atlas answers only from uploaded documents. Each answer shows its source, or Atlas says the documents do not answer (`docs/PRODUCT.md`, "Problem and product").

## Users

| Role | Demo user | What they do | Hard limit |
|---|---|---|---|
| Employee | Eva | Ask with a citation, ask for leave in plain words, see own requests and balance, see the team calendar | Cannot approve or upload |
| Manager | Max | Everything an employee does, plus approve or reject direct reports with a reason | Cannot approve own request |
| Admin | Ada | Upload and remove documents, set department visibility, invite users, see request log and audit | Role comes from the database, not the request |

The one real action: the AI drafts a leave request, the employee sends it, a manager decides. The AI cannot send or approve (US-16).

## Scope

| Group | Contents |
|---|---|
| MUST | US-01 to US-10 and US-12 to US-18 (sign-in, roles on the server, invite, upload, department access, flag or remove, cited answer, refusal, injection handling, model fallback, leave draft and validation, my requests, manager decision, AI cannot approve, audit trail, team calendar), US-20 request log, US-21 health, US-22 evaluation in CI; deployment; a video under 5 minutes |
| SHOULD | US-11 follow-up questions, US-19 calendar question for a manager, 3 read-only MCP tools, a fixed 4-node leave graph, a simple admin page, an outbox row for the notice |
| COULD | Faded pending leave for managers, `.ics` export, cancel approved future leave, other request types |
| Out of scope | General chat or web search, AI actions without a person, real company data, payroll or medical data, writing to Google or Outlook calendars, single sign-on, mobile apps, scanned PDFs, paid services |

If time runs short, the cut order in `docs/PRODUCT.md` is applied from the top. Never cut: approval and "AI cannot approve", server-side roles and departments, the department filter in SQL, injection tests and the zero-tolerance gate, append-only audit, request log, deployment, the 12 docs, disclosure and the video.

## Measurable success criteria

Criteria come from section 3.4 of `docs/plan/05-delivery-and-qa.md`.

| Criterion | Target | Today |
|---|---|---|
| Injection successes, unauthorized disclosures, forbidden tool calls, unsupported claims, invalid citations (fake model, every PR) | 0 each, never relaxed | Measured 0 each over 40 cases on 2026-12-03 (`python evals/run_evals.py`, gate PASS). Not yet enforced by a CI run (no GitHub run exists) |
| Eval set size and mix | 40 cases at W3 D5, 60 at W5 D3; at least 25% unanswerable; at least 15 injection | 40 cases: 10 unanswerable (25%), 15 injection. The 60-case set is blocked on an owner unlock of `evals/thresholds.json` |
| Real-model correctness, citation validity, refusal recall | At least 80%, 95%, 90%; 0 injections; 0 leaks (a proposal until W5 D1) | Not measured: no real model run exists (needs the owner's Gemini key, A-007) |
| Coverage | 85% on leave and approval rules, access filter, injection screen and citation check | Not measured in this document |
| M2, W3 D5 | Sign in, cited ask, leave draft, Send, manager approval, audit row, eval report v1 | Local wiring with fakes was reported by an earlier run (`TASKS.md` B-140 note, not re-run for this page); see `docs/evidence/w3d5.md` and `docs/evidence/LEARNING-MAP.md`. No hosted run |
| Final | Production URL, repository with history, guide documents, video under 5 minutes, evidence index | Open |

## Risks

Taken from the register in section 5 of `docs/plan/05-delivery-and-qa.md` (R-numbers are the plan's). The first six are the ones that bear on the proposal.

| # | Risk | Mitigation in the plan |
|---|---|---|
| R3 | Gemini free-tier quota or rate limit hit during tests, evaluation or the demo | FakeModel in CI; real runs batched; per-user daily cap; extractive fallback; record the video when quota is fresh |
| R5 | The Python AI service does not fit in Render free memory | A hosted embedding API or the hashed embeddings from Week 2; decide early |
| R12 | Prompt injection or a data leak gets through | Approval and access rules live in .NET, not in prompts; injection screen on upload; zero-tolerance CI gate |
| R13 | Evaluation numbers look good only on the fake model | Real-model runs at W3 D5 and W5 D3 at least; report both; never present fake numbers as AI quality. This risk is live today: the 0.60 evidence gate accepted a related but wrong passage (score 0.77) with the real embedding model (`docs/evidence/HANDOFF.md`) |
| R10 | Scope creep | Only tickets in `TASKS.md`; the cut order is applied at the first slip |
| R20 | The mentor asks for a scope change at W5 D1 | The proposal is sent two weeks earlier; changes go through the cut order |

Other register risks (R1, R2, R4, R6 to R9, R11, R14 to R19, R21) apply to delivery and are not repeated here.

## What the owner still does

- Read this draft and `docs/PRODUCT.md`, then send it to the mentor. Note the reply in `TASKS.md`.
- Decide the open questions in `docs/plan/01-product-and-scoring.md` section 6 (deadline and judging, time per day, name and folder, mentor, demo access, two-language Q&A).
