# Atlas: how much of the initial plan is done

Checked: 2026-12-10, read-only, on `origin/main` = `d0d6398` = tag `v0.5.1` (the local checkout `wave/showcase` at `f0216b4` has no content diff against it).
Plan that counts: `docs/plan/00-master-plan.md` (revision 2, 2026-11-27; "this file wins"). Detail from `docs/plan/01` to `05`.
Every status below was checked in the code or with a command, not only against the ticks in `TASKS.md`.

## Headline

| Measure | Result | How |
|---|---|---|
| Ticket-based (TASKS.md checkboxes) | **46 of 75 = 61.3%** | `grep -cE '^\s*- \[x\]' TASKS.md` = 46, `grep -cE '^\s*- \[ \]' TASKS.md` = 29 |
| Weighted scope (12 areas, strict) | **about 78% (77.6%)** | Table in section 3. Done = 1, Partial = 0.5, Not done = 0 |
| Unweighted scope (all 91 items, same scoring) | 69 of 91 = **75.8%** | Same table, not weighted |

Notes on the ticket figure:
- `TASKS.md` is out of date. Its "Last updated" line says 2026-12-04. UX-1 to UX-5 were shipped in v0.4.0 (`CHANGELOG.md`; `extension/` exists) but are still unticked. If you tick them, the count becomes 51 of 75 = 68.0%.
- `TASKS.md` does not list every plan ticket. The plan has about 100 (A-001 to A-101, and some are merged into B-0nn rows). So the ticket figure measures the queue, not the plan. The weighted figure is the honest one to show.

## 1. Live state (checked today)

| Check | Result |
|---|---|
| `curl https://atlas-d2ir.onrender.com/health/live` (Core API) | 200 |
| `curl https://atlas-d2ir.onrender.com/health/ready` | `{"status":"ok","db":"up","ai":"up"}` |
| `curl https://atlas-ai-vjt0.onrender.com/health/ready` (AI service) | `{"status":"ok","db":"ok"}` |
| `curl https://atlas-wheat-eta.vercel.app/` (web) | 200 |
| Latest CI on `main` (run 48541154613, push of PR #28) | All 8 jobs green: docs-check, hooks-test, web, ai, secrets (gitleaks), eval-gate, api, sonarcloud |
| PR #30 (main into develop01) CI | Red: 1 flaky web test (`audit.test.tsx`, loading state). The fix is commit `0a80434` on another branch, not on main yet |
| Repo | public, default branch `main` (the plan said `develop`) |
| Branch protection on `main` | none (`gh api .../branches/main/protection` = 404) |
| Dependabot alerts | turned off (`gh api .../dependabot/alerts` = 403 "disabled"). Dependabot version updates are on (`.github/dependabot.yml`, 4 ecosystems) |
| Gemini key on the AI service | not set (owner statement). Answers are extractive: the matching passage is quoted |

## 2. Scope table by area

Status words: **Done**, **Partial** (scored as 50%), **Not done**, **Changed** (built in a different form that still meets the plan's goal; scored as Done unless marked "reduced"). "Added" rows are outside the plan and are not scored.

### A. Ask your documents (weight 12)

| Planned (plan ref) | Status | Evidence |
|---|---|---|
| `POST /v1/ask`: answer with citation, or a clear "the documents do not say" (US-07/08, D-053) | Done | `ai/atlas_ai/service/ask.py`, `ai/tests/test_service_ask.py` |
| pgvector retrieval, department filter in SQL, HNSW, local bge-small embeddings (D-020, D-051) | Done | `ai/atlas_ai/service/store_pg.py`, `store_embed.py` (`BAAI/bge-small-en-v1.5`), `service/sql/001_ai_schema.sql` (HNSW index), `ai/tests/test_store_pg.py` |
| Extractive answer as the default path (D-050) | Done | `ask.py` ("llm if allowed, else extractive"), `service/main.py` |
| Gemini written answers in production (D-050, W5 D3) | **Partial** | Code done: `ai/atlas_ai/llm/gemini.py` (temperature 0, token limit, retry, circuit), `GeminiModel.from_env` in `service/main.py`. `GEMINI_API_KEY` is not set on Render, so production is extractive only |
| Passages treated as data, citations checked | Done | `ask.py` (sanitise, then verify), `service/injection.py` |
| "Helpful?" feedback, no text stored | Done | `POST /v1/feedback` in `service/app.py`; `web/src/api/real.ts` line 108 |
| Daily model-answer caps that survive a restart (D-037, A-098) | Done | `ai.daily_counters` table, `PgDailyCounter` in `store_pg.py` |
| Request log table `ai.request_log` with no question or answer text (D-021) | Partial | No text is stored (`service/logs.py`), but the log is kept in memory. There is no `ai.request_log` table |
| Admin AI stats: `GET /v1/admin/stats` and an `/admin` page with refusals by reason (D-034) | Not done | No route in `service/app.py`. This was item 1 of the plan's own cut order |

Area score: 7 of 9 = 77.8%

### B. Document management (weight 8)

| Planned | Status | Evidence |
|---|---|---|
| Upload txt, md, pdf or docx, 2 MB, admin only (D-003, US-04) | Changed (wider) | Any signed-in user can upload to their own department, limited to 5 a minute and 20 documents each. Flagged uploads stay hidden until an admin looks (v0.5.0, `CHANGELOG.md`; commit `7cbf5a1`). This goes against D-003 "admin only", which the plan chose to close document poisoning. The limits and the hide-when-flagged rule are the controls that replace it |
| Parse pdf and docx in a subprocess with time and memory limits (A-095) | Done | `service/extract.py` (`subprocess.run`, `python -I`, timeout), `_extract_worker.py` |
| Automatic flag on upload after Unicode normalising, plus manual admin flag and clear (D-006, A-094) | Done | `service/injection.py` (NFKC, `PATTERNS`), `PATCH /v1/documents/{id}` |
| Delete a document | Done | `DELETE /v1/documents/{doc_id}` |
| Passage view with the same department filter, 404 for others (A-096) | Done | `GET /v1/documents/{doc_id}` |
| Accessible upload (button, status, linked errors) (A-086) | Done | `web/src/pages/Documents.tsx`, `web/src/components/AttachPanel.tsx`, `web/src/test/a11y.test.tsx`, `documents.test.tsx` |
| Seed through the right door: core rows by SQL, documents through ingest (A-081) | Partial | `scripts/seed.py --check` and `scripts/seed-docs/` exist. The load into the database is not proven in the repo |

Area score: 6.5 of 7 = 92.9%

### C. Leave, approval and audit (weight 12)

| Planned | Status | Evidence |
|---|---|---|
| Leave types, balance and working days (US-14) | Done | `api/Atlas.Api/Endpoints/Endpoints.cs` (`/leave/types`, `/leave/balance`, `/leave/working-days`) |
| Create a request with `Idempotency-Key` and the pending-days rule (D-036, D-045) | Done | `LeaveRequestEndpoints.cs` lines 31 and 43, `api/Atlas.Tests/LeaveRequestTests.cs` |
| Cancel a pending request (D-061) | Done | `POST /leave/requests/{id}/cancel` |
| Approve and reject: the requester's manager only, never self; admin only when there is no manager; reject reason 5 to 500 characters (D-002, D-035, A-085) | Done | `LeaveRequestEndpoints.cs` lines 242 to 253, role-by-action matrix test (TASKS B-020/B-025) |
| Append-only audit log and an audit page | Done | Trigger `core.audit_log_append_only` in `Migrations/20261130091735_CoreAccessControl.cs`; `GET /api/v1/audit`; `web/src/pages/AuditLog.tsx` |
| Audit CSV export with formula escaping (A-097) | Not done | No CSV export exists (searched for `text/csv` and `csv` in the API and `AuditLog.tsx`) |
| Outbox row only for the decision notice (D-052) | Done | `Outbox` in `Data/AtlasDbContext.cs`, `Domain/Entities.cs`, used in `LeaveRequestEndpoints.cs` |

Area score: 6 of 7 = 85.7%

### D. Team calendar and MCP (weight 6)

| Planned | Status | Evidence |
|---|---|---|
| Read-only team calendar: own department, 31 days, approved leave only, 404 for other departments (US-18, A-035) | Done | `TeamCalendarEndpoints.cs` (`GET /api/v1/team/calendar`), `api/Atlas.Tests/TeamCalendarTests.cs`, `web/src/pages/TeamCalendar.tsx` |
| "Show pending" switch for managers (D-060) | Not done | Not in `TeamCalendar.tsx`. This was item 3 of the cut order |
| MCP stdio server with 3 read-only tools: `search_documents`, `check_leave_balance`, `list_team_calendar` (D-047, D-048) | Done | `ai/atlas_ai/mcp_server.py` lines 249, 268, 294; `ai/tests/test_mcp_server.py` (85 tests); `docs/mcp.md` |
| Claude Code calls the tools through `.mcp.json`, with a real call log | Partial | `.mcp.json` is an empty stub (`"mcpServers": {}`). The stdio call log `docs/evidence/w3d1/mcp-call-log.md` uses fakes |

Area score: 2.5 of 4 = 62.5%

### E. Agents (weight 8)

| Planned | Status | Evidence |
|---|---|---|
| Intent agent: the model fills `{intent}` and code calls the read-only tools, with a step limit and a time limit (D-043, W3 D2) | Partial | `ai/atlas_ai/agent/agent.py`, `ai/tests/test_agent.py` (90 tests). Fake model only; the real Gemini trace (B-016) is still open |
| 4-node leave-draft workflow: parse, validate, check_balance, propose, with retry, needs-input and resume (D-043, W3 D3) | Changed | A plain Python state machine, not LangGraph: `ai/atlas_ai/leave/workflow.py` (`NODES`, `max_node_runs = 8`, checkpoint resume). The behaviour the plan asked for is there |
| The draft pre-fills the form, the employee presses Send, `source = agent` (D-046) | Changed | Route `POST /v1/leave/draft`. A "Draft with AI" box on My requests (`web/src/components/DraftWithAi.tsx`, `web/src/pages/MyRequests.tsx`) instead of in the chat |
| The AI cannot create, approve or reject leave, with a CI test (D-044, D-097) | Done | `ai/tests/test_service_documents.py` lines 323 and 333; `ai/tests/test_leave_draft_route.py` line 109 |
| The leave reason never goes into a prompt (A-100) | Done | Test listed in TASKS B-021 (`test_leave_w3d3.py`, checked by mutation) |

Area score: 4.5 of 5 = 90%

### F. Sign-in, roles, invites and admin (weight 8)

| Planned | Status | Evidence |
|---|---|---|
| Both services check the Supabase JWT (JWKS); roles and departments come from the database (D-039) | Done | `api/Atlas.Api/Auth/Auth.cs`, `ai/atlas_ai/service/auth.py`, view `core.v_user_access` |
| Demo accounts with email and password for judges (D-096, A-084) | Partial | Password sign-in is built (`web/src/auth/client.ts`, `signInWithPassword`). Seeded demo accounts in production are not proven |
| Invite-only magic link, public sign-up off, `shouldCreateUser: false`, test that an uninvited email gets no user (A-093) | Partial | Magic link is built, but `signInWithOtp` does not pass `shouldCreateUser: false` (`client.ts` line 71). There is no live test against Supabase |
| Invite flow and People page (A-082, D-007) | Done | `AdminEndpoints.cs` (`/admin/invites`, `/admin/users`, `/invites/accept`), `web/src/pages/AdminUsers.tsx`, `AcceptInvite.tsx` |

Area score: 3 of 4 = 75%

### G. Product security (weight 10)

| Planned | Status | Evidence |
|---|---|---|
| 15 or more threat tests (A-027) | Done | 98 tagged threat tests (`docs/evidence/threat-suite.md`: pytest 45, xUnit 40, vitest 13) |
| Two runtime database roles, `v_user_access` view, RLS (D-020) | Done | `CoreAccessControl.cs` migration (`GRANT SELECT ON core.v_user_access TO atlas_ai`), `service/sql/002_ai_service_role.sql` |
| Department filter in the retrieval SQL | Done | `store_pg.py` (the access rule is in both the vector query and the keyword query) |
| Unicode normalising before screening (A-094) | Done | `service/injection.py` `normalise()` |
| Web CSP: `base-uri 'none'`, `connect-src` limited, `frame-ancestors 'none'` (D-062) | Done | `web/vercel.json` |
| Core rate limit, HSTS, CSP and body cap (W5-X4) | Done | `api/Atlas.Api/Http/Limits.cs`, `HttpLimitsTests.cs` |
| AI service CORS allows only the web origin (D-041) | Done | `service/app.py` line 512 |
| JWT tests: wrong key, expired token, another project's token (A-099) | Done | `api/Atlas.Tests`, `ai/tests/test_service_security.py` |
| No known vulnerable packages | Done | v0.5.1 raises `Microsoft.Bcl.Cryptography` to 10.0.16 (GHSA-jhxf-6qff-p2jg); the `security` workflow is green |

Area score: 9 of 9 = 100%

### H. Tests, evals and QA (weight 10)

| Planned | Status | Evidence |
|---|---|---|
| Test suites at the planned size (D-086: api 100 to 140, ai 150 to 200, web 30 to 50) | Done (more than planned) | CI on main: .NET 311 passed, AI 749 passed, web 221 passed (section 4) |
| Eval set of 40 cases by W3 D5 (D-080) | Done | `evals/cases/` (40 json files) |
| Eval set of 60 cases by W5 D3 | Partial | 20 more cases are written in `owner-install/eval-cases-new/` but not installed (owner-locked folder) |
| Fake-model eval gate in CI, zero tolerance (D-081) | Done | `ci.yml` job `eval-gate`: 40 of 40, `gate=PASS` |
| Real-model eval, 20 to 25 cases (D-082, D-084) | Not done | `evals-real.yml` has never run; there is no key |
| `baseline.json` and a red run of a broken branch (B-031) | Not done | No `evals/baseline.json`; no recorded red run |
| Playwright mocked suite in CI plus 2 real-stack journeys (D-085) | Partial | No Playwright suite in the repo or in CI. axe runs in vitest (`a11y.test.tsx`); hand browser passes are in `docs/evidence/w5-browser*` |
| One mutation run on the approval rule | Done | Six approval rules broken on a copy and each went red (`docs/evidence/w3d4.md`, `w4d4.md`) |
| 5 "evil changes" that turn CI red | Not done | No red-run links |
| Local end-to-end wiring script | Done | `scripts/e2e_local.py` (48 of 48 steps, TASKS "Wiring defects W6") |
| Accessibility pass: axe, keyboard, 375 and 1280 px | Done | `docs/evidence/w5-browser/README.md` (0 axe violations in 32 runs), `w5-browser-4/` screenshots |

Area score: 7 of 11 = 63.6%

### I. CI and repository rules (weight 6)

| Planned | Status | Evidence |
|---|---|---|
| 3 workflows: `ci.yml`, `security.yml`, `evals-real.yml` | Done | `.github/workflows/` |
| `ci.yml` also runs migrations and a daily keep-awake database query (D-022, D-090) | Not done | Neither job is in `ci.yml` |
| CodeQL (the repo is public) | Done | `security.yml` (`codeql-action@v4`) |
| Dependabot configuration | Done | `.github/dependabot.yml` (actions, pip, npm, nuget) |
| Branch protection with required checks (D-076) | Not done | 404 from the protection API (owner step) |
| gitleaks pre-commit hook turned on (`core.hooksPath`) | Partial | `.githooks/pre-commit` exists; the owner step A-009 is unticked. gitleaks also runs in CI (`secrets` job) |
| CODEOWNERS and a PR template | Done | `.github/CODEOWNERS`, `.github/pull_request_template.md` |
| Changes arrive as pull requests that the owner merges (D-073) | Done (changed form) | 10 PR merges on main, not the planned 5 wave PRs; 30 PRs in total |

Area score: 5.5 of 8 = 68.8%

### J. Production and operations (weight 8)

| Planned | Status | Evidence |
|---|---|---|
| Production on Supabase, Render and Vercel (M3) | Done | Live checks in section 1; v0.3.0 "Go-live" |
| `/health/live` and `/health/ready` on both services (D-033) | Done | `Endpoints.cs` lines 45 and 48; AI `service/app.py` |
| JSON logs with request ids | Done | `service/logs.py` (`REQUEST_LOG_FIELDS`) |
| Smoke test on production | Partial | `deploy/smoke.py` exists. No recorded run against production (GO-LIVE step 7 is the owner's) |
| Rollback drill | Not done | `docs/RUNBOOK.md` "Rollback drill" section, never run (`docs/evidence/INDEX.md`) |
| Backup and restore drill (A-087) | Not done | Only a `pg_dump` note in `RUNBOOK.md` line 101 |
| Spikes: Gemini quota, memory during a 2 MB ingest, cold start (A-007) | Not done | Owner ticket A-007 is open; no `docs/evidence/spikes.md` |
| Demo fallback kit: `wake.ps1`, `demo-local.ps1` (A-091) | Partial | Neither script exists. Mock mode (`npm run dev:mock`) is the only fallback |
| Cost and limits section in the runbook (A-090) | Done | `docs/RUNBOOK.md` line 75 |
| Retention rules in `ARCHITECTURE.md` (A-088) | Not done | Not found in `docs/ARCHITECTURE.md` |

Area score: 5 of 10 = 50%

### K. AI development process (weight 6)

| Planned | Status | Evidence |
|---|---|---|
| Root `CLAUDE.md` and an `AGENTS.md` pointer (D-070) | Done | repo root |
| Folder `CLAUDE.md` files, context docs and a path check | Done | `api/`, `ai/`, `web/`, `evals/CLAUDE.md`; `docs/context/`; `scripts/check-context.py` |
| 5 agents (D-071) | Done | `.claude/agents/` (architect, dev, qa-engineer, code-reviewer, security-reviewer) |
| 4 commands (D-072) | Done | `.claude/commands/` (verify, review-all, eval, release-check) |
| 3 tested hooks, owner-unlock rule, bypass mode turned off (D-075, D-098, A-101) | Done | `.claude/hooks/*.py`, `.claude/settings.json`; 100 hook tests pass in the CI `hooks-test` job |
| 5 skills: 2 own and 3 vendored with notices (D-042, A-003c) | Partial | 2 own skills drafted in `owner-install/claude-skills/`; no `.claude/skills/` folder; none vendored |
| AI failure log, updated on the day (C-08) | Partial | `docs/AI-DEVELOPMENT.md` section 5 has rows up to 2026-12-10, but sections 1, 3 and 7 still say (as of 2026-11-30) that the hooks and CI are not built |
| Ticket queue and worker pipeline | Done | `scripts/pipeline/`, `docs/PIPELINE.md`, `docs/evidence/pipeline-selftest.md` |
| With and without context experiment (W4 D2) | Done | `docs/evidence/w4d2/paired-run.md`, `context-comparison.md`, `token-count.md` |

Area score: 8 of 9 = 88.9%

### L. Docs, evidence and submission (weight 6)

| Planned | Status | Evidence |
|---|---|---|
| The 12-document set (D-013) | Done | README, SECURITY, PRODUCT, ARCHITECTURE, decisions/, API-CONTRACT, QA, EVALS, AI-DEVELOPMENT, DISCLOSURE, AI-USAGE-POLICY, RUNBOOK all exist |
| ADRs written from the decision table (D-012) | Done | 75 `ADR-*` files in `docs/decisions/` (TASKS says 74) |
| Contract files: `API-CONTRACT.md` plus 2 OpenAPI files (D-011) | Partial | `contracts/atlas-api.openapi.json` with a drift test; no `contracts/ai-service.openapi.json` |
| Daily evidence pages and `INDEX.md` (A-092) | Partial | Pages exist for every day, but they were last refreshed on 2026-12-03 and still say "nothing hosted" |
| LICENSE, THIRD-PARTY-NOTICES, DISCLOSURE (A-089) | Partial | `LICENSE` and `docs/DISCLOSURE.md` exist; `THIRD-PARTY-NOTICES.md` is missing |
| Proposal sent to the mentor and reviewed (B-032, A-057) | Partial | Draft `docs/PROPOSAL.md`; not sent (owner) |
| Video of 5 minutes or less (M5) | Done (10 Dec) | `Atlas-demo.mp4`, 4 min 4 s, recorded on the live site with a synthetic voice; see `docs/showcase/README.md` |
| Submission ZIP and `scripts/make-submission.ps1` | Not done | Script missing |

Area score: 5 of 8 = 62.5% (the demo video was added on 10 Dec, after the first count of 4 of 8)

### Added beyond the plan (not scored)

| Addition | Evidence |
|---|---|
| ChatGPT-style chat UI: sidebar with New chat and Recent chats, attach and ask in one box, light and dark | v0.5.0; `web/src/chat.tsx`, `web/src/pages/Ask.tsx`, `web/DESIGN.md`; commit `5e5e719` |
| Admin Setup page: company, departments, leave types, yearly allowance, holidays, with a checklist | `api/Atlas.Api/Endpoints/SetupEndpoints.cs` (10 routes), `web/src/pages/Setup.tsx`, `api/Atlas.Tests/SetupTests.cs` |
| Browser extension for Chrome and Edge (Manifest V3): ask from the popup, sign in through Supabase | `extension/` (`manifest.json`, `popup.js`, `lib.js`, `background.js`, 13 tests in `extension/test/`) |
| Any signed-in user can upload to their own department, with limits | v0.5.0; `7cbf5a1` |
| Public "Request access" form and an admin queue | `AccessRequestEndpoints.cs`, `web/src/pages/RequestAccess.tsx`, `AccessRequests.tsx`, ADR-0075 |
| Accept-invite page with the token in the URL fragment; optional SMTP invite email (off until configured) | `web/src/pages/AcceptInvite.tsx`, `api/Atlas.Api/Email/InviteEmail.cs` |
| `bootstrap-admin` command for the first real admin | `api/Atlas.Api/Data/AdminBootstrap.cs`, `AdminBootstrapTests.cs` |
| Versioning, changelog and release guide (7 tags) | `CHANGELOG.md`, `docs/RELEASING.md`, `git tag` |
| Role-aware menu; `can_decide` so only the deciding person sees Approve and Reject | v0.4.0 and v0.5.0 |
| Proxy forwarded headers option, readiness that checks the AI service | `Http/ProxyHeaders.cs`, `ReadinessTests.cs` |

## 3. Weighted score

| Area | Weight | Items | Score | Weighted |
|---|---|---|---|---|
| A. Ask your documents | 12 | 9 | 77.8% | 9.33 |
| B. Document management | 8 | 7 | 92.9% | 7.43 |
| C. Leave, approval, audit | 12 | 7 | 85.7% | 10.29 |
| D. Calendar and MCP | 6 | 4 | 62.5% | 3.75 |
| E. Agents | 8 | 5 | 90.0% | 7.20 |
| F. Sign-in, roles, admin | 8 | 4 | 75.0% | 6.00 |
| G. Product security | 10 | 9 | 100% | 10.00 |
| H. Tests, evals, QA | 10 | 11 | 63.6% | 6.36 |
| I. CI and repo rules | 6 | 8 | 68.8% | 4.13 |
| J. Production and operations | 8 | 10 | 50.0% | 4.00 |
| K. AI development process | 6 | 9 | 88.9% | 5.33 |
| L. Docs, evidence, submission | 6 | 8 | 62.5% | 3.75 |
| **Total** | **100** | **91** | | **77.6%** |

Why these weights: product features (A to F) get 54, because the plan's demo and its "never cut" list are about them. Security and testing (G, H) get 20, because the plan's zero-tolerance gate and threat tests are on the "never cut" list. Delivery and process (I to L) get 26.
How strict: Partial = 50%. Gemini in production is Partial. Owner-only gaps count against the score where they are plan scope (branch protection, video, drills). "Changed" counts as Done only where the plan's goal is still met (plain Python workflow, draft box on My requests, wider upload rule).
Sensitivity: if every Partial counted as 0, the total would fall to about 68% (67.9%).

Short version for a slide: **about three quarters of the planned scope is built and live (78% weighted, 76% by item count). The main gaps are the real-model work (Gemini answers and real-model evals), operations drills, the submission package, and owner-only repository settings.**

## 4. Numbers for the showcase

### Tests (latest green CI on `main`, run 48541154613, 2026-12-10)

| Part | Result | Source |
|---|---|---|
| Web (vitest, 19 files) | **221 passed** (221) | CI job `web` |
| AI service (`pytest ai/tests`) | **749 passed, 174 skipped** | CI job `ai`. A local run with a Postgres test database turns some skips into passes (777 passed, 146 skipped); the CI number is the one shown |
| Core API (.NET xUnit) | **311 passed, 21 skipped** (332 total) | CI job `api` (the skipped ones are Postgres-only tests) |
| Claude Code hooks | **100 passed** | CI job `hooks-test` |
| Eval gate (fake model) | **40 of 40 passed, gate=PASS** (access_control 3/3, answerable 5/5, follow_up 2/2, injection 15/15, leave 3/3, tool 2/2, unanswerable 10/10) | CI job `eval-gate` |
| Browser extension | 13 test cases (counted with grep in `extension/test/*.mjs`; not run in CI) | `extension/test/` |
| Tagged threat tests | 98 (pytest 45, xUnit 40, vitest 13), as of 2026-12-03 | `docs/evidence/threat-suite.md` |
| `ai/vector_lab` (reused code, not in CI) | 97 passed (2026-11-30) | TASKS.md |

Total in CI on main: 221 + 749 + 311 + 100 = **1,381 passing tests**, plus the 40-case eval gate.

### Size and history

| Item | Value | Command |
|---|---|---|
| Core API endpoints | **35** mapped routes (Endpoints 8 including 2 health, LeaveRequests 6, Admin 6, Setup 10, AccessRequests 4, TeamCalendar 1) | `grep -cE '\.Map(Get\|Post\|Put\|Patch\|Delete)\(' api/Atlas.Api/Endpoints/*.cs` |
| AI service endpoints | **10** (health x2, ask, leave/draft, documents x5, feedback) | `grep '@app\.(get\|post\|...)' ai/atlas_ai/service/app.py` |
| MCP tools | 3 read-only | `ai/atlas_ai/mcp_server.py` |
| Web pages | **12** page components (AcceptInvite, AccessRequests, AdminUsers, Approvals, Ask, AuditLog, Documents, MyRequests, RequestAccess, Setup, SignIn, TeamCalendar); 10 routes in `App.tsx` | `ls web/src/pages` |
| Commits on main | **212** (144 not counting merges) | `git rev-list --count origin/main`, `--no-merges` |
| Commits with a Claude co-author trailer | 136 | `git log origin/main --format='%(trailers:key=Co-Authored-By,valueonly)' \| grep -ci claude` |
| PRs | **10** PR merges on main (`git log --merges origin/main \| grep -c "Merge pull request"`); GitHub: 30 PRs in total, 11 merged (10 into main, 1 into develop01), 18 open, 1 closed (`gh pr list --state all`) |
| Tags | 7: v0.1.0 (2 Dec), v0.2.0 (8 Dec), v0.3.0 (9 Dec, go-live), v0.4.0, v0.4.1, v0.5.0, v0.5.1 (all 10 Dec) | `git tag` |
| ADRs | 75 | `ls docs/decisions \| grep -c ADR` |
| Eval cases | 40 (plus 20 drafted) | `evals/cases/` |
| Tracked files | 716 | `git ls-files \| wc -l` |
| Timeline | Plan written 2026-11-27. First commit 2026-11-30 11:00 (+0530), last on main 2026-12-10 17:30. **11 calendar days, 9 days with commits** (commits per day: 30 Nov 67, 1 Dec 38, 2 Dec 12, 3 Dec 17, 4 Dec 33, 7 Dec 16, 8 Dec 6, 9 Dec 5, 10 Dec 18). The plan expected 16 working days | `git log --format=%ad --date=short` |

### Lines (rough; lock files, EF migrations and snapshots, images and .pyc left out)

| Part | Production code | Tests | All tracked text in the folder |
|---|---|---|---|
| `api/` (.NET, C#) | 3,448 | 4,725 | 9,967 |
| `ai/atlas_ai` (Python service) | 3,907 | 6,350 (`ai/tests`) | 13,444 for all of `ai/`, including the reused `vector_lab` with 2,689 lines |
| `web/src` (TS, TSX, CSS) | 7,453 | 2,586 | 10,279 |
| `extension/` | 760 (js, mjs, html, css, json; tests included) | | 824 |
| `evals/` | 670 lines of Python | | 2,467 (cases included) |
| `scripts/` | 1,884 lines of Python | | 2,118 |
| `docs/` | | | 14,308 (171 files, the plan included) |
| `.claude/` (agents, commands, hooks, hook tests) | | | 1,146 |
| `contracts/` (OpenAPI) | | | 3,146 |

Command: `git ls-files <folder> | grep -vE 'lock\|Designer.cs\|ModelSnapshot.cs\|images' | xargs cat | wc -l` (for the code-only figures, a regex on extensions; migrations excluded).

## 5. Not done, top items (product and engineering)

1. **Written (generative) answers in production**: the Gemini code is built, but no key is set, so production quotes passages. There is no real-model eval either (W5 D3, D-082, A-007).
2. **Operations drills**: no rollback drill, no backup and restore drill, no recorded production smoke run, no cold-start or memory spike numbers (A-087, A-007, GO-LIVE step 7).
3. **Submission package**: no ZIP or `make-submission.ps1`, no `THIRD-PARTY-NOTICES.md`; the evidence pages are stale (from 2026-12-03, before go-live).
4. **QA gaps from the plan**: no Playwright suite in CI, no "5 evil changes" red runs, no `baseline.json` or red run of the gate, and 40 eval cases instead of 60.
5. **Admin AI stats page and audit CSV export** (`/v1/admin/stats`, A-097), plus the calendar "Show pending" switch. Two of these are items 1 and 3 of the plan's own cut order.

Also open: the 5 skills (only 2 drafts), `.mcp.json` is empty, `ai.request_log` is in memory only, no retention rules, no migration or keep-awake CI job, `shouldCreateUser: false` is missing, and `TASKS.md` and the top of `AI-DEVELOPMENT.md` are out of date.

## 6. Owner-only steps not done (listed separately)

| Step | Where it is recorded |
|---|---|
| Set `GEMINI_API_KEY` (and `GEMINI_MODEL`) on the Atlas-Ai Render service | TASKS UX-6 |
| Turn on Dependabot alerts (the API answers "disabled") | GitHub settings |
| Branch protection on `main` (and `develop`) with required checks | D-076; TASKS A-100 |
| A-001 decisions (deadline, evaluator, hours) | TASKS |
| A-002b free space on C:; A-010 native Postgres | TASKS |
| A-009 install gitleaks and run `git config core.hooksPath .githooks` | TASKS |
| A-007 spikes with real keys (Gemini quota, memory, cold start) | TASKS |
| A-102 live hook check (5 steps) | `docs/evidence/guardrail-tests.md` |
| Z-INSTALL-OWNER: copy the CI drafts, 2 skills and 20 eval cases from `owner-install/`; run the red gate | TASKS; `owner-install/README.md` |
| Owner-locked fixes: Python hygiene CI step, reviewer agents' tool lists, `baseline.json` | `docs/evidence/owner-needed-changes.md` |
| Send the proposal to the mentor and get a review (B-032, A-057) | TASKS |
| Production smoke and rollback (GO-LIVE step 7) | `docs/GO-LIVE.md`, `docs/evidence/w5d5.md` |
| SMTP settings for invite email (optional) | `docs/GO-LIVE.md` line 37 |
| `SONAR_TOKEN` (the sonarcloud job ran 3 s, probably skipped; not checked) | `ci.yml` |
| Merge the flaky-test fix (`0a80434`) and PR #30 to make develop01 green | CI run 48541873149 |

## 7. End-to-end flows (for the architecture diagrams)

| Flow | Path | Main files |
|---|---|---|
| Sign in (password or magic link) and wake both services | Web, then Supabase Auth, then `GET /api/v1/me` (Core). At sign-in the web calls `/health/ready` (Core) and `/health/live` (AI) in parallel | `web/src/auth/client.ts`, `web/src/pages/SignIn.tsx`, `web/src/api/real.ts` line 133, `api/Atlas.Api/Auth/Auth.cs`, `Endpoints.cs` (`/me`) |
| Request access (public) and admin approval | Public form, then `POST /api/v1/access-requests` (anonymous); the admin approves or rejects, which creates an invite | `web/src/pages/RequestAccess.tsx`, `AccessRequests.tsx`, `api/Atlas.Api/Endpoints/AccessRequestEndpoints.cs` |
| Invite and accept | Admin `POST /api/v1/admin/invites`, then a link `/accept-invite#token=…` (copied, or SMTP if configured); the person signs in, then `POST /api/v1/invites/accept` | `AdminEndpoints.cs`, `Email/InviteEmail.cs`, `web/src/pages/AdminUsers.tsx`, `AcceptInvite.tsx`, `Data/AdminBootstrap.cs` (first admin) |
| Upload a document | Web, then AI `POST /v1/documents` (2 MB); parse in a subprocess; NFKC normalise, then the injection scan (auto-flag); chunk; embed with bge-small; Postgres `ai.documents` and `ai.chunks` (pgvector HNSW); department set from the DB | `web/src/pages/Documents.tsx`, `components/AttachPanel.tsx`, `ai/atlas_ai/service/app.py`, `extract.py`, `_extract_worker.py`, `injection.py`, `chunking.py`, `store_embed.py`, `store_pg.py`, `sql/001_ai_schema.sql` |
| Ask with citations | Web chat, then AI `POST /v1/ask`; JWT checked; access read from `core.v_user_access`; hybrid retrieval with the department filter in SQL (vector plus keyword, RRF); evidence gate; extractive answer (or Gemini when a key and the daily cap allow); citation check; refusal when there is no evidence. The ask path never calls Core | `web/src/pages/Ask.tsx`, `web/src/chat.tsx`, `service/ask.py`, `service/auth.py`, `service/core_access.py`, `store_pg.py`, `llm/gemini.py`, `limits.py`, `logs.py`; feedback `POST /v1/feedback` |
| Leave request | Web form, then Core `POST /api/v1/leave/requests` (Idempotency-Key, pending-days rule, `source` web or agent); balance and working-days preview | `web/src/pages/MyRequests.tsx`, `LeaveRequestEndpoints.cs`, `Endpoints.cs` (`/leave/balance`, `/leave/working-days`), `Domain/Entities.cs` |
| Leave-draft agent (AI proposes, a human sends) | "Draft with AI" box, then AI `POST /v1/leave/draft`; 4 fixed nodes parse, validate, check_balance (Core GET with the user's token), propose; the form is pre-filled; the employee presses Send (normal Core create). There is no create or approve route in `ai/` | `web/src/components/DraftWithAi.tsx`, `ai/atlas_ai/leave/workflow.py`, `leave/http_core.py`, `leave/rule_model.py`, `leave/checkpoint.py`, `ai/tests/test_leave_draft_route.py` |
| Approval | Manager or admin opens Approvals, then `POST /leave/requests/{id}/approve` or `/reject` (manager only, never self; admin only when there is no manager; reason 5 to 500 characters); audit row and outbox row | `web/src/pages/Approvals.tsx`, `LeaveRequestEndpoints.cs` (lines 242 to 253), `Data/AtlasDbContext.cs` (Outbox) |
| Team calendar | `GET /api/v1/team/calendar`: approved leave in the caller's departments, up to 31 days, no leave type or reason | `TeamCalendarEndpoints.cs`, `web/src/pages/TeamCalendar.tsx`, `TeamCalendarTests.cs` |
| Admin setup | Admin `/admin/setup`, then `GET /api/v1/admin/setup`, `PATCH /org`, departments, leave types, holidays, allowance, `PUT /users/{id}/balances` | `SetupEndpoints.cs`, `web/src/pages/Setup.tsx` |
| Audit | Every decision and admin action writes to `core.audit_log` (append-only trigger); the admin reads `GET /api/v1/audit` | `Migrations/20261130091735_CoreAccessControl.cs`, `Endpoints.cs` (`/audit`), `web/src/pages/AuditLog.tsx` |
| MCP calendar tool (Claude Code, local stdio) | `atlas_ai.mcp_server` with `search_documents`, `check_leave_balance` and `list_team_calendar`; read-only annotations; calls Core GETs with the caller's token; refused when `ATLAS_ENV=production` | `ai/atlas_ai/mcp_server.py`, `docs/mcp.md`, `ai/tests/test_mcp_server.py`, `.mcp.json` (empty stub) |
| Evals | `python evals/run_evals.py --fake-model` in CI (the gate; zero tolerance on injection, leaks and forbidden tools); `--real-model` in the manual `evals-real.yml` (never run) | `evals/run_evals.py`, `evals/cases/`, `evals/thresholds.json`, `.github/workflows/ci.yml` (`eval-gate`), `evals-real.yml` |
| Browser extension | Popup, then Supabase password sign-in (token in `chrome.storage.session`), then AI `POST /v1/ask`; shows the answer and sources | `extension/popup.js`, `extension/lib.js`, `extension/background.js`, `extension/manifest.json` |
| Dev guardrails (AI process) | Claude Code PreToolUse hooks: block-secrets and protect-files on Write and Edit, guard-bash on Bash and PowerShell; deny rules; CI runs the hook tests | `.claude/settings.json`, `.claude/hooks/`, `.github/workflows/ci.yml` (`hooks-test`) |

Hosting: web on Vercel (`atlas-wheat-eta.vercel.app`, CSP in `web/vercel.json`); Core API (`atlas-d2ir.onrender.com`) and AI service (`atlas-ai-vjt0.onrender.com`) on Render free; Supabase Postgres with pgvector and Supabase Auth. Deploy files: `api/Dockerfile`, `ai/Dockerfile`, `deploy/render.yaml`.
