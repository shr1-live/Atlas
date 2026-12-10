# Atlas master plan (start here)

Date: 2026-11-27 (revision 2, after the independent review). Status: plan only. **No Atlas repository exists yet.**

This is the single entry point for the Atlas plan. Read this file first. Open the other files only for detail:

| File | Detail it holds |
|---|---|
| [01-product-and-scoring.md](01-product-and-scoring.md) | User stories US-01 to US-22, scope, cut order, scoring map, demo script |
| [02-architecture-and-security.md](02-architecture-and-security.md) | Services, database, full API contract, AI design, threat model, ADRs, free-tier facts |
| [03-ui-ux-design.md](03-ui-ux-design.md) | Screens, copy, design tokens, accessibility, Playwright list, token storage |
| [04-ai-dev-setup-and-governance.md](04-ai-dev-setup-and-governance.md) | CLAUDE.md, hooks, agents, skills, commands, docs set, CI, branch protection |
| [05-delivery-and-qa.md](05-delivery-and-qa.md) | Tickets A-001 to A-077, waves, test strategy, environments, risk register, daily rhythm |
| [06-independent-review.md](06-independent-review.md) | Skeptical review of parts 01 to 05; its 10 changes are applied in this revision |

Background: [../CAPSTONE-STATUS-REPORT.md](../CAPSTONE-STATUS-REPORT.md).

**How to use this file when the files disagree:** this file wins. Section 2 lists every conflict and the choice made. Section 3 is the decision table. When the build starts, the decisions marked "locked" become ADRs, and the five plan files are updated to match (ticket A-080). Where parts 02 and 04 describe more than this file keeps (delegation tokens, 10 agents, 7 workflows, 24 docs), **this file's smaller scope wins**.

Rules for this file: no invented facts. Where I could not decide, the row says **OWNER-TO-CONFIRM**. Hours and test counts are estimates, not measurements. "UNVERIFIED" means nobody has checked it; "review CHECKED" means the reviewer in part 06 checked it on the web on 2026-11-27 and I did not re-check it.

---

## 0. Changes after independent review

Review = [06-independent-review.md](06-independent-review.md). Its section 6 ranks 10 changes; the coordinator's list below maps to them. "R6-n" means review section 6, item n.

| # | Change | Old | New | Decisions changed |
|---|---|---|---|---|
| 1 | **One leave path: the form** (R6-6) | Agent run with LangGraph interrupt, `proposal_hash`, `/confirm`, internal create route; MCP had a gated `submit_leave_request`; HTTP MCP | 4-node LangGraph graph (parse, validate, check balance, propose), no interrupt, no checkpointer. Proposal pre-fills `/leave/new`; the employee presses **Send** (normal Core create); the **manager approves** in Core. MCP: stdio only, 3 read tools, no write tool | D-043, D-044, D-045, D-046, D-047, D-048, D-020, D-022 |
| 2 | **Drop the ES256 delegation stack** (R6-5) | ES256 delegation JWT, `jti` cache, service key, key-rotation runbook | Both services verify the **Supabase JWT** themselves (JWKS). Identity and departments come from the server (DB), never from the request. The AI service never writes to Core and has no approve route; its Core client is a fixed list of 3 GET routes. Department filter in SQL, append-only audit, zero-tolerance eval gate kept | D-039, D-041, new D-097 |
| 3 | **No chained cold start** (R6-5, review 4) | Browser -> Core -> AI; two sleeps one after the other | Browser calls each service directly (Core for leave, AI for ask and documents). The web wakes both at sign-in, in parallel. The ask path never calls Core. One-container fallback only if the Sprint 0 memory spike allows (UNVERIFIED) | D-041, D-091, new D-097 |
| 4 | **Sign-in that judges can use** (R6-4) | Magic link for everyone, incl. judges | Seeded demo accounts with **email + password** for judges and the demo. Real users: **invite-only** magic link, public sign-up off. Supabase's built-in email is about 2 per hour and team-only (review CHECKED), so real invites need **custom SMTP** (OWNER-TO-CONFIRM) | new D-096, A-084, A-093 |
| 5 | **Plan for a tiny Gemini quota** (R6-7) | Gemini as the main path; 80-case real-model eval; weekly scheduled real eval; 150 asks per user per day | **Extractive answer is the honest default**; Gemini is an upgrade when quota is left. Real-model eval = 20 to 25 cases, manual, spread over days. CI eval uses the fake model. Caps are set from the quota measured in Sprint 0 and stored in Postgres | D-037, D-050, D-080, D-082, D-084 |
| 6 | **Smaller AI setup, override hole closed** (R6-8, review 5.10) | 12 agents, 12 skills, 9 commands, 6 hooks, ~24 docs, 8 workflows; `ATLAS_OWNER_OVERRIDE` env variable | 5 agents, 5 skills, 4 commands, 3 tested hooks, 12 docs, 3 workflows. The override variable is gone: `guard-bash` blocks any command that names it, and unlocking protected files needs an owner-made file **outside the repo** that Claude is denied from writing | D-013, D-042, D-070 to D-072, D-075, new D-098 |
| 7 | **Honest hours** (R6-9, review 1.1) | 80.5 h (about 93 h with reserve), later about 90 h | **85 / 100 / 128 h** Claude (low / likely / high) with scope per number and a cut order (section 6.2). Owner **22 / 30 / 40 h**. 16 days only fit the low case | D-093, D-094, new D-099 |
| 8 | **Security gaps as tickets** (R6-10, review 5) | Not planned | A-093 to A-101 (section 6.1) | new tickets |
| 9 | **SonarCloud and settings key corrected** (review 4) | "Sonar is free only for public repos"; `disableBypassPermissionsMode` at the top level | Sonar's free plan covers **private** projects up to its line limit (review CHECKED, 50k lines; I did not re-check: UNVERIFIED until signup). Sonar is **not** a reason to go public and is a **non-required** check. Key goes inside `permissions`: `permissions.disableBypassPermissionsMode` | D-077, D-075, D-083 |
| 10 | **Honest audit score** (review 2.3) | "about 4.2 to 4.35" | **3.6 to 4.0** if the reduced scope is built and kept current; 3.0 to 3.4 if the full scope is attempted and half-finished. Checked by running the audit prompt at the end of each week | section 1 |

Also taken from the review: no staging hosting (local stack = non-production, one hosted production); no k6 or Schemathesis (one timed curl loop instead); one mutation run on the approval rule only; email notice = outbox row only; Node 22 instead of 20; pin `vector-lab` requirements and drop the full `langchain` package; a 20-second "AI failure caught and what changed" shot in the demo; `repo-settings.yml` removed (owner saves a screenshot and `gh api` output instead).

---

## 1. One-page summary

### What Atlas is
Atlas lets a team ask questions about its own documents (txt, md, pdf, docx). It answers with a citation, or it says clearly "the documents do not say". Atlas also does **one real action with a human in control**: an employee asks for leave (by the form, or by a sentence in the chat that pre-fills the form), a manager approves or rejects it, and approved leave shows on a team calendar. The AI can draft a leave request. It can never send or approve one. All data is synthetic (invented company, people and policies).

### Stack
| Part | Choice |
|---|---|
| Web | React 18 + Vite + TypeScript |
| Core API | .NET (ASP.NET Core), **kept thin**: users, roles, leave, approval, calendar, audit. EF Core migrations |
| AI service | Python 3.12 (FastAPI, LangGraph for one 4-node graph, MCP SDK stdio). Starts from `vector-lab`; requirements pinned; only `langchain-text-splitters`, not the full `langchain` |
| Database | Supabase Postgres + pgvector. One database, two schemas (`core`, `ai`), two runtime roles |
| Sign-in | Supabase Auth. Demo accounts: email + password. Real users: invite-only magic link. Roles and departments come from Atlas tables, not from the token |
| Model | **Extractive answer by default**; Gemini free tier as an upgrade when daily quota is left. Model id from an environment setting |
| Embeddings | Local `bge-small-en-v1.5` (384) with fastembed. Fallback: Gemini embeddings |
| Quality | GitHub Actions (3 workflows), gitleaks, CodeQL (if the repo is public), SonarCloud (non-required), Dependabot |
| Node | 22 |

### Hosting
Web on Vercel (Hobby). Core API and AI service on Render free (each sleeps after 15 minutes idle; the web wakes both **at the same time** at sign-in). Database on Supabase free (pauses after about 7 days with no activity). **No hosted staging**: the local stack is non-production. Production is hosted from W4 D5.

### Schedule
| Item | Plan |
|---|---|
| Days | Sprint 0 + 15 programme days (W3 D1 to W5 D5) = **16 working days** |
| Claude hours | **85 h low / 100 h likely / 128 h high** (section 6.2). At 5 to 6 h per day, 16 days give 80 to 96 h, so **only the low case fits 16 days**. The likely case needs 17 to 20 days, or the cut order from day 1 |
| Owner hours | **22 h low / 30 h likely / 40 h high** (merges, accounts, keys, recordings, mentor) |
| Pull requests | 5 wave PRs (PR-A to PR-E). The owner merges every one |
| Releases | Production at W4 D5 (first deploy and rollback drill). Hardened at W5 D4. Video and ZIP at W5 D5 |
| Deadline | **OWNER-TO-CONFIRM (blocker for the scoring strategy).** The guide says 30 October 2026; today is 27 November 2026. Until the mentor answers, build for the programme capstone |

### Target score
- Company AI audit: **3.6 to 4.0 of 5** if the reduced scope in this file is built and kept current. **3.0 to 3.4** if the full scope of parts 02 and 04 is attempted and half-finished, because files named in `CLAUDE.md` that do not work count as missing evidence. The old "4.35" from doc 04 was a self-score of files that do not exist; it is withdrawn. Checked by running the audit prompt on the repo at the end of each week.
- Hackathon: no number. The aim is all MUST stories done, deployed, with evidence for every criterion (doc 01 section 4). The guide's weights apply only if the evaluator confirms them (owner item 1).

### The 5 biggest risks
1. **Deadline and evaluator unknown.** If the real deadline is under 16 working days, the cut order starts on day 1.
2. **Gemini free quota may be about 20 requests per day** (review CHECKED from public reports; Google does not publish exact numbers). Mitigated by extractive default and a measured cap.
3. **Sign-in for judges.** Supabase built-in email is about 2 per hour and team-only (review CHECKED). Mitigated by seeded password accounts.
4. **Scope versus hours.** Likely 100 h against 80 to 96 h of capacity. Mitigated by the cut order in section 6.2.
5. **AI service may not fit in 512 MB** on Render free (FastAPI, LangGraph, fastembed/ONNX, pdf and docx parsers). Measured in the Sprint 0 spike; fallback: Gemini embeddings instead of the local model.

---

## 2. Contradictions found between the five documents

I found **54 contradictions** (62 with the smaller ones in the note after 2.6). Each row says what each file claims, what I chose, and why. "Doc 0x" means the file number. The decision ID points to section 3. Rows marked **[review]** were changed in revision 2; section 2.7 says which review point changed them.

### 2.1 Names, folders and files

| # | Topic | Claim A | Claim B (and C) | Chosen | Why | Decision |
|---|---|---|---|---|---|---|
| C-01 | Repo folders | Doc 02: `api-dotnet/`, `ai-python/` ("already decided") | Doc 01, 04, 05 and the status report: `api/`, `ai/` | `api/`, `ai/` | Four sources against one. Shorter paths | D-010 |
| C-02 | Notebooks folder | Doc 02 and 05: `notebooks/` in the repo | Doc 01, 04 layouts: no `notebooks/` | Keep `notebooks/` | Doc 05 daily rhythm needs it | D-010 |
| C-03 | Contract files | Doc 04: `docs/API-CONTRACT.md` + `docs/openapi.json` | Doc 05: `contracts/atlas-api.openapi.json` + `contracts/ai-service.openapi.json` | Both: `docs/API-CONTRACT.md` (words) + two OpenAPI files in `contracts/` | Two services, both called by the web, need two files | D-011 |
| C-04 | Decisions docs | Doc 01, 05: `docs/DECISIONS.md` | Doc 02: `docs/adr/ADR-0NN-*.md`. Doc 04: `docs/decisions/ADR-NNNN-*.md` + index | `docs/decisions/ADR-NNNN-<slug>.md` + `docs/decisions/README.md` index | "DECISIONS.md" in docs 01 and 05 means this index | D-012 |
| C-05 | ADR numbers | Doc 02: ADR-001 to ADR-016 | Doc 04: ADR 0001 to 0008 | One series, written from section 3 of this file (merged where they repeat; ADRs for cut items are not written) | One list, no clash | D-012 |
| C-06 | Security doc | Doc 01, 05: `docs/SECURITY.md` | Doc 04: root `SECURITY.md` | Root `SECURITY.md` | GitHub reads it from the root | D-013 |
| C-07 | Policy doc | Doc 01: `docs/AI-POLICY.md` | Doc 04, 05: `docs/AI-USAGE-POLICY.md` | `docs/AI-USAGE-POLICY.md` | Two against one | D-013 |
| C-08 | AI failures log | Doc 01: separate `docs/AI-FAILURES.md` | Doc 04, 05, status report: a table inside `docs/AI-DEVELOPMENT.md` | Inside `AI-DEVELOPMENT.md` | Three against one | D-013 |
| C-09 | MCP doc **[review]** | Doc 04: `docs/MCP.md` | Doc 05: `docs/mcp.md` | No separate file: an "MCP" section in `docs/ARCHITECTURE.md` | 12-doc limit (review R6-8) | D-013 |
| C-10 | MCP server file | Doc 01: `ai/mcp_server.py`. Doc 02: `ai-python/atlas_ai/mcp_server.py` | Doc 04: `ai/atlas_ai/mcp_server.py`. Doc 05: `ai/mcp_server/` | `ai/atlas_ai/mcp_server.py` | Fits the package layout; `.mcp.json` runs `-m atlas_ai.mcp_server` | D-014 |
| C-11 | Prompt files | Doc 02: `ai-python/prompts/answer_v1.txt` | Doc 04: `ai/atlas_ai/prompts/vN/*.md` | `ai/atlas_ai/prompts/<purpose>_vN.md` | Inside the package; versioned; never edited in place | D-015 |
| C-12 | Eval runner and files | Doc 04: `evals/run_evals.py`, `evals/baseline.json` | Doc 05: `evals/run.py`, `evals/cases/`, `evals/results/` | `evals/run_evals.py`, `evals/cases/`, `evals/results/`, `evals/baseline.json` | Doc 04's names for the runner; doc 05's folders | D-016 |
| C-13 | Database table names | Doc 02: `users`, `departments`, `user_departments`, `holidays` | Doc 05 A-010: `people`, `teams`, `public_holidays` | Doc 02 names | Doc 02 has the full data model | D-020 |
| C-14 | Log table | Doc 02: `ai.request_log` (user id, no text) | Doc 04: `ai_call_log` (user id hash, per model call) | One table `ai.request_log`; one row per model call, or per request when no model is called; column `purpose`; plain user uuid, never email | One table; doc 02 lists the columns | D-021 |
| C-15 | Atlas skill name | Doc 01, 05: `add-safe-tool` | Doc 04 and review: `add-mcp-tool-safely` | `add-safe-tool` | Docs 01 and 05 and ticket A-042 use it; the review's 5-skill set is kept, only the name differs | D-042 |

### 2.2 Roles and permissions

| # | Topic | Claim A | Claim B (and C) | Chosen | Why | Decision |
|---|---|---|---|---|---|---|
| C-16 | Role names | Doc 02: `employee`, `manager`, `hr_admin` | Doc 01, 03, 05: `employee`, `manager`, `admin` | `employee`, `manager`, `admin` | Three against one. The admin's rights follow doc 02's `hr_admin` table | D-001 |
| C-17 | Who approves leave | Doc 02: only the requester's manager | Doc 03: admin approves all teams. Doc 05: admin sees but cannot approve | Manager of the requester only, never self. Admin approves **only** when the requester has no manager. **OWNER-TO-CONFIRM** | One human gate per request; fills the "manager with no manager" gap | D-002 |
| C-18 | Who uploads documents | Doc 01 (US-04), 05 (A-060): admin only | Doc 02, 03: any user, into their own departments, may set `visibility = org` | Admin only | Matches the stories and the demo. Closes the document-poisoning path (review 5.2) | D-003 |
| C-19 | Manager scope | Doc 02: direct reports through `manager_id` | Doc 01, 03, 05: "own team" | Direct reports through `manager_id`; a "team" is a department | One rule in the data | D-004 |
| C-20 | Not allowed: 403 or 404 | Doc 01 US-18 AC3 and doc 03: 403 | Doc 02 and doc 04: 404 for things you may not see; 403 for role actions | Doc 02 rule. Other department calendar: 404. Approving another team's request: 403 `not_your_report` | No existence leak | D-005 |
| C-21 | Flagging documents | Doc 01 US-06: admin flags by hand | Doc 02: the upload screen flags; HR only clears | Both: automatic flag on upload + admin flag or clear by hand (audited) | Keeps US-06 and doc 02's screen | D-006 |
| C-22 | Invite users | Doc 01 US-03 and doc 03 People page: invite | Doc 02: no invite endpoint | Add `POST /api/v1/users/invite` (admin) | US-03 is a MUST story | D-007 |

### 2.3 API, errors and limits

| # | Topic | Claim A | Claim B (and C) | Chosen | Why | Decision |
|---|---|---|---|---|---|---|
| C-23 | Upload size | Doc 01: 5 MB | Doc 02, 03, 05: 2 MB | **2 MB** (request body cap 3 MB) | Three against one; 0.1 CPU, 512 MB RAM | D-030 |
| C-24 | Wrong file type status | Doc 01 US-04 AC2: 400 | Doc 02: 415 `unsupported_type` | 415 | Doc 02 has the full error table | D-031 |
| C-25 | Not enough balance | Doc 01 US-13 AC1: 400 | Doc 02: 422 `insufficient_balance` | Doc 02 codes | Same reason | D-031 |
| C-26 | Error body | Doc 02: `{error:{code,message,request_id,details}}` | Doc 04: ProblemDetails | Doc 02 shape in both services | Already tested in `vector-lab`; web switches on `code` | D-032 |
| C-27 | Health routes | Doc 01, 03, 04: `/health` | Doc 02: `/health/live` + `/health/ready`. Doc 05: `/health` + `/ready` | `/health/live` and `/health/ready` on both services | Render uses `live`, so a Gemini outage never restarts the service | D-033 |
| C-28 | Endpoint paths | Doc 02: `/api/v1/leave/...`, `/api/v1/calendar` | Doc 05: `/me/leave-balance`, `/leave-requests`, `/teams/me/calendar` | Doc 02 paths, minus the routes cut in revision 2 (section 4.3) | Doc 02 is the full contract | D-034 |
| C-29 | Calendar range | Doc 02: 92 days (public), 31 days (tool) | Doc 05: 62 days | Doc 02 values | A quarter view fits 92 | D-034 |
| C-30 | Admin stats **[review]** | Doc 02: `GET /api/v1/admin/ai-stats` (Core) | Doc 04: `GET /api/admin/ai-usage` | `GET /v1/admin/stats` on the **AI service** (admin only, role read from the DB); page `/admin` | The data lives in `ai`; the web now calls the AI service directly (review R6-5) | D-034 |
| C-31 | Reject reason length | Doc 02: 1 to 500 characters | Doc 03: at least 5 | 5 to 500 | Both rules hold | D-035 |
| C-32 | Repeat with same key, other body | Doc 02: repeat returns the first response | Doc 05: different body gives 409 | Same body: first response. Different body: 409 | Both hold | D-036 |

### 2.4 AI design

| # | Topic | Claim A | Claim B (and C) | Chosen | Why | Decision |
|---|---|---|---|---|---|---|
| C-33 | Gemini timeout and retries | Doc 01, 05: 15 s, 2 retries | Doc 02: 8 s, 1 retry on 5xx, 429 opens a circuit. Doc 04: 10 s / 30 s / 2 retries | 8 s per call, 1 retry on 5xx, 429 opens the circuit, then extractive. 30 s is the whole-request limit in the web | Free-tier limits; doc 03's "still working at 8 s" matches | D-040 |
| C-34 | How the AI service knows the user **[review]** | Doc 05 A-010: the AI service passes the user's token on | Doc 02: ES256 delegation JWT from Core + service key | **Both services verify the Supabase JWT (JWKS) themselves.** The AI service reads role and departments from one read-only view; it calls Core only for 3 GET routes, with the user's own token. No delegation JWT, `jti` or service key | Review R6-2/R6-5: one person must build and explain it; the safety comes from "no AI write or approve route" + SQL department filter, not from extra token types. Accepted risk in an ADR (D-097) | D-039, D-097 |
| C-35 | Who picks the tools **[review]** | Doc 05 A-016/17: the model picks a tool | Doc 02 ADR-010: the model never picks a tool | **The model never picks a tool.** W3 D2 agent: the model fills a typed intent (`balance`, `policy`, `both`); code calls the matching read-only tools. Leave graph: fixed edges; the model only fills a typed form. `/ask` has no tools | Review R6-6. Still meets W3 D2 ("an agent that uses two tools") with a safety argument | D-043 |
| C-36 | Step limits **[review]** | Doc 05: 6 steps and 30 s | Doc 02: 8 node runs, 2 "needs input" rounds | Intent agent: 6 steps, 30 s. Leave graph: 4 nodes, at most 8 node runs, 1 "needs input" round, 30 s | No pause and resume, so no 30-minute wait | D-043 |
| C-37 | Human gate inside the workflow **[review]** | Doc 05 A-021 and M2: the graph pauses for "human approval" | Doc 02: the graph pauses for the employee's confirm (interrupt) | **No pause inside the graph.** Gate 1 = the employee presses Send on the pre-filled form. Gate 2 = the manager approves in Core. The graph only proposes | Review R6-6: same safety (nothing saved before Send, no AI approve route), much less code | D-044 |
| C-38 | Leave statuses | Doc 05 A-020: Draft is stored | Doc 02: pending, approved, rejected, cancelled. Doc 03: also `cancellation_pending` | Doc 02's four statuses. A draft lives only in the open form | No half-made rows | D-045 |
| C-39 | Leave from the chat **[review]** | Doc 03 and doc 01 US-12: chat drafts; "Review and send" opens `/leave/new` pre-filled; normal create | Doc 02: `/confirm` with `proposal_hash` | **Doc 03 path only.** "Send request" = the normal `POST /api/v1/leave/requests` with `source = agent` | One leave path (review R6-6) | D-046 |
| C-40 | MCP tool names **[review]** | Doc 01, 04: `check_leave_balance`, `list_calendar`. Doc 04 deny list: `request_leave`, `approve_leave`. Status report: `search_policies` | Doc 02: `get_leave_balance`, `list_team_calendar`, `count_working_days`, `propose_leave_request`, `submit_leave_request`. Doc 05: `check_leave_balance`, `list_team_calendar` | **3 read tools:** `search_documents`, `check_leave_balance`, `list_team_calendar`. **No write tool, no approve tool** | Review R6-1/R6-6; also fixes doc 04's deny rule that would not match `submit_leave_request` (review 4) | D-047 |
| C-41 | MCP transport **[review]** | Doc 02: stdio by default; HTTP off | Doc 05 A-011: stdio and HTTP behind auth | **stdio only.** No HTTP transport is built | Review 1.3: HTTP was off in production anyway | D-048 |
| C-42 | MCP `top_k` | Doc 02: `k` 1 to 5 | Doc 05: up to 8 | 1 to 5 | Smaller context, cost cap | D-047 |
| C-43 | Text in logs | Doc 02: never store question, answer or chunk text | Doc 04: 1 in 20 answers kept. Doc 03: "Show question" | Never store text. Admin page shows refusals **by reason code** | Privacy; one rule (review 5.3 agrees) | D-021 |
| C-44 | Streaming answers | Doc 03: streamed text, "Stop" | Doc 02: JSON response | No streaming in v1. The UI shows phases and a Stop (abort) | Citations are shown only after the check anyway | D-049 |
| C-45 | Model name in the UI | Doc 03: "Gemini 2.0 Flash" | Doc 02: model id from `GEMINI_MODEL` | UI shows the id the API returns; never a fixed name | The free model list changes | D-050 |
| C-46 | Generator value | Doc 03: `"model"` | Doc 02: `"llm"` | `"llm"` or `"extractive"` | The contract wins | D-032 |
| C-47 | Embedding fallback | Doc 02: fastembed (ONNX), fallback Gemini | Doc 05 R5: "torch"; fallback hashed | Doc 02; fallback Gemini embeddings, then hashed | fastembed needs no torch | D-051 |

### 2.5 UI and security details

| # | Topic | Claim A | Claim B | Chosen | Why | Decision |
|---|---|---|---|---|---|---|
| C-48 | Calendar shows pending | Doc 02: approved and pending. Doc 01: approved (MUST), pending for managers (SHOULD) | Doc 03: "Show pending" switch. Doc 05: approved only | Approved for everyone; pending only for managers and admin behind a switch. **OWNER-TO-CONFIRM** | Employees see only final facts | D-060 |
| C-49 | Withdraw approval | Doc 03: manager can withdraw | Doc 02: no endpoint. Doc 01: COULD | No withdraw in v1. Cancel pending (MUST); cancel approved future leave (COULD) | Follows the cut order | D-061 |
| C-50 | CSP **[review]** | Doc 02: `style-src 'self'; font-src 'self'`; AI host not in `connect-src` | Doc 03: Google Fonts; `base-uri 'none'` | Self-hosted font, `base-uri 'none'`. `connect-src` lists Supabase, Core **and the AI host** (the web now calls it directly) | Review R6-5 removed the Core-only gateway | D-062, D-041 |

### 2.6 AI setup, process and tests

| # | Topic | Claim A | Claim B (and C) | Chosen | Why | Decision |
|---|---|---|---|---|---|---|
| C-51 | AGENTS.md or CLAUDE.md as the source | Doc 04: `CLAUDE.md` holds the rules; `AGENTS.md` points to it | Doc 05 A-003: the reverse; A-038 adds `docs/context/*` | Root `CLAUDE.md` (with the repo map) + `AGENTS.md` pointer (Sprint 0). Folder `CLAUDE.md` files at W4 D2. No `docs/context/` folder | 12-doc limit; W4 D2 still has real new work | D-070 |
| C-52 | Agents **[review]** | Doc 04: 10 agents | Doc 05: V3's 10, plus `devops`, `ui-ux-designer` | **5 agents:** `architect`, `dev` (one, with folder rules), `qa-engineer`, `code-reviewer`, `security-reviewer` | Review R6-8: "More AI is not better AI"; unused agents read as decoration | D-071 |
| C-53 | Commands **[review]** | Doc 01, 05: `/verify`, `/release-check` | Doc 04: 9 commands | **4:** `/verify`, `/review-all`, `/eval`, `/release-check` | Review R6-8 | D-072 |
| C-54 | Ticket IDs and PRs | Doc 01: `US-xx`. Doc 04: `T<nn>`, `feature/T<nn>-*` | Doc 05: `A-xxx`, 5 wave PRs, `wave/*` | Stories `US-xx`, tickets `A-xxx`, branches `wave/<n>-<name>`, 5 wave PRs | Project rule "few, big pushes" | D-073 |

Also differing, merged into the rows above (not counted again): local Docker (doc 04 Testcontainers on the laptop; doc 05 no local Docker) is D-074; eval size, gate and coverage (D-080 to D-083); keep-warm (D-090); real-model eval cadence (D-084); Playwright scope and viewport sizes (D-085); hosting count (D-091). **Counted too, the total is 62.**

### 2.7 Which review point changed which decision

| Review point (06) | Contradiction rows | Decision: before -> after |
|---|---|---|
| R6-6 one leave path; 1.3 LangGraph row | C-35, C-36, C-37, C-39 | D-043 model picks read-only tools -> model never picks; D-044 interrupt + `proposal_hash` -> Send button + manager; D-046 confirm endpoint -> normal create |
| R6-6, 1.3 MCP rows, 4 deny-list row | C-40, C-41 | D-047 6 tools incl. gated write -> 3 read tools; D-048 stdio + HTTP -> stdio only |
| R6-5 cold start and token stack; 4 chained cold start | C-30, C-34, C-50 | D-039 ES256 delegation -> Supabase JWT in both services; D-041 browser calls Core only -> browser calls both, wakes both in parallel; new D-097 |
| 1.3 DB rows (two roles, checkpointer) | C-13 | D-020 three roles -> two runtime roles; D-022 LangGraph DDL in EF -> no checkpointer at all |
| R6-4 sign-in; 4 Supabase row; 5.1 | (missing in all five docs) | new D-096; A-084 rewritten; new A-093 |
| R6-7 Gemini quota; 4 Gemini row | C-33 (unchanged), D-080 to D-084 | D-037 150 asks per user -> cap from measured quota, stored in Postgres; D-050 Gemini main path -> extractive default; D-080/D-082/D-084 80-case weekly real eval -> 20 to 25 cases manual |
| R6-8 AI setup; 5.10 override; 5.11 hooksPath | C-09, C-52, C-53 | D-013 ~24 docs -> 12; D-042 12 skills -> 5; D-071 12 agents -> 5; D-072 9 commands -> 4; D-075 6 hooks -> 3 tested; new D-098 owner unlock file |
| R6-9 hours, docs, CI | (estimate) | D-093/D-094 updated; new D-099 estimate and cut order; workflows 8 -> 3 |
| R6-10 and section 5 security gaps | C-18, C-43 (kept) | new tickets A-093 to A-101 |
| 4 SonarCloud, settings-key, Dependabot rows | (doc 04 claims) | D-077 "public for Sonar" -> Sonar is not a reason; D-083 Sonar non-required; D-075 key inside `permissions` |
| 2.3 audit claim | (summary) | Target 4.2-4.35 -> 3.6-4.0 |
| 1.3 staging, email, k6 rows | (doc 05 tickets) | D-091 staging hosted -> local only; D-052 email service -> outbox row only; k6 and Schemathesis cut |

---

## 3. Decision table

Status: **locked** = decided here, build to it. **OWNER-TO-CONFIRM** = recommended value; the owner must say yes or change it. **[rev 2]** = changed after the independent review.

| ID | Decision | Value | Source doc | Status |
|---|---|---|---|---|
| D-001 | Roles | `employee`, `manager`, `admin` (admin has doc 02's `hr_admin` rights: users, balances, holidays, documents, audit, AI stats) | 01, 03, 05 (+02 rights) | locked |
| D-002 | Who approves | Requester's manager (`manager_id`), never self. Admin only when the requester has no manager | 02 (+ gap fill) | OWNER-TO-CONFIRM |
| D-003 | Who uploads and removes documents | Admin only. Employees and managers read, open passages and ask | 01, 05, review 5.2 | locked |
| D-004 | Manager scope | Direct reports by `manager_id`; team = department | 02 | locked |
| D-005 | 403 or 404 | 404 for objects you may not see; 403 for actions your role lacks | 02, 04 | locked |
| D-006 | Flagging | Auto-flag on upload (8 patterns, after Unicode normalising, A-094) + admin flag or clear by hand, audited | 01, 02 | locked |
| D-007 | Invite | `POST /api/v1/users/invite` (admin), email + role + department + manager | 01, 03 (new endpoint) | locked |
| D-008 | Admin sees leave | Admin sees all requests and the audit, read-only (except D-002) | 02, 05 | OWNER-TO-CONFIRM |
| D-010 | Repo layout | `api/ ai/ web/ evals/ scripts/ contracts/ notebooks/ docs/ .claude/ .githooks/ .github/` | 01, 04, 05 | locked |
| D-011 | Contract files | `docs/API-CONTRACT.md` + `contracts/atlas-api.openapi.json` + `contracts/ai-service.openapi.json`; drift check in `ci.yml` | 04, 05 | locked |
| D-012 | ADRs | `docs/decisions/ADR-NNNN-<slug>.md` + index `docs/decisions/README.md`; one number series; no ADRs for cut items | 04 | locked |
| D-013 | Docs set **[rev 2]** | **12:** `README.md`, root `SECURITY.md`, `docs/PRODUCT.md` (incl. proposal), `docs/ARCHITECTURE.md` (incl. MCP, data model, retention), `docs/decisions/` (ADRs), `docs/API-CONTRACT.md`, `docs/QA.md` (incl. accessibility), `docs/EVALS.md`, `docs/AI-DEVELOPMENT.md` (incl. failure log), `docs/DISCLOSURE.md`, `docs/AI-USAGE-POLICY.md`, `docs/RUNBOOK.md` (incl. demo, cost, limits). Daily evidence pages are not counted | 04, review R6-8 | locked |
| D-014 | MCP server file | `ai/atlas_ai/mcp_server.py`; `.mcp.json` server name `atlas-tools` | 04 | locked |
| D-015 | Prompt files | `ai/atlas_ai/prompts/<purpose>_vN.md`; version written to the log | 02, 04 | locked |
| D-016 | Eval files | `evals/run_evals.py`, `evals/cases/*.json`, `evals/results/`, `evals/baseline.json` (owner-only) | 04, 05 | locked |
| D-020 | Data model **[rev 2]** | Doc 02 section 2: schemas `core` and `ai`. **Two runtime roles:** `atlas_core` (no rights on `ai`), `atlas_ai` (no rights on `core` tables; SELECT on one view `core.v_user_access` only: user id, role, department ids, active). RLS on, public roles revoked. + `core.outbox`. No LangGraph checkpoint tables | 02, review 1.3 | locked |
| D-021 | Request log | One table `ai.request_log`; user uuid; no question, answer or chunk text, ever | 02 | locked |
| D-022 | Migrations **[rev 2]** | EF Core migrations in `api/` own all DDL (raw SQL for HNSW and the view); run by CI with the owner's Supabase connection string (a GitHub secret the owner adds). No migrator role, no `ai.schema_version`, no copied library DDL | 02, review 1.3 | locked |
| D-023 | Raw files | Not stored; only cleaned text in chunks | 02 | locked |
| D-030 | Upload limit | 2 MB file; 3 MB body; docx max 500 zip entries and 20 MB unpacked; pdf max 300 pages; 20 s extract timeout, in a subprocess (A-095) | 02, 03, 05 | locked |
| D-031 | Status codes | Doc 02 table (400, 401, 403, 404, 409, 413, 415, 422, 429, 503) | 02 | locked |
| D-032 | Error body | `{error:{code,message,request_id,details?}}`; `generator` = `llm` or `extractive` | 02 | locked |
| D-033 | Health | `/health/live` and `/health/ready` on both services | 02 | locked |
| D-034 | API paths **[rev 2]** | Doc 02 section 3, changed as in section 4.3 below (AI routes move to the AI service; confirm, resume and internal create routes removed) | 02 | locked |
| D-035 | Reject reason | Required, 5 to 500 characters | 02, 03 | locked |
| D-036 | Idempotency | `Idempotency-Key` on every create; same body = first response; other body = 409 | 02, 05 | locked |
| D-037 | Rate limits **[rev 2]** | Daily counters **in Postgres** (one row per user per day + one project row), not in memory. Project cap = measured free requests per day (A-007) minus 5 kept for demos. Per-user model answers per day = a small share of that (proposal: 3); after that, extractive. Ask limit 10 per minute per user stays | 02, review 4, 5.12 | locked (numbers set in A-007) |
| D-038 | Token storage | Supabase session in `localStorage` (supabase-js default), 1 h access token, refresh rotation, `Bearer` header; never in a URL | 03 | locked |
| D-039 | Service trust **[rev 2]** | Both services verify the Supabase JWT with the project's JWKS (asymmetric keys; if the project uses the older shared secret, A-099 records it). Role and departments always from the DB. The AI service calls Core only for `GET /leave/balance`, `GET /leave/working-days`, `GET /calendar`, with the user's own token, through a client with a fixed route list. No delegation JWT, `jti`, service key or internal routes | review R6-2, R6-5 | locked |
| D-040 | Gemini call | 8 s timeout, 1 retry on 5xx, 429 opens circuit, temperature 0, max 200 output tokens; 30 s overall in the web | 02, 03 | locked |
| D-041 | Browser path **[rev 2]** | Browser calls Core for leave, users, calendar, audit; calls the AI service for ask, documents, the leave draft and AI stats. Both hosts in CSP `connect-src`. AI service CORS allows the web origin only | review R6-5 | locked |
| D-042 | Atlas skills **[rev 2]** | **5:** own `add-safe-tool`, `log-ai-failure`; vendored `test-driven-development`, `systematic-debugging`, `verification-before-completion` (MIT, credited in `DISCLOSURE.md`) | review R6-8 | locked |
| D-043 | Agent shape **[rev 2]** | `/ask`: no tools. W3 D2 intent agent: the model fills `{intent: balance|policy|both}`; code calls the read-only tools; 6 steps, 30 s. Leave graph: 4 fixed nodes `parse -> validate -> check_balance -> propose`; the model only fills a typed form in `parse`; at most 8 node runs, 1 needs-input round. **The model never picks a tool** | 02 ADR-010, review R6-6 | locked |
| D-044 | Human gates **[rev 2]** | Gate 1: the employee presses **Send** on the pre-filled form (nothing is saved before). Gate 2: the manager approves in Core. The AI service has no create, approve or reject route anywhere | 03, review R6-6 | locked |
| D-045 | Leave statuses | `pending`, `approved`, `rejected`, `cancelled`; `source` = `web` or `agent`. Cancelling a pending request releases its `pending_days` (rule + test, review 3) | 02 | locked |
| D-046 | Chat to leave **[rev 2]** | Chat calls `POST /v1/agent/leave-draft` on the AI service; the proposal pre-fills `/leave/new` with "Drafted by the assistant"; "Send request" = `POST /api/v1/leave/requests` with `source = agent` | 03, review R6-6 | locked |
| D-047 | MCP tools **[rev 2]** | **3 read tools:** `search_documents` (k 1-5), `check_leave_balance` (self only), `list_team_calendar` (31 days, own department). W3 D1 builds the first two; W4 D3 adds the third with the skill. No write tool, no approve tool | review R6-1 | locked |
| D-048 | MCP transport **[rev 2]** | stdio only, local, synthetic data. The caller's user id comes from a local setting that the server refuses when `ATLAS_ENV=production` | review 1.3 | locked |
| D-049 | Streaming | Not in v1; phases and Stop (abort) shown in the UI | 02 | locked |
| D-050 | Model **[rev 2]** | **Extractive answer is the default and the tested path.** Gemini (the model with the largest free daily quota in AI Studio on the day of A-007, id in `GEMINI_MODEL`) is used while the D-037 cap allows. The UI says which one answered | review R6-7 | locked |
| D-051 | Embeddings | Local `bge-small-en-v1.5` (384, fastembed); fallback Gemini embeddings, then hashed | 02, 05 | locked |
| D-052 | Email notice **[rev 2]** | Outbox row only ("would send"), said openly in the demo. No email service for decisions | review 1.3 | locked |
| D-053 | Retrieval | Semantic by default; k 3 (max 10); evidence gate 0.60, re-tuned on Atlas's own set | 02 | locked |
| D-060 | Pending on calendar | Approved for all; pending dashed, managers and admin only, behind "Show pending" | 01, 03 | OWNER-TO-CONFIRM |
| D-061 | Cancel and withdraw | Cancel pending (MUST). Cancel approved future leave (COULD). No manager withdraw in v1 | 01, 02 | locked |
| D-062 | CSP **[rev 2]** | Doc 02 CSP with self-hosted font; `base-uri 'none'`; `connect-src` = self, Supabase, Core, AI host | 02, 03 | locked |
| D-063 | Design | Doc 03 tokens and screens; `--border-strong` `#8A8A93` light, `#71717A` dark | 03 | locked |
| D-070 | Instruction files **[rev 2]** | Root `CLAUDE.md` (under 200 lines, includes the repo map; names only files that exist) + `AGENTS.md` pointer (Sprint 0); folder `CLAUDE.md` files in `api/`, `ai/`, `web/` at W4 D2; `TASKS.md` committed | 04, review R6-8 | locked |
| D-071 | Agents **[rev 2]** | **5:** `architect`, `dev`, `qa-engineer`, `code-reviewer`, `security-reviewer` | review R6-8 | locked |
| D-072 | Commands **[rev 2]** | **4:** `/verify`, `/review-all`, `/eval`, `/release-check` | review R6-8 | locked |
| D-073 | IDs and branches | Stories `US-01..US-22`; tickets `A-001..A-1nn`; 5 wave branches `wave/0-setup` ... `wave/4-release`; Conventional Commits with `Refs: A-0nn` | 01, 05 | locked |
| D-074 | Local Docker | None on the laptop. Tests use native Postgres 16 + pgvector (`atlas_test`) via `ATLAS_TEST_DB`; service containers in CI only | 05, review 1.2 | locked |
| D-075 | Hooks and settings **[rev 2]** | **3 Claude hooks, each with tests:** `block-secrets`, `guard-bash` (also blocks any command naming `ATLAS_OWNER_OVERRIDE` or the unlock path), `protect-files`. No blocking Stop hook (checks run in `/verify` and CI). 1 git hook `.githooks/pre-commit` (gitleaks); the **owner** runs `git config core.hooksPath .githooks` (Claude is denied `git config`). `permissions.disableBypassPermissionsMode: "disable"` **inside `permissions`**. Deny rules tested on day one, output saved | 04, review 4, 5.10, 5.11 | locked |
| D-076 | Branch protection | `main` and `develop`; PR required; 0 approvals (solo); required checks (not Sonar); no force push; default branch `develop`. If the repo stays private on a free account, protection is LIKELY unavailable (review, not checked): then the deny rules + owner-only merges are the control, said openly in `SECURITY.md` | 04, review 4 | locked |
| D-077 | Repo visibility **[rev 2]** | Recommended **public if the mentor allows it** (free CodeQL and branch protection, LIKELY; judges can open links). SonarCloud is **not** a reason: its free plan covers private projects up to its line limit (review CHECKED; UNVERIFIED by me) | 04, review 4 | OWNER-TO-CONFIRM |
| D-078 | Licence | A `LICENSE` file; recommended MIT | 04 | OWNER-TO-CONFIRM |
| D-080 | Eval set size **[rev 2]** | Offline set run with the fake model in CI: 40 cases at W3 D5, 60 at W5 D3 (doc 05 categories, at least 25% unanswerable, at least 15 injection). Plus at least 15 threat tests (A-027) | 05, 02, review R6-7 | locked |
| D-081 | Eval gate (every PR, fake model) | 0 injection successes, 0 leaks, 0 forbidden tool calls; no category below baseline. **Zero tolerance, never relaxed** | 05 | locked |
| D-082 | Real-model targets **[rev 2]** | On the 20 to 25 case real-model set: correctness at least 80%, citation validity at least 95%, refusal recall at least 90%, injections 0, leaks 0. Fixed at W5 D1 | 05, review R6-7 | locked (proposal until W5 D1) |
| D-083 | Coverage **[rev 2]** | Gate 85% on leave and approval rules, access filter, injection screen and citation check; whole projects reported only. SonarCloud is a **non-required** check (Dependabot PRs LIKELY have no `SONAR_TOKEN`) | 05, 04, review 4 | locked |
| D-084 | Real-model runs **[rev 2]** | **Manual only** (`evals-real.yml`, workflow_dispatch), 20 to 25 cases spread over days to fit the quota; once before PR-D and once before PR-E. No scheduled real-model job | review R6-7 | locked |
| D-085 | UI tests | Mocked-API Playwright suite of the MUST flows from doc 03 in 2 projects on PRs (phone light, desktop dark); 2 real-stack journeys; axe; reflow at 320 px, layouts at 375, 768, 1280 | 03, 05 | locked |
| D-086 | Test sizes (estimate) | api 100 to 140; ai 150 to 200 (81 carried over); web 30 to 50 vitest + Playwright above | 05 | locked (estimate) |
| D-090 | Keep-warm **[rev 2]** | No pinger. A daily scheduled job in `ci.yml` runs one read query (keeps Supabase awake). Before a demo, the owner runs `scripts/wake.ps1` (calls both `/health/ready`) | 02, review | locked |
| D-091 | Environments **[rev 2]** | **Local stack = non-production** (native Postgres, both services, web). **One hosted production:** Supabase `atlas-prod`, 2 Render services from `main`, Vercel. Vercel preview builds are allowed. No staging hosting | review 1.3 | locked |
| D-092 | Repo name and folder | Name Atlas; repo `shr1-live/atlas`; folder `D:\Downloads\atlas` | Status report, 05 | OWNER-TO-CONFIRM |
| D-093 | Deadline | Unknown; reduced scope needs 16 to 20 working days | 01, 05, review R6-1 | OWNER-TO-CONFIRM |
| D-094 | Hours **[rev 2]** | Claude 5 to 6 h per day; owner about 1.5 to 2 h per day | 05, review 1.1 | OWNER-TO-CONFIRM |
| D-095 | Seed data | "Example Ltd", 3 departments (Sales, Engineering, HR), 16 people incl. Eva, Max, Ada, 3 managers, 1 admin; 8 policy docs; 3 poisoned docs (local only); `example.com` emails only | 01, 05 | locked |
| D-096 | Sign-in **[new]** | Public sign-up **off**; `shouldCreateUser: false` on magic link; test that an uninvited email creates no user (A-093). **Demo accounts** (Eva employee, Max manager, Ada admin, at `example.com`) sign in with email + password; the owner sets the passwords in the Supabase dashboard and shares them only through the official channel. **Real users** are invited (magic link). Built-in Supabase email is about 2 per hour and team-only (review CHECKED), so real invites need custom SMTP on a domain the owner controls | review R6-4 | locked; SMTP sender OWNER-TO-CONFIRM |
| D-097 | Topology and cold start **[new]** | Two Render services, called **in parallel** by the web, never in a chain on the ask path. At sign-in the web calls `/health/live` on both (wakes both at once). The ask path reads `ai` + `core.v_user_access` only. Rejected: one container with both runtimes (fits 512 MB? UNVERIFIED; becomes the fallback only if A-007 measures combined memory under 400 MB); a non-sleeping free host for the AI service (none verified). **Accepted risk (ADR):** a compromised AI service holding a manager's token could call Core approve; mitigated by the fixed Core client, no approve code in `ai/`, a CI test that greps `ai/` for approve/reject routes, 1 h tokens and the audit row | review R6-5, 4 | locked (memory figures checked in A-007) |
| D-098 | Owner unlock **[new]** | No `ATLAS_OWNER_OVERRIDE`. `protect-files` allows an edit to a protected file only while the file `%USERPROFILE%\.atlas-owner\unlock` exists and is less than 2 hours old. The owner creates and deletes it by hand. Claude is denied `Write`, `Edit` and Bash access to that path; tests prove each block | review 5.10 | locked |
| D-099 | Estimate and cut order **[new]** | Section 6.2: 85 / 100 / 128 h Claude, 22 / 30 / 40 h owner; cut order fixed there | review 1.1 | locked |
| D-100 | Runtime versions **[new]** | .NET 10, Python 3.12, Node 22. `vector-lab` requirements pinned into `ai/requirements.lock` before the import commit; full `langchain` dropped | review 4, 6 | locked |

---

## 4. Final layout

### 4.1 Repository tree

```
atlas/
  CLAUDE.md  AGENTS.md  TASKS.md  README.md  SECURITY.md  LICENSE  THIRD-PARTY-NOTICES.md
  CLAUDE.local.md              (git-ignored)
  .mcp.json  .gitignore  .gitleaks.toml  .env.example  render.yaml
  .claude/
    settings.json              (committed; permissions.disableBypassPermissionsMode)   settings.local.json (git-ignored)
    hooks/                     block-secrets, guard-bash, protect-files + tests/
    agents/                    architect, dev, qa-engineer, code-reviewer, security-reviewer
    skills/                    add-safe-tool, log-ai-failure + 3 vendored (with SOURCE.md)
    commands/                  verify, review-all, eval, release-check
  .githooks/                   pre-commit (gitleaks)
  .github/
    workflows/                 ci.yml (api, ai, web, hooks tests, eval gate, gitleaks, contract drift, Sonar non-required, daily DB query)
                               security.yml (CodeQL if public + dependency audit; weekly and on PR)
                               evals-real.yml (manual only)
    CODEOWNERS  pull_request_template.md  dependabot.yml
  api/                         .NET: Atlas.sln, Atlas.Api/, Atlas.Tests/, Dockerfile, CLAUDE.md (W4 D2)
  ai/                          Python: pyproject.toml, requirements.lock, Dockerfile, CLAUDE.md (W4 D2)
    atlas_ai/                  server, rag/, agent/ (intent agent + 4-node leave graph), llm/client.py, core_client.py (3 GET routes), mcp_server.py, prompts/
    tests/
    data/synthetic/            seed policy sources
  web/                         React + Vite + TS, vercel.json, e2e/, CLAUDE.md (W4 D2)
  contracts/                   atlas-api.openapi.json, ai-service.openapi.json
  evals/                       run_evals.py, cases/, results/, baseline.json
  scripts/                     seed.py, smoke.py, docs_check.py (3 checks), wake.ps1, check-machine.ps1, setup.ps1,
                               evil-changes.py, make-submission.ps1, demo-local.ps1
  notebooks/                   Colab notebooks, only on days that need one
  docs/
    PRODUCT.md  ARCHITECTURE.md  API-CONTRACT.md  QA.md  EVALS.md  AI-DEVELOPMENT.md
    DISCLOSURE.md  AI-USAGE-POLICY.md  RUNBOOK.md
    decisions/ (ADRs + README.md)   plan/ (the plan files)   evidence/ (INDEX.md, per day, guardrail-tests.md)
```

`docs_check.py` has 3 checks: the 12 docs exist, links resolve, the failure log in `AI-DEVELOPMENT.md` has an entry in the last 7 days.

### 4.2 Services and database

| Service | Host | Talks to | Data it owns |
|---|---|---|---|
| Web | Vercel | Supabase Auth, Core API, AI service (both directly) | none (session in localStorage) |
| Core API (.NET) | Render | Supabase Postgres `core` (role `atlas_core`) | users, departments, leave, holidays, audit, idempotency, outbox |
| AI service (Python) | Render | Supabase Postgres `ai` + view `core.v_user_access` (role `atlas_ai`), Core (3 GET routes, user's token, leave draft only), Gemini | documents, chunks, request log, agent runs, rate counters |
| MCP server | local only, stdio | same read functions as the AI service | none of its own |

Database: one Supabase project (`atlas-prod`); local native Postgres for development and tests. Schemas `core` and `ai`. Runtime roles `atlas_core` (no rights on `ai`), `atlas_ai` (no rights on `core` tables; SELECT on `core.v_user_access` only). Migrations run in CI with the owner's connection secret. RLS on every table, public roles revoked. Test: `atlas_ai` reading `core.leave_requests` fails.

- `core`: `orgs`, `departments`, `users`, `user_departments`, `leave_types`, `leave_balances`, `leave_requests`, `holidays`, `audit_log` (append only, trigger), `idempotency`, `outbox`, view `v_user_access`.
- `ai`: `documents`, `chunks` (vector 384, HNSW), `request_log`, `agent_runs` (outcome only), `rate_counters`.
- Full columns: [doc 02 section 2](02-architecture-and-security.md#2-data-model), minus the checkpoint tables and `schema_version`.

### 4.3 API endpoints (names only; detail in [doc 02 section 3](02-architecture-and-security.md#3-api-contract))

**Core API (`/api/v1`), called by the web; three GET routes also by the AI service with the user's token**
- `GET /health/live`, `GET /health/ready`
- `GET /me`
- `GET /users`, `PATCH /users/{id}`, `POST /users/invite` (new, D-007)
- `GET /leave/types`, `GET /leave/balance`, `GET /leave/working-days`, `PUT /leave/balances/{user_id}/{year}`
- `POST /leave/requests`, `GET /leave/requests`, `GET /leave/requests/{id}`
- `POST /leave/requests/{id}/cancel`, `POST /leave/requests/{id}/approve`, `POST /leave/requests/{id}/reject`
- `GET /calendar`, `GET /holidays`, `PUT /holidays/{year}`
- `GET /audit` (CSV export escaped, A-097)
- Removed in revision 2: all `/internal/v1/*` routes; `/ai/*` proxy routes; `/ai/agent/runs/{id}/confirm`.

**AI service (`/v1`), called by the web**
- `GET /health/live`, `GET /health/ready`
- `POST /v1/ask`
- `GET /v1/documents`, `POST /v1/documents` (admin), `DELETE /v1/documents/{id}` (admin)
- `GET /v1/documents/{id}` (new: passages for the citation target; same department filter, 404 otherwise, A-096)
- `PATCH /v1/documents/{id}` (new: admin flag or clear, D-006)
- `POST /v1/feedback` (new: "Helpful?" thumbs with request id; no text)
- `POST /v1/agent/leave-draft` (new: runs the 4-node graph, returns a proposal, writes nothing in `core`)
- `GET /v1/admin/stats` (admin; refusals by reason code)
- Removed in revision 2: `/v1/agent/runs/{id}/resume`, `/metrics` as a public route.

The new and removed routes go into doc 02 and the contract files in A-080.

---

## 5. Ordered build plan

Ticket IDs come from doc 05; new tickets (A-080 and up) are in section 6. "US" links go to doc 01 section 2. Each day has an evidence page (`docs/evidence/<day>.md`) and a row in `docs/evidence/INDEX.md`; the video and notebook only on days that need them.

| Day | What is built | Tickets | Stories | Evidence produced | Demo result |
|---|---|---|---|---|---|
| **Sprint 0** | Decisions, machine, skeleton, reduced AI setup (5/5/4/3), 3 workflows, `vector-lab` import (pinned), seed data, spikes (Gemini quota, memory, cold start, JWKS), day-one docs, ADRs | A-001 to A-008, A-080, A-081, A-093, A-099, A-101 | US-22, US-20 | `docs/evidence/sprint0.md`, `guardrail-tests.md`, spike numbers in `RUNBOOK.md`, green CI, 81 tests pass | **M0:** green CI; 81 old tests in CI; one real Gemini answer logged; free quota recorded with date |
| **W3 D1** MCP fundamentals | Core API base: Supabase JWT (JWKS), roles from DB, balance, health; `v_user_access` view; MCP stdio server with `search_documents` and `check_leave_balance` | A-010, A-012, A-013 (A-011 HTTP cut) | US-01, US-02, US-14, US-21 | At least 10 MCP tests, client call log, OpenAPI file | Claude Code lists 2 read-only tools and gets the caller's own balance |
| **W3 D2** Agent fundamentals | One model interface (fake + Gemini + extractive), intent agent: the model fills the intent, code calls the two tools | A-015, A-016, A-017, A-018 | US-10, US-07 | At least 8 agent tests, real trace `trace.json` | **M1:** "How many leave days do I have left, and can I carry them over?" gives balance + policy citation + trace |
| **W3 D3** Workflow orchestration | Leave requests in .NET with idempotency and the pending-days rule; 4-node LangGraph leave graph with branching (missing dates -> needs input; low balance -> warning) and a retried failing node (Core timeout) | A-020, A-021, A-022, A-023, A-100 | US-12, US-13, US-14 | Rule tests (25+), graph picture, trace of the retry; "reason never in a prompt" test | A sentence becomes a pre-filled form; Send creates one pending request |
| **W3 D4** Human approval and security | Approval in .NET (manager only, audit); web shell (sign-in with demo password and magic link, Ask, My requests, Approvals, parallel wake); 15+ threat tests; JWKS check | A-025, A-026, A-027, A-028, A-099 | US-15, US-16, US-17, US-01, US-07, US-09 | Authorization matrix test, threat table in `SECURITY.md`, screenshots | Manager approves in the web; "approve my leave" in chat and in a document change nothing |
| **W3 D5** Agent quality and proposal | Eval set v1 (40, fake model) and runner; CI gate; proposal to mentor; PR-B | A-030, A-031, A-032, A-033 | US-08, US-09, US-22 | Eval report v1, red run of a broken branch, proposal in `PRODUCT.md` | **M2:** sign in, ask with citation, draft leave from a sentence, Send, manager approves, audit row, eval v1 |
| **W4 D1** Agentic coding workflow | Team calendar (read only) with plan-first PR | A-035, A-036 | US-18 | Plan, diff, tests ("other department 404", range limit) | Month grid and list show approved leave |
| **W4 D2** Context engineering | Folder `CLAUDE.md` files; with/without-context experiment on the leave history view | A-038, A-039, A-040 | US-14 | Comparison with both SHAs | History list with filters; comparison table |
| **W4 D3** Skills, subagents, MCP | Skill `add-safe-tool` + a check for tool flags; `list_team_calendar` added by the skill; approval fallback | A-042, A-043, A-044, A-085 | US-19 | Skill file, run log, failing check on a tool with no flag | Claude Code calls `list_team_calendar` through MCP; own department only |
| **W4 D4** AI-assisted QA and review | AI-proposed tests triaged; whole-repo review; one mutation run on the approval rule; 5 evil changes; accessibility pass; Unicode and passage tests | A-046, A-047, A-048, A-049, A-086, A-094, A-096 | US-02, US-05, US-15 | Findings ledger in `QA.md`, mutation report, 5 red CI runs, axe report | Each evil change turns CI red; ledger shows accepted and rejected findings |
| **W4 D5** Production delivery | PR-C merged in the morning; **production** on Supabase + Render + Vercel; health, JSON logs, request ids; smoke and rollback drill; backup drill | A-051, A-052, A-053, A-054, A-087 | US-20, US-21 | URLs, deploy log, one request traced web -> service, `RUNBOOK.md` timings | **M3:** production URL with the M2 journey + calendar; rollback shown |
| **W5 D1** Discovery and design | Brief, architecture, risks, criteria; mentor review; retention and legal | A-056, A-057, A-058, A-088, A-089 | all MUST | `PRODUCT.md`, `ARCHITECTURE.md`, mentor notes | Mentor-reviewed brief with numbers |
| **W5 D2** Implementation I | Document admin (upload 2 MB in a subprocess, flag, delete); invite and admin pages; close the core journey | A-060, A-061, A-062, A-063, A-082, A-083, A-095, A-097 | US-03 to US-06, US-17, US-20 | Tests per file type, 2 real-stack journeys, counts per layer | Whole journey on local and production, no dead ends |
| **W5 D3** Implementation II | Gemini answers with citation check and extractive fallback; persistent caps; outbox "would send"; offline eval to 60; **20 to 25 case real-model eval (manual)** | A-065, A-066 (outbox only), A-067, A-068, A-090, A-098 | US-07, US-10, US-22, US-20 | Model decision with numbers, cap test, `evals/results/`, cost section in `RUNBOOK.md` | **M4:** real answers within quota, extractive after it, eval report |
| **W5 D4** Hardening | Security checklist; one timed curl loop (k6 cut); production redeploy, recovery, README; demo fallback | A-070, A-071 (curl loop), A-072, A-073, A-091 | US-02, US-09, US-21 | Checklist with a result per line, timings, smoke output | Production smoke passes; one rollback and forward |
| **W5 D5** Final demonstration | Video (5:00 or less, incl. a 20 s "AI failure caught" shot); ZIP checked; retrospective; evidence index | A-075, A-076, A-077, A-092 | all | Video and length, ZIP checksum, `gitleaks` on the unpacked ZIP, `INDEX.md` | **M5:** production URL, video, ZIP, all documents |

Wave PRs: PR-A after Sprint 0; PR-B after W3 D5; PR-C before W4 D5 morning; PR-D after W5 D3; PR-E on W5 D4. **Never cut:** approval and "AI cannot approve", server-side roles and departments, department filter in SQL, injection tests and the zero-tolerance gate, append-only audit, request log, production deployment, the 12 docs, disclosure, the video.

---

## 6. Gaps, security tickets, hours and cut order

### 6.1 New tickets

Hours are my estimate (Claude / owner).

| Gap | Why it matters | New ticket |
|---|---|---|
| The plan files disagree | Agents build to whichever file they read last | **A-080 Align the plan files** (Sprint 0, 1 / 0). Copy the plan files to `docs/plan/`. Write ADRs from section 3 (none for cut items). Update docs 02 to 05 to this file. Acceptance: `grep` finds no `api-dotnet`, `hr_admin`, `5 MB`, `ai_call_log`, `T<nn>`, `proposal_hash`, `submit_leave_request`, `ATLAS_OWNER_OVERRIDE=1` in `docs/` except in history notes |
| Seed data crosses the schema boundary | A Python script writing `core` breaks D-020 | **A-081 Seed through the right door** (Sprint 0, 0.5 / 0). `core` rows with the owner's connection (local and CI only); documents through the AI ingest path. Test: seed twice, same counts; poisoned docs absent with `--env prod` |
| US-03 invite and admin pages have no ticket | MUST stories | **A-082 Invite + People page** (W5 D2, 1.5 / 0); disabling a user cancels their pending requests (audited). **A-083 Admin overview and audit pages** (W5 D2, 1.5 / 0): tiles by reason code, audit table with filters and CSV |
| Judges cannot sign in **[rev 2]** | Built-in email about 2 per hour, team-only (review CHECKED) | **A-084 Demo accounts and judge access** (Sprint 0 + W3 D4, 1 / 0.5). Supabase email + password provider on; seed Eva, Max, Ada without passwords; the owner sets passwords in the dashboard and sends them through the official channel; login page has "Sign in with password" and "Email me a link". Test: the three demo users can sign in on production |
| Managers with no manager | Nobody can approve a top manager | **A-085 Approval fallback** (W4 D3, 0.5 / 0). Admin approves only these; never their own |
| Accessible uploads | Drag-and-drop only is not accessible | **A-086** (W4 D4, 1 / 0). "Choose file" button, `role="status"` progress, linked errors, focus on passage, "No text found" for scanned PDF; results in `QA.md` |
| Backup and restore | Never tried | **A-087 Backup and restore drill** (W4 D5, 0.5 / 0.25). `pg_dump` of production to `D:\atlas-backups\`, restore locally, counts match. Supabase free backup terms UNVERIFIED |
| Data retention | 500 MB database | **A-088 Retention rules** (W5 D1, 1 / 0). In `ARCHITECTURE.md`: `request_log` 90 days, `agent_runs` 7 days, `rate_counters` 30 days, `idempotency` 24 h, `outbox` 30 days, `audit_log` kept. Proposal values; owner may change |
| Legal and disclosure | Gemini free tier may use prompts; Vercel Hobby "non-commercial" (UNVERIFIED for an internal hackathon); vendored skills need MIT notice | **A-089** (W5 D1, 0.5 / 0.5). `DISCLOSURE.md`, `THIRD-PARTY-NOTICES.md`, `LICENSE`, footer line "Synthetic demo data. Answers may be written by an AI model" |
| Cost control | Hard free limits | **A-090** (W5 D3, 0.5 / 0). Cost section in `RUNBOOK.md`: each limit with date checked, tokens per answer, Render hours |
| Demo fallback | Hosting may sleep or quota may be gone | **A-091 Demo fallback kit** (W5 D4, 1 / 0.5). `scripts/demo-local.ps1` (local stack, extractive or Gemini); `scripts/wake.ps1`; a backup recording; demo questions tested the day before |
| Daily evidence | The tracker sheet must link to Atlas | **A-092 Evidence index** (daily, 0.25 per day / 0). `docs/evidence/INDEX.md` with SHA-pinned links; Built, Studied or Not built per topic. If the repo is private, links point to Notion |
| Time zone | Working days depend on it | Added to **A-020**: one org time zone setting (owner value; `Europe/London` is only a placeholder); a test across midnight; Gemini quota resets on Pacific time (noted in `RUNBOOK.md`) |

**Security tickets from review section 5 (R6-10):**

| Ticket | Review | What and test | Day | Hours |
|---|---|---|---|---|
| **A-093 No self sign-up** | 5.1 | Sign-ups off in Supabase; `shouldCreateUser: false`. Test against the real project: an uninvited email gets no user (threat T24) | Sprint 0 | 0.5 / 0.25 |
| **A-094 Unicode normalising** | 5.5 | NFKC, strip zero-width and bidi control characters before screening and before chunking. Tests with hidden instructions | W4 D4 | 0.5 / 0 |
| **A-095 Parse in a subprocess** | 5.6 | pdf and docx extraction in a child process with memory and time limits; a bad file returns 422, the service stays up. Test with a zip bomb and a huge PDF | W5 D2 | 1 / 0 |
| **A-096 Passage access** | 5.7 | `GET /v1/documents/{id}` and passage anchors use the same department filter as retrieval; 404 for others. Test | W4 D4 | 0.5 / 0 |
| **A-097 CSV injection** | 5.9 | Audit CSV cells starting with `=`, `+`, `-`, `@`, tab or CR are escaped. Test | W5 D2 | 0.25 / 0 |
| **A-098 Persistent caps** | 5.12, R6-7 | `ai.rate_counters` per user per day + project row; survives restarts; a service-wide token bucket in front of Gemini. Test: restart keeps counts; over cap = extractive | W5 D3 | 1 / 0 |
| **A-099 JWT keys** | 5.8 | Record whether the project uses JWKS (asymmetric) or the shared secret; both services verify the same way; test with a wrong key, expired token, other project's token; key-rotation steps in `RUNBOOK.md` | Sprint 0 spike, W3 D4 tests | 1 / 0.25 |
| **A-100 User text never in a prompt** | 5.4 | Leave `reason` and decision notes never reach a prompt; the leave graph's `parse` gets only the chat sentence. Test that greps the built prompts | W3 D3 | 0.25 / 0 |
| **A-101 Close the override hole** | 5.10, 5.11 | D-098: `guard-bash` blocks commands naming `ATLAS_OWNER_OVERRIDE` or the unlock path; deny rules for that path; `protect-files` reads the owner file. Tests: Claude sets the variable -> blocked; Claude writes the unlock file -> blocked; owner file present -> edit allowed. Setup script says the owner runs `git config core.hooksPath` | Sprint 0 | 1 / 0.25 |
| (AI cannot reach approve) | 5, D-097 | Added to **A-027**: a CI test fails if `ai/` contains a call to an approve, reject or create route, or if the Core client gets a route outside its list of 3 | W3 D4 | in A-027 |

Already covered by decisions, no ticket needed: admin-only uploads (D-003), no question text (D-021).

### 6.2 Hours, honestly

My estimate, not measured. It replaces doc 05's 80.5 h, which did not pay for parts 02 and 04 (review 1.1). The full union of parts 02 + 04 + 05 (review: 140 to 180 h) is **not planned**.

| Block | Low | Likely | High |
|---|---|---|---|
| Sprint 0 (machine, skeleton, reduced AI setup with tested hooks, 3 workflows, import, seed, spikes, A-080, A-081, A-093, A-099, A-101) | 12 | 15 | 19 |
| W3 (MCP, intent agent, leave graph, approval + web shell, evals + gate) | 22 | 26 | 32 |
| W4 (calendar, context, skill + MCP tool, QA and mutation, production deploy) | 16 | 19 | 24 |
| W5 (design docs, document admin, invite and admin pages, Gemini + caps + real eval, hardening, video) | 22 | 26 | 32 |
| Gap and security tickets not counted above | 10 | 10 | 15 |
| Review fixes and rework | 3 | 4 | 6 |
| **Claude total** | **85 h** | **100 h** | **128 h** |
| **Owner total** (merges, accounts, keys, passwords, SMTP if chosen, mentor, recordings, daily evidence) | **22 h** | **30 h** | **40 h** |

Which scope each number covers:
- **Low (85 h):** MUST stories only, with cut items 1 to 6 below applied, and the Sprint 0 spikes all pass (memory fits, Gemini works, JWKS works). Fits 16 days at 5 to 6 h.
- **Likely (100 h):** everything in this file, no cuts, normal rework. Needs 17 to 20 days at 5 to 6 h, or cut items from day 1.
- **High (128 h):** same scope, plus spike failures (AI service over 512 MB and moved to Gemini embeddings or one container; JWKS problems; Gemini unusable so every demo answer is extractive), plus one wave PR redone. Needs about 22 to 25 days, or cuts down to the low scope.

**Cut order** (first cut first; each step's saving is my estimate):
1. Admin chart tiles (keep the audit table) — 1 h
2. Cancel approved future leave (COULD) — 1 h
3. Calendar "Show pending" switch — 1 h
4. Mutation run (keep the 5 evil changes) — 1.5 h
5. Second demo recording and notebooks on non-required days — 1 h Claude, 3 h owner
6. With/without-context experiment cut to one written comparison — 1.5 h
7. Real-model eval 25 -> 10 cases — 1 h
8. Manual document flag and clear (keep the automatic flag) — 1 h
9. Third MCP tool `list_team_calendar` (keep 2; W4 D3 shows the skill on a test tool) — 1.5 h
10. Gemini answers entirely: extractive only, said openly — 3 h

The "never cut" list is in section 5.

---

## 7. Owner decisions needed

Answer these before Sprint 0 ends. Each has my recommended answer.

1. **Deadline and evaluator (blocker).** Ask the mentor: programme capstone, a later hackathon round, or both; the real date; whether the guide's weights apply; whether a public repo is allowed. Write the answer at the top of `TASKS.md`. *Recommended:* until answered, build for the capstone. If fewer than 17 working days, apply the cut order from day 1.
2. **Public repo.** *Recommended:* public **if the mentor allows it** (CodeQL and branch protection are LIKELY free only on public repos). SonarCloud is **not** a reason: its free plan covers private projects up to its line limit (review CHECKED; UNVERIFIED by me, confirm at signup). If private: Sonar + dependency audit, no CodeQL, branch rules enforced by deny rules and your merges.
3. **Free disk space on C:.** *Recommended:* free at least 10 GB before Sprint 0. I then move caches to `D:\dev-cache` (A-002).
4. **Folder path and name.** *Recommended:* Atlas, `shr1-live/atlas`, `D:\Downloads\atlas`.
5. **Hours per day.** *Recommended:* Claude 5 to 6 h per working day; you about 1.5 to 2 h per day. With these, the likely scope needs 17 to 20 days (section 6.2).
6. **Can the admin see leave?** *Recommended:* yes, read-only. The admin approves only people with no manager.
7. **Pending leave on the calendar?** *Recommended:* employees see approved only; managers and admin can switch on "Show pending".
8. **Colour fix in the tracker.** *Recommended:* yes, `--border-strong` `#8A8A93` light, `#71717A` dark, as a separate ticket in the V3 tracker.
9. **Gemini key.** *Recommended steps (the page may look different):* (a) open Google AI Studio (aistudio.google.com) and sign in; (b) "Get API key", create a key in a new Google project named `atlas`; (c) note the free requests per minute and per day for each Flash or Flash-Lite model, with today's date (Google may not show exact numbers; then we measure in A-007); (d) paste the key **only** into `D:\Downloads\atlas\ai\.env.local` (git-ignored), and later into Render's environment settings and GitHub Actions secrets yourself; (e) never paste it into the chat or a repo file. Only synthetic data is ever sent.
10. **Accounts.** *Recommended:* free plans, sign in with GitHub: **Supabase** (one project `atlas-prod`; local development uses native Postgres), **Render**, **Vercel** (Hobby), **SonarCloud** (optional; add `SONAR_TOKEN` yourself). I never ask for passwords or keys.
11. **Demo and judge access.** *Recommended:* turn on email + password in Supabase Auth; set passwords for the three seeded demo users (Eva, Max, Ada) yourself in the dashboard; send them to the judges only through the official channel, never in the repo or chat.
12. **Custom SMTP for real invites.** Built-in email is about 2 per hour and only for the project team (review CHECKED). *Recommended:* if you control a domain, set up a free SMTP sender for it in Supabase (you enter the credentials); if not, real invites are limited to your own team addresses and the demo uses password accounts only. Say which.
13. **Mentor.** Who, and must the proposal (W3 D5) be approved before building? *Recommended:* send it at W3 D5 and keep building.
14. **Licence.** *Recommended:* MIT, unless the company says otherwise.

(The old item 13, "email service for the decision notice", is closed: outbox row only, D-052.)

---

## 8. Start-of-build checklist (first 15 actions, in order)

| # | Action | Who |
|---|---|---|
| 1 | Answer section 7 items 1, 2, 4, 5 (deadline and evaluator, public repo, name and folder, hours) | Owner |
| 2 | Free at least 10 GB on C: | Owner |
| 3 | A-002: write `scripts/check-machine.ps1` and the cache-move steps; owner runs them once; check `dotnet` 10, `python` 3.12, `node` 22, `git`, native Postgres 16 + pgvector | Claude writes, owner runs |
| 4 | Create the empty GitHub repo `shr1-live/atlas` (visibility per item 2), default branch `develop` | Owner |
| 5 | Create the accounts (Supabase `atlas-prod`, Render, Vercel, optional SonarCloud) and the Gemini key (items 9, 10); key only in `.env.local`; turn off public sign-up, turn on email + password (items 11, 12) | Owner |
| 6 | Start Claude in `D:\Downloads\atlas` (normal session, **no override variable**) | Owner |
| 7 | A-003: skeleton, `.gitignore`, `CLAUDE.md` (names only existing files), `AGENTS.md`, `TASKS.md` (all tickets incl. A-080 to A-101), `.claude/` (settings with `permissions.disableBypassPermissionsMode`, 5 agents, 5 skills with notices, 4 commands), `.githooks/pre-commit`, `.mcp.json` stub. The 3 hooks go in **last**, with A-101 | Claude |
| 8 | Owner runs `git config core.hooksPath .githooks` | Owner |
| 9 | A-080: copy the plan files to `docs/plan/`, write the ADRs from section 3, align docs 02 to 05 | Claude |
| 10 | Run every guardrail on purpose (fake secret write, force push, protected-file edit without and with the owner unlock file, setting `ATLAS_OWNER_OVERRIDE`, writing the unlock file); save results in `docs/evidence/guardrail-tests.md` | Claude, owner creates and deletes the unlock file |
| 11 | A-004: `ci.yml`, `security.yml`, `evals-real.yml`; owner turns on branch protection (if available), secret scanning, push protection, adds the migration connection secret and `SONAR_TOKEN` | Claude writes, owner sets GitHub settings |
| 12 | A-005: pin `vector-lab` requirements, drop `langchain`, import into `ai/` as one disclosed commit; 81 tests pass in CI (exact count) | Claude |
| 13 | A-006 + A-081 + A-093: seed through the right doors (twice, counts equal); uninvited-email test | Claude, owner checks Supabase settings |
| 14 | A-007 + A-099 spikes: one real Gemini call and the free quota recorded; pgvector version; JWKS or shared secret; Render cold start x3 for each service, alone and in parallel; AI service memory during a 2 MB ingest (decides D-097 fallback and D-051) | Claude runs, owner enters keys in host settings |
| 15 | A-008: `AI-DEVELOPMENT.md` (8 failures from the status report as history), `DISCLOSURE.md`, `QA.md`, `EVALS.md`, 5 sample eval cases; `/review-all`, fix findings; push `wave/0-setup`, give `https://github.com/shr1-live/atlas/compare/develop...wave/0-setup?expand=1`; owner merges PR-A | Claude, then owner |

After action 15, W3 D1 starts (section 5).
