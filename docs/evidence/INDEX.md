# Evidence index

**Current report: [SHEET-REPORT-2026-12-31.md](SHEET-REPORT-2026-12-31.md).** The table below and `LEARNING-MAP.md` are older records: the leave workflow they describe was removed on 2026-12-18.

Updated 2026-12-03. Status words as in `LEARNING-MAP.md`: Built, Reused, Studied, Gap. "Partial" means some of the page is built and the rest is a named Gap. No row below is deployed: nothing is hosted, and no real Gemini call has been made (A-007).

| Day | Topic | Page | Status |
|---|---|---|---|
| W3 D1 | MCP fundamentals | [w3d1.md](w3d1.md) | Partial: stdio server, 3 read-only tools, 85 MCP tests (5 threat-tagged) and a real stdio call log with fakes built; Inspector CLI worked only against the fake launcher; resources and prompts studied; HTTP transport cut (D-048). |
| W3 D2 | Agent fundamentals | [w3d2.md](w3d2.md) | Partial: agent loop, model interface, per-step logging, per-step model fields in the trace and environment-driven limits built with a fake model (269 tests: agent 90, llm 28, edges 123, step logging and limits 28; full suite 712 passed, 139 skipped), refreshed 2026-12-02; real Gemini trace is the Gap (A-007) |
| W3 D3 | Workflow orchestration | [w3d3.md](w3d3.md) | Partial: fixed 4-node graph, retry, checkpoint resume, same-key idempotency, one log line per node and retries in the trace built; 109 leave tests with a fake model and Core (full suite 742 passed, 139 skipped), page refreshed 2026-12-03 with acceptance table and regenerated fake trace; .NET leave tests counted by reading (88), not re-run; graph image built as [w3d3-graph.svg](w3d3-graph.svg) (2026-12-04); Gap: real Gemini run, browser journey, hosted run |
| W3 D4 | Human approval and security | [w3d4.md](w3d4.md) | Partial: approval, append-only audit, role-by-action matrix, 98 tagged threat tests (pytest 45, dotnet 40, web 13) and the Approvals page built; web client fixed to match Core; 6 approval rules mutation-checked; refreshed 2026-12-03; no real Supabase or real-Core browser run, no IP in the audit row (see [threat-suite.md](threat-suite.md)) |
| W3 D5 | Agent quality, proposal | [w3d5.md](w3d5.md) | Partial: 40-case eval, fake-model gate, failure labels and plan metrics (refusal recall, completion, tool selection) built and tested (runner tests 15), refreshed 2026-12-03; proposal draft `docs/PROPOSAL.md` written, not sent; Gaps: CI run and red run, baseline file, real-model eval, 60-case set (owner unlocks) |
| W4 D1 | Agentic coding: team calendar | [w4d1.md](w4d1.md) | Partial: plan, route, review fixes (privacy, `from` range) and 29 calendar dotnet tests built, refreshed 2026-12-03 (dotnet 214, pytest 751 passed and 140 skipped, web 121); gaps: browser pass against real services, manager pending toggle (ADR-0044), reviewer agents not run on the first diff |
| W4 D2 | Context engineering | [w4d2.md](w4d2.md), [w4d2/context-comparison.md](w4d2/context-comparison.md), [w4d2/paired-run.md](w4d2/paired-run.md), [w4d2/token-count.md](w4d2/token-count.md) | Partial: 9 context files and path check built, size estimated (chars/4); one real with and without run (n=1) found no difference, three other tasks are reasoned (Gap: a harder paired run) |
| W4 D3 | MCP third tool | [w4d3.md](w4d3.md) | Partial: `list_team_calendar`, 9 calendar tests (85 MCP tests) and a stdio call log with fakes built; refreshed 2026-12-03; skill `add-safe-tool` is only a draft in `owner-install/` (Gap, needs `.claude/` unlock); no call against the live Core |
| W4 D4 | AI-assisted QA and review | [w4d4.md](w4d4.md) | Partial: review fixes, hand-made mutation checks (calendar, answer-time and six approval rules) and 98 tagged threat tests proven, refreshed 2026-12-03; reviewer totals not in a ledger; "5 evil changes" and a mutation tool not run (Gap) |
| W4 D5 | Production delivery | [w4d5.md](w4d5.md) | Gap: health routes, runbook, workflow files, deploy drafts (Dockerfiles, `deploy/`) and the local e2e script (48 of 48 on 2026-12-03) exist; no deploy, no image built, no CI run, no red CI run, no rollback drill |
| W5 D1 | Discovery and design | [w5d1.md](w5d1.md) | Partial: proposal text and draft, personas (simulated), 74 ADRs, risk register refreshed 2026-12-03; ARCHITECTURE diagram and `API-CONTRACT.md` Gap; mentor review open (owner) |
| W5 D2 | Implementation I: document admin, admin API, invite | [w5d2.md](w5d2.md) | Partial: document admin, admin API (hardened, race tested) and the Users and invite web page (mock) built, refreshed 2026-12-03; no Playwright journeys; Documents, Users and Draft pages have no browser run |
| W5 D3 | Implementation II: real model | [w5d3.md](w5d3.md) | **Gap**: blocked on the Gemini key (A-007); fake-model paths built; code gaps still open (no model in the service, `--real-model` exits 2, no temperature or circuit); refreshed 2026-12-03 |
| W5 D4 | Hardening | [w5d4.md](w5d4.md) | Partial: local suites re-run 2026-12-03 (Python 751 passed and 140 skipped, .NET 214, web 121, e2e 48 of 48, eval 40 of 40) and security checklist with Pass, Fail and Not run per line; W5-X1 fixed, X3 X4 X8 X9 open; rollback, k6, gitleaks, dependency audit Gap |
| W5 D5 | Final demo | [w5d5.md](w5d5.md) | Partial: demo script, scorecard, handover, cost and failure answers refreshed 2026-12-03; video is the owner's; nothing hosted |

Supporting pages

| Page | What it holds |
|---|---|
| [OWNER-HANDOVER.md](OWNER-HANDOVER.md) | One checklist of everything only the owner can do, with commands and what Claude does next |
| [GO-LIVE.md](../GO-LIVE.md) | Ordered go-live checklist with exact steps, limits and a "what to send back" table (draft, nothing run live) |
| [w5-wiring.md](w5-wiring.md) | Local wiring script result and the defect log (D-1 to D-11, all fixed) |
| [w5-browser/README.md](w5-browser/README.md) | Browser pass in mock mode: axe, keyboard, 375 and 1280 px |
| [w5-browser-3.md](w5-browser-3.md) | Browser pass 3 in mock mode: sign-in, request access, admin access requests; axe, scroll, console, 375 and 1280 px |
| [w5d2-admin.md](w5d2-admin.md) | Admin API decisions and what is not proven |
| [w5d2-access-requests.md](w5d2-access-requests.md) | Request access: public form, admin approve and reject, threat tests (ADR-0075, proposed) |
| [threat-suite.md](threat-suite.md) | 30 named threats mapped to tests |
| [guardrail-tests.md](guardrail-tests.md) | The three hooks and their 100 tests |
| [pipeline-selftest.md](pipeline-selftest.md) | Ticket queue self-test |
| [LEARNING-MAP.md](LEARNING-MAP.md) | All 25 programme rows against Atlas |
