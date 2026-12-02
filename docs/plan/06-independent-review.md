# Atlas plan, part 6: independent review

Date: 2026-11-27. Reviewer: an independent agent asked to be skeptical. I read parts 01 to 05, `docs/CAPSTONE-STATUS-REPORT.md` and the hackathon guide text. I did **not** read `00-master-plan.md`. No Atlas repository exists, so nothing here was run; every claim is about the plan text.

Labels: **CHECKED** = I verified it on the web today (source given). **LIKELY** = my knowledge, not checked today. **UNCERTAIN** = check before relying on it.

---

## 0. The short answer

The five documents are good individually and do not fit together. Each one designs a different product with different names, limits and security, and the 80.5-hour estimate (part 05) only covers part of what parts 02 and 04 specify. The plan is over-scoped for one person on a weak machine, and the guide's own words ("Bigger ≠ better", "Complexity ≠ quality", "More AI ≠ better AI", guide page 6) warn against exactly this shape. It can still work if the scope is cut hard before the first commit. Verdict: **go with changes** (section 7).

---

## 1. Is the plan buildable?

### 1.1 The hours do not cover the design

Part 05 section 0 says "Claude work **80.5 h**" and section 1.3 adds it up from tickets A-001 to A-077. Compare the tickets with what parts 02 and 04 ask for:

| Designed in | What it asks for | Ticket in 05 that pays for it |
|---|---|---|
| 02 §1.6, ADR-005 | ES256 delegation JWT, `jti` replay cache, scopes, key rotation runbook, service key for back-calls | **None.** A-010 says the opposite: "it passes the user's token on". 02 §1.6 rejects that option by name ("Forward the user's Supabase JWT ... Why not chosen") |
| 02 §1.5, ADR-002 | Two schemas, three Postgres roles, RLS on every table, grants test | None. A-010 only lists "EF Core migrations for `people`, `teams` ..." |
| 02 §2.4, ADR-006 | EF Core owns `ai` DDL, raw SQL for HNSW, copied LangGraph checkpoint DDL, `ai.schema_version` check | None |
| 02 §4.5 | `proposal_hash` confirmation claim, internal create endpoint | None |
| 04 §2 | 6 Node hooks each with tests, 10 agents with a generated shared block, 8 vendored + 4 own skills, 9 commands, `docs_check.py` with 9 sub-checks and its own tests, `ai_usage_report.py`, `commit_lint.py`, `.githooks/` | A-003 "3 h" (and A-003 copies the **V3** agents, not the 04 agents) |
| 04 §4.1 | 7 workflow files: `ci`, `security`, `sonar`, `docs`, `evals`, `evals-real`, `repo-settings`, plus coverage, CodeQL, license check, Schemathesis | A-004 "2 h" |
| 05 itself | Stryker.NET + mutmut, Schemathesis, k6, two OpenAPI drift checks, 80 eval cases, Playwright + axe at 3 widths x 2 themes, rollback drills on staging and production | Tickets exist, but 1 to 1.5 h each is optimistic |

My estimate (not measured): the full union of parts 02 + 04 + 05 is **140 to 180 Claude hours**, not 80.5. The 15% reserve does not close that gap. The owner estimate (23 h) also looks low: 05 §7 asks for a Notion page, sheet text, a recorded video and a notebook **every day** for 15 days, plus merges, accounts, keys and the mentor.

### 1.2 The machine

- C: is 100% full (status report §6 failure 6). Nothing can start until A-002 is done. This is a hard gate, correctly placed first.
- Part 04 makes the `Stop` hook run `dotnet test` with **Testcontainers** ("Docker must be running", 04 §2.1 and §2.3). Part 05 §4.2 says "**Locally: no Docker by default**". These cannot both be true. With low RAM, Docker Desktop is the wrong choice; 05 is right and 04 must change.
- A 900-second `Stop` hook (04 §2.2) that builds .NET, runs pytest and vitest on a low-RAM laptop will run after every Claude turn that changed code. In practice it will be slow enough that the owner turns it off, and then the audit credit for it is gone.

### 1.3 Keep, simplify or cut

"Saved" is my estimate of Claude hours. "Score lost" is my judgement against the guide weights and the audit list in the status report §2.

| Item | Decision | Saved | Score lost | Why |
|---|---|---|---|---|
| Two Render services chained (Core -> AI) | **Simplify**: keep two services, but make the web call the AI service directly for `ask` with the user's Supabase JWT verified by the AI service (JWKS), OR merge leave logic into the Python service. Do not chain cold starts | 6 to 10 h plus the R1 demo risk | Small. ADR-004 "only gateway" is nice, not required by the guide | 02 R1 says median cold start could be 2 minutes; 02 §8 says spin-up "about one minute" per service. A judge will see that |
| Two languages (.NET + Python) | **Keep, but make .NET thin** (auth, leave, approval, audit, calendar only) | 0 | 0 | The owner is a .NET developer; the leave rules in C# are a real strength for "explain the code" (W4 D1). Do not add more .NET than that |
| Two DB schemas, three roles, RLS | **Simplify**: two schemas, **two** runtime roles (`atlas_core`, `atlas_ai`), migrations run with the owner's Supabase connection in CI. Keep the "AI role cannot read `core`" test | 2 to 3 h | ~0 | The cross-schema boundary is the best security idea in 02. The migrator role adds setup, not proof |
| EF Core owning `ai` DDL including LangGraph checkpoint DDL | **Simplify**: let `langgraph-checkpoint-postgres` run its own `setup()` once in a migration job, or **cut the Postgres checkpointer** (see LangGraph row) | 3 h | 0 | Copying a library's DDL into C# migrations breaks on the next library upgrade |
| ES256 delegation JWT + `jti` cache + service key + `proposal_hash` | **Cut** if the web calls AI directly (above). If the chain stays, use one short HS256 token signed by Core with a secret only Core and AI hold, and accept the risk in an ADR | 6 to 8 h | Small. Engineering 30% rewards sound trade-offs, not maximum crypto | One person must build, test and explain it in a 5-minute video |
| LangGraph leave agent with interrupt and resume | **Simplify**: one LangGraph graph, 4 nodes (parse, validate, check balance, propose), **no interrupt**. The proposal goes to the normal leave form (this is what 03 §4.4 already designs). The employee "confirm" is the form's Send button | 5 to 8 h | Small. W3 D3 still has a stateful graph with branching and a recovered failure | 03 and 02 already disagree here (section 3). The form path is simpler and safer |
| Two human gates | **Keep the manager gate; the employee gate becomes the form** | in the row above | 0 | Same safety: nothing is saved before the employee presses Send, and the AI has no approve route |
| MCP server | **Keep, small**: stdio only, 3 read tools, no write tool at all, tests | 1 to 2 h vs 05 | 0 | P3 is 10% and W3 D1 needs it. A write tool over MCP (02 §4.6 `submit_leave_request`) is risk with no score |
| MCP over HTTP (05 A-011) | **Cut** | 1 h | 0 | 02 §4.6 keeps it off in production anyway |
| 10 agents | **Simplify to 5**: `architect`, `dev` (one, with folder rules), `qa-engineer`, `code-reviewer`, `security-reviewer` | 2 h, and less to keep consistent | ~0. The audit checks that agents exist, are scoped and are used, not how many | 05 §1.2 already uses agents (`devops`, `ui-ux-designer`) that 04 does not define |
| 12 skills (8 vendored superpowers + 4 own) | **Simplify**: vendor 3 (`test-driven-development`, `systematic-debugging`, `verification-before-completion`), write 2 own (`add-mcp-tool-safely`, `log-ai-failure`) | 1 to 2 h | ~0 | Vendored files the owner did not write add licence work and little evidence of skill |
| 9 slash commands | **Simplify to 4**: `/verify`, `/review-all`, `/eval`, `/release-check` | 1 h | ~0 | |
| 6 Claude hooks + 2 git hooks | **Keep 3 Claude hooks**: `block-secrets`, `guard-bash`, `protect-files`, each with tests. **Cut** `stop-verify` as a blocking hook (make it advisory, see 1.2), keep `session-start` only if it is 20 lines | 2 to 3 h | Small (P4 is 5%) | "Enforcement beats intent" is satisfied by deny rules + 3 tested hooks + CI |
| ~24 documents with headers, doc map, freshness checks | **Simplify to 12 docs** (README, PRODUCT, ARCHITECTURE, DECISIONS (ADR folder), API-CONTRACT, SECURITY, QA, EVALS, AI-DEVELOPMENT, DISCLOSURE, AI-USAGE-POLICY, RUNBOOK). `docs_check.py` with 3 checks: files exist, links resolve, failure log is fresh | 4 to 6 h | Small if the 12 are real. P7 is 20%, but thin docs that fail "absence of evidence" score lower than fewer, true ones | The guide asks for "appropriate documentation" (page 6) |
| 7 to 8 workflows | **Simplify to 3**: `ci.yml` (api, ai, web, hooks-test, eval-gate, gitleaks), `security.yml` (CodeQL + dependency audit, weekly and on PR), `evals-real.yml` (manual only) | 3 to 4 h | ~0 | `repo-settings.yml` probably does not work with the default token (section 4) |
| SonarCloud | **Keep only if cheap** (one job). It is **not** a reason to make the repo public (section 4) | 0 to 1 h | ~0 | |
| Mutation testing (Stryker.NET + mutmut), Schemathesis, k6 | **Keep one**: mutmut or Stryker on the approval rule only. **Cut** Schemathesis and k6 (replace with one timed curl loop) | 3 to 4 h | Small | The guide says full E2E is not required; one well-explained mutation run is better evidence than three half-runs |
| Staging + production on free tiers (4 Render services, 2 Supabase projects) | **Cut staging hosting.** Local stack = non-production (05 §4.5 already allows this), one hosted production | 3 to 4 h | ~0 | Uses both free Supabase projects (02 §1.5 says only 2) and doubles Render hours |
| Email notice (A-066) | **Cut to the outbox row** ("would send") | 1.5 h | ~0 | |
| Daily video + Notion + notebook + sheet for 15 days | **Simplify**: evidence page in the repo daily; video and notebook only on days that need them | Owner 5 to 10 h | 0 for Atlas | This is the programme, not the product |

Net effect of the table: about 50 to 70 Claude hours saved from the full union, which brings the real total near the 80 to 95 h the plan claims.

---

## 2. Does it actually win?

### 2.1 The deadline problem comes first

The guide says "01 OCTOBER — 30 OCTOBER 2026" (page 1) and "No changes or further work after the submission deadline" (page 9). Today is 27 November 2026. Parts 01 §6 Q1 and 05 (top note, R16) both raise this, but the plan still says it is "meant to win a hackathon-style evaluation". If the evaluator is the **programme's Week 5 capstone review**, the guide's weights may still apply, but nobody has confirmed it. Every score claim below is conditional on that answer. This is a **blocker for the scoring strategy**, not for building.

### 2.2 Against the guide's weights

| Weight | What the plan does well | What an evaluator who reads only the repo and the video will see |
|---|---|---|
| AI Development Practice 35% | Strong: failure log from day one (04 §3.2), review ledger with accepted/rejected findings (05 §3.7), red-then-green tests, "independent reviewer gets the code, not our conclusions" (04 §6.1) | Good, **if the log is real**. Risk: a reviewer sees 10 agents, 12 skills and 9 commands but PRs that only use 3 of them. The guide says "More AI ≠ better AI" (page 6). Unused setup reads as decoration |
| Engineering 30% | Clear ADRs, threat model, error shape, idempotency, append-only audit | Two languages, three deployables, ES256 delegation tokens and two schemas for a leave-and-Q&A app. The guide says "Good engineering does not mean unnecessary complexity" (page 6). A reviewer will ask "why not one service?" and the ADRs answer with security arguments that matter less than finishing |
| Product 25% | The Ask screen design (03 §4) is excellent: citations, honest refusals, "Why this answer", fallback never hidden | The first click in the demo may wait 1 to 2 minutes (02 R1). Magic-link login may not reach judges at all (section 4.1). If the product is not finished, this weight drops most |
| Idea 10% | Plain, useful, safe-by-design | Leave + policy Q&A is common. Fine for 10% |

### 2.3 The 4.35 audit claim

Part 04 §1 says "**Weighted target: ... = 4.35 of 5 (Managed)**". This is unsupported:

1. It is the author's own scoring of files that do not exist, against an audit rubric I could not read (only the status report's summary of it, §2). The status report itself scored the **existing** V3 setup at 3.17 and said full gap-fixing gives "about 4.2" (§4). 04 claims more than the status report's best case without new evidence.
2. P7 = 5 assumes 17 docs plus daily logs, all current. That is the item most likely to drift (04 §9 risk 2 says so).
3. P1 = 5 depends on a `SessionStart` hook and `docs-check`; P4 = 5 depends on hooks that are proven to fire. 04 §2.2 itself says "Pattern syntax must be checked against the installed version on day one". Until then these are intent.
4. P3 = 4 for a stdio MCP server in "read-only dev mode against synthetic data" is optimistic; 04 §1 item 3 says it "could drop to 2".
5. P9 and P10: one GitHub account, zero required approvals (04 §4.2). 04 itself scores P10 at 3.

My estimate, if the reduced plan in section 1.3 is built and kept current: **3.6 to 4.0**. If the full plan is attempted and half-finished: **3.0 to 3.4**, because "absence of evidence is a Fail" punishes files named in CLAUDE.md that do not work.

### 2.4 What the evaluator would see in 5 minutes (01 §5 demo script)

The script is good. Three weak shots:
- 0:20 to 0:45, Ada uploads a pdf and a docx: on 0.1 CPU, ingest of a 20-page PDF is targeted "under 30 s" (02 §6), so this shot needs a pre-recorded cut.
- 3:30 to 4:10, "the secret hook blocking a fake key": this is evidence for the audit, not for the judges' product score. Keep it short.
- There is no shot of an **AI failure that was caught and what changed**, which is the one thing the guide names twice ("Learning from AI failures", pages 8 and 10). Add 20 seconds for it.

---

## 3. Contradictions between the five documents

These must be fixed in one place (one contract file) before the repo exists, or Claude will build whichever document it read last.

| Topic | 01 | 02 | 03 | 04 | 05 |
|---|---|---|---|---|---|
| Folder names | `api/ ai/ web/` (§4) | `api-dotnet/ ai-python/ web/ notebooks/` (top, ADR-001) | `web/` | `api/ ai/ web/ evals/ scripts/` (§0) | `api/ ai/ web/` |
| Admin role name | admin "Ada" | **`hr_admin`** (§1.1, §2.2) | `admin` (`type Role`) | admin | admin |
| Who may upload | Admin only (US-04, §1 personas) | **Any user** to own departments, and may set `visibility = org` (§3.3 `POST /ai/documents`) | Any user ("remove your own", §3.2) | — | Admin (A-060) |
| Upload size | 5 MB (US-04 AC3) | 2 MB, multipart cap 3 MB (§3.1, §3.3) | 2 MB (§3.2) | — | 2 MB (A-060) |
| Model timeout | 15 s (US-10) | 8 s, 1 retry (§4.3) | stop at 30 s (§4.5) | 10 s connect, 30 s total, 2 retries (§5.1) | 15 s, 2 retries (A-015) |
| Agent step limit | — | 8 nodes (§4.5) | — | — | 6 steps and 30 s (A-016) |
| Does the model choose tools? | — | **Never** (ADR-010) | — | — | **Yes**: "tool chosen ... reason given by the model" (A-016, A-017) |
| Leave drafting path | Chat draft -> Submit (US-12) | LangGraph interrupt -> `/confirm` with `proposal_hash` -> internal create (§4.5) | Chat says "Review and send", opens **`/leave/new` pre-filled**; normal form submit (§4.4) | — | Workflow "interrupt for human approval, save, notify" (A-021); M2 says "the workflow pauses; the manager approves" |
| Leave states | Pending | pending, approved, rejected, cancelled | + "Cancellation pending" chip | — | **Draft**, Pending, Approved, Rejected, Cancelled (A-020) |
| Cancel approved leave | COULD (§3) | allowed if in the future (§3.3) | designed as normal (§3.5) | — | in cut order |
| Core tables | — | `users`, `departments`, `holidays` | — | — | `people`, `teams`, `public_holidays` (A-010) |
| Endpoints | — | `/api/v1/leave/balance`, `/api/v1/leave/requests`, `/api/v1/calendar` | — | `/api/admin/ai-usage` | `/me/leave-balance`, `/leave-requests`, `/teams/me/calendar` |
| Calendar range | — | 92 days public, 31 internal | — | — | 62 days |
| MCP tool names | `check_leave_balance`, `list_calendar` | `get_leave_balance`, `list_team_calendar`, `propose_leave_request`, **`submit_leave_request`** | — | allow `check_leave_balance`, `list_calendar`; deny `request_leave`, `approve_leave`, `add_calendar_entry` | `check_leave_balance`, `list_team_calendar` |
| AI log table | request log | `ai.request_log`, **no question text** (§4.8) | admin "Show question" button and a "Most refused questions" list with question text (§3.8) | `ai_call_log`, `ATLAS_LOG_TEXT=sample` stores 1 in 20 answers (§5.1) | — |
| Streaming | — | single JSON `AskResponse`, max 200 tokens, verified before return (§3.3, §4.3) | streamed tokens with a caret, "Writing, not checked yet" (§4.5) | — | — |
| Answer `generator` value | — | `llm` / `extractive` | `model` / `extractive` | — | — |
| Error shape | — | custom `{error:{code,...}}`, RFC 9457 rejected (ADR-013) | — | `api/CLAUDE.md`: "ProblemDetails errors" | — |
| .NET style | — | EF Core migrations | — | "Controllers -> Services -> Repositories", "migrations ... numbered `NNN_name.sql`" | "minimal API" (A-010) |
| Source of AI rules | — | — | — | `CLAUDE.md` is the source, `AGENTS.md` points to it | `AGENTS.md` holds the rules, `CLAUDE.md` points to it (A-003), and `AGENTS.md` is created again at W4 D2 (A-038) |
| Agents | — | — | — | architect, dotnet-dev, python-ai-dev, web-dev, eval-engineer, qa, cr, sr, docs-writer, task-manager | uses `devops` and `ui-ux-designer` (§1.2), which 04 does not define |
| Ticket IDs and branches | US-xx | — | — | `T<nn>`, `feature/T<nn>-...` | `A-001`... , `wave/0-setup` ... |
| ADR location | `docs/DECISIONS.md` | `docs/adr/ADR-0NN-` | — | `docs/decisions/ADR-NNNN-` with different numbering and content | `docs/DECISIONS.md` |
| OpenAPI file | — | — | — | `docs/openapi.json` | `contracts/atlas-api.openapi.json` + `contracts/ai-service.openapi.json` |
| Eval runner and size | ~40 cases | ≥30, 25% unanswerable (R5) | — | `evals/run_evals.py`, `evals/runs/` | `evals/run.py`, `evals/results/`, 80 cases |
| Keep-alive | — | "**do not run a keep-alive pinger on both**" (§8) | — | — | keep-warm ping every 10 min in windows, daily otherwise (§4.7) |
| Staging | — | one DB, 2nd project for staging | — | — | `atlas-staging` + `atlas-prod`, four Render services |

The most serious ones: **who may upload**, **does the model choose tools**, **the leave drafting path**, and **question text in logs**. Each changes security, not just naming.

Missing pieces (in no document):
- How judges sign in (section 4.1).
- A seeded "demo mode" or role switcher for the video.
- Who owns the single contract file that resolves the table above.
- What happens to `pending_days` when a request is cancelled (02 has the column; no rule).
- Time zones for dates (leave is in local dates; Gemini quota resets at Pacific midnight; the server is UTC).
- Data retention for `request_log` and `audit_log` on a 500 MB database.

---

## 4. Technical risks I could check

| Claim or assumption | Status | Finding |
|---|---|---|
| **Supabase magic link for every user and for judges** (01 US-01, 02 §1.2, 03 §3.1) | **CHECKED: real problem, missed by all five documents** | Supabase's built-in email sender is limited to about **2 emails per hour** and is meant only for the project's own team members; custom SMTP is needed for anything else ([Supabase rate limits](https://supabase.com/docs/guides/auth/rate-limits), [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)). Demo users Eva, Max and Ada, and any judge, cannot reliably get links. Fix: set up a free custom SMTP sender (needs a domain you control), or add email + password sign-in for seeded demo accounts only (05 §4.4 already plans this for staging smoke tests), shared through the official channel |
| Render free = 512 MB RAM, 0.1 CPU, sleeps after 15 min | CHECKED in 02 §8 (render.com/docs/free) | Agreed. Note 05 R5 says "embedding model plus torch"; 02 uses `fastembed` (ONNX, no torch). `vector-lab/requirements.txt` lists `langchain`, `langgraph`, `langchain-text-splitters`, `fastembed` **unpinned**. fastembed avoids torch, which helps, but `langchain` + `langgraph` + onnxruntime + bge-small + pypdf + python-docx in 512 MB is **UNCERTAIN**; measure peak RSS in Sprint 0 as 02 R3 says. Drop the full `langchain` package (only the text splitter is needed) |
| Chained cold start | 02 R1 | Two sleeping services, each "about one minute" to spin up (02 §8), plus loading the embedding model. The 5 s tool timeouts (02 §4.5) and the 60 s delegation token (02 §1.6, R9) will fire on the first call. Strong reason to remove the chain |
| Render 750 free hours per workspace | CHECKED in 02 §8 | Four services (05 §4.5) plus a keep-warm ping every 10 minutes (05 §4.7) can approach the cap if the windows are long; then **all** free services are suspended. Host production only |
| Supabase session pooler on 5432 for prepared statements | CHECKED in 02 §8 | Correct choice for Npgsql and psycopg. Also: LangGraph's Postgres checkpointer with psycopg needs `autocommit=True` (LIKELY); test it in Sprint 0 if the checkpointer stays |
| pgvector ≥ 0.8.0 on new Supabase projects | UNCERTAIN (02 marks UNVERIFIED) | LIKELY yes by now, but it is one SQL line; do it in A-007 as planned |
| Gemini free tier | **CHECKED: worse than the plan assumes** | Google no longer publishes free numbers; recent reports put current Flash free tiers near **5 RPM and 20 requests per day** per project ([rate-limits page](https://ai.google.dev/gemini-api/docs/rate-limits), [forum: "Free Tier 20 RPD Is Too Limited"](https://discuss.ai.google.dev/t/gemini-3-8-flash-free-tier-20-rpd-is-too-limited-for-practical-evaluation/180609)). If true, an 80-case real-model eval (05 A-067) takes **4 days**, a per-user cap of 150 asks/day (02 §3.6) is meaningless, a weekly `eval-real` job plus demo rehearsals will exhaust it, and the agent's `parse` node competes with answers for the same quota. Plan: pick the model with the highest free RPD in AI Studio (Flash-Lite class), cut the real-model eval to 20 to 25 cases, and make extractive answers the honest default with Gemini as an upgrade |
| Free-tier prompts used by Google | CHECKED in 02 §4.3 | Correct; synthetic data only. Good |
| 03 copy "Written by Gemini 2.0 Flash" | UNCERTAIN | Do not name a model in UI copy; read it from the response |
| `disableBypassPermissionsMode` at the top level of `.claude/settings.json` (04 §2.2) | **CHECKED: wrong place** | The settings reference lists it as **`permissions.disableBypassPermissionsMode`** ([settings reference](https://code.claude.com/docs/en/settings-reference.md)). At the top level it is likely ignored or reported as a settings warning |
| `enableAllProjectMcpServers`, `enabledMcpjsonServers` in project settings | CHECKED | Valid keys, may be set in project settings (same page) |
| Deny rule syntax `Bash(git push --force*)`, `Read(**/.env)` | LIKELY valid; UNCERTAIN on edge cases | Docs show `Bash(npm run test *)` and `Read(./.env)` forms ([settings](https://code.claude.com/docs/en/settings)). Wildcard deny rules can be dodged (04 §2.3 knows this, hence `guard-bash`). Committed `allow` rules only apply after folder trust; `deny` applies at once (same page). 04's plan to test each rule on day one is right |
| Hook field `statusMessage`, block via `permissionDecision: "deny"` JSON | `permissionDecision` LIKELY correct; `statusMessage` UNCERTAIN | Run `claude doctor` after writing the file, as 04 says |
| 04 deny list vs 02 tool names | **Real gap** | 04 denies `mcp__atlas-tools__request_leave` and `approve_leave`, but 02's write tool is called **`submit_leave_request`**. The deny rule would not match. Only `--read-only` would protect it. Fix by having no write tool on MCP at all |
| CodeQL needs a public repo | LIKELY correct | Code scanning on private repos needs paid GitHub Code Security |
| SonarCloud needs a public repo (04 §4.1 "Free only while the repo is **public**"; §8 step 1 makes the repo public for this) | **CHECKED: not true** | SonarQube Cloud's free plan covers **private** projects up to 50k lines of code ([Sonar: the new free tier](https://www.sonarsource.com/blog/the-new-sonarqube-free-tier-is-here/), [subscription plans](https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans)). So "public for Sonar" is not a reason. The real public-repo reasons are CodeQL and branch protection on a free account (LIKELY: protected branches on private repos need a paid plan). Ask the mentor whether a public company-hackathon repo is allowed before deciding |
| `repo-settings.yml` reading branch protection with the workflow token (04 §4.1) | UNCERTAIN, likely fails | Reading branch protection needs admin rights; the default `GITHUB_TOKEN` LIKELY cannot. It would need a personal token secret, which adds a secret for little score. Replace with a one-time owner screenshot plus `gh api` output saved by the owner |
| Required checks include `sonarcloud` (04 §4.2) | Risk | Dependabot PRs do not get normal Actions secrets (LIKELY), so `SONAR_TOKEN` is missing and the required check fails; every Dependabot PR blocks. Make Sonar non-required |
| .NET 10, Python 3.12, Node 20 | Fine | Node 20 reached end of life in 2026 (LIKELY); use Node 22 |

---

## 5. Security review of the threat model (02 §5)

The threat model is above average. These are the gaps:

1. **Account creation through magic link (missed).** Supabase `signInWithOtp` creates a user for any email unless sign-ups are disabled or `shouldCreateUser: false` is set (LIKELY). 01 US-01 AC2 asks for "no account is created", but no threat row or test covers it. Add T24 with a test against the real project settings.
2. **Document poisoning by employees (under-rated).** 02 §3.3 lets any user upload to their own departments and choose `visibility` (`department` or `org`). An employee can publish a fake "Leave policy" to the whole organisation, and Atlas will cite it with full confidence. LLM04 in 02 §5.3 says "citations show the source document so a reader can judge it", which does not help a user who trusts Atlas. Fix: only `hr_admin` uploads, or employee uploads are `department` only and marked "unreviewed" until HR approves.
3. **Question text and the admin view (contradiction = risk).** 02 §4.8 stores no question text; 03 §3.8 shows "Most refused questions" with text and a "Show question" reveal; 04 §5.1 stores 1 in 20 answers. Pick one. Recommended: no text stored; "most refused" shows counts by refusal code only.
4. **Leave reason and decision note in prompts.** The agent's parse step and any "answer about leave" path could feed `reason` (500 chars of user text) to the model. A-027 tests "a leave reason containing instructions", but 02 does not say whether reasons ever reach a prompt. State it: they never do.
5. **Zero-width and Unicode tricks in the upload screen.** 02 §4.7 relies on 8 regex patterns. Normalise text (NFKC, strip zero-width and bidi control characters) before screening and before chunking; 05 A-027 tests it but 02 does not design it.
6. **docx and pdf parsing in the same process as the service.** The zip-bomb and page limits in T12 are good. Also run extraction with a memory limit or in a subprocess; on 512 MB one bad PDF crashes the only instance (DoS, A8).
7. **Citation passage view.** 03 §3.2 renders passages at `/documents/:id#p-3`. Make sure the passage endpoint applies the same department filter as retrieval and returns 404 for others (T8 covers ids, not passage numbers).
8. **Supabase JWT verification method.** 02 T1 says "signature (Supabase signing keys)". New Supabase projects use asymmetric signing keys with a JWKS endpoint; older ones use a shared HS256 secret (LIKELY). Decide which and test key rotation, or a key change logs everyone out silently.
9. **CSV export of the audit log (03 §3.8).** CSV injection: cells starting with `=`, `+`, `-`, `@` must be escaped.
10. **`ATLAS_OWNER_OVERRIDE=1` (04 §2.3).** Claude can set this itself in a Bash command (`ATLAS_OWNER_OVERRIDE=1 git commit ...`), which would bypass `guard-bash`'s protected-file check (04 §2.3 reads it from the environment of the hook). `guard-bash` must deny any command that sets that variable, and `protect-files` should read a file the owner creates outside the repo, not an environment variable.
11. **Git hooks setup needs `git config core.hooksPath`**, but 04 denies `Bash(git config *)` for Claude. That is fine (owner runs it), but say so in the setup script, or Claude will "fix" it another way.
12. **Rate limits are in memory and per instance** (02 §3.6). They reset on every Render restart and every cold start, which on the free tier is often. Gemini protection must therefore rely on the service-wide token bucket, not the per-user limit. Persist the daily counters in Postgres (one row per user per day).

What 02 gets right and should be kept: identity only from the server (02 §1.7), no approve route reachable by the AI (§3.4), 404 for foreign objects (T8), append-only audit with a trigger (T15), the CSP that leaves the AI host out of `connect-src` (§5.4), no `dangerouslySetInnerHTML` (T19).

---

## 6. The 10 most important changes before the repo is created

| # | Severity | Change | Concrete fix |
|---|---|---|---|
| 1 | **Blocker** | Confirm who evaluates Atlas and when | The guide's deadline (30 Oct 2026) has passed. Owner asks the mentor: programme capstone, later hackathon round, or both; real date; whether the guide's weights apply; whether a public repo is allowed. Write the answer at the top of `TASKS.md`. Until then, plan for the capstone |
| 2 | **Blocker** | One contract that resolves section 3 | Before any code: one file `docs/API-CONTRACT.md` (or the master plan) that fixes folder names, role names (`employee`, `manager`, `admin`), who uploads (admin only), size (2 MB), timeouts, step limit, leave states, endpoints, MCP tool names, log fields. Every other part points to it and stops repeating numbers |
| 3 | **Blocker** | Free C: and choose "no local Docker" | A-002 first. Remove Testcontainers from the local path and from the `Stop` hook (04); use the native Postgres on D: locally and service containers in CI (05 §4.2) |
| 4 | **Blocker** | Fix sign-in for demo users and judges | Supabase built-in email: about 2 per hour, team only. Add custom SMTP on a free sender **or** password sign-in for seeded demo accounts only; disable public sign-up; add a test that an uninvited email creates no user |
| 5 | **High** | Cut the cold-start chain and the delegation-token stack | Web calls the AI service directly for ask/upload with the Supabase JWT (verified by the AI service via JWKS); the AI service reads leave data only through Core with that same user token. Drop ES256, `jti`, `proposal_hash`, service key. Keep "AI DB role cannot read `core`" and "no approve route" |
| 6 | **High** | One leave path, the form | Adopt 03 §4.4: the agent (fixed LangGraph graph, model only fills a schema, ADR-010) produces a draft; the form pre-fills; the employee presses Send; the manager approves in Core. Remove the interrupt/resume, the internal create endpoint and the MCP write tool. Rewrite A-016/A-017 so the model never picks a tool |
| 7 | **High** | Re-plan Gemini around about 20 requests a day | Spike first (A-007): record the real RPD/RPM from AI Studio. Choose the model with the largest free daily quota. Extractive answers are the default and the tested path; real-model eval 20 to 25 cases spread over days; no weekly scheduled real-model job; no per-user cap above the project cap |
| 8 | **High** | Shrink the AI setup to what will be used and proven | 5 agents, 5 skills (3 vendored, 2 own), 4 commands, 3 tested Claude hooks, `permissions.disableBypassPermissionsMode` in the right place, deny rules tested on day one with output saved. Delete every name from `CLAUDE.md` that does not exist yet |
| 9 | **Medium** | Honest hours and a smaller docs and CI set | Re-estimate with the reduced scope ticket by ticket; add tickets for anything kept from 02 and 04 that has none today. 12 docs, 3 workflows, Sonar non-required, no `repo-settings` workflow. Replace the "4.35" claim with "target 3.6 to 4.0, to be checked by running the audit prompt on the repo at the end of each week" |
| 10 | **Medium** | Close the security gaps in section 5 | Admin-only uploads (or department-only, unreviewed), no question text anywhere, Unicode normalisation before screening, passage endpoint access test, CSV escaping, block `ATLAS_OWNER_OVERRIDE` from Bash, persistent daily rate counters |

Smaller items worth doing on the way: pin `vector-lab` requirements into a lock file before the import commit; Node 22 instead of 20; add a 20-second "AI failure caught and what changed" shot to the demo; host production only and use the local stack as non-production.

---

## 7. Verdict

**Go with changes.** The product idea is right for the guide: small, useful, one human-gated action, honest refusals, and the Ask screen design is the strongest part of the whole plan. The safety core (identity from the server, no approve route for the AI, department filter in SQL, append-only audit, evaluation gate with zero-tolerance injection cases) is worth keeping exactly. But the five documents describe five slightly different systems, the 80.5-hour estimate does not pay for parts 02 and 04, and the design spends its complexity on things the evaluator weighs little (ES256 delegation, two human gates through a graph interrupt, 24 docs, 10 agents, 7 workflows) while two things that decide the demo are unplanned or broken: judges cannot sign in with Supabase's default email, and the Gemini free tier is likely about 20 requests a day. Fix the six blockers and highs in section 6 first, write one contract that ends the naming fights, then create the repo. If the owner cannot get an answer on the deadline and evaluator within a day, build for the programme capstone and treat the hackathon score as a bonus.

Sources checked today:
- [Supabase auth rate limits](https://supabase.com/docs/guides/auth/rate-limits), [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [Gemini API rate limits](https://ai.google.dev/gemini-api/docs/rate-limits), [Gemini forum: free tier 20 RPD](https://discuss.ai.google.dev/t/gemini-3-8-flash-free-tier-20-rpd-is-too-limited-for-practical-evaluation/180609)
- [Claude Code settings](https://code.claude.com/docs/en/settings), [Claude Code settings reference](https://code.claude.com/docs/en/settings-reference.md)
- [SonarQube Cloud free tier](https://www.sonarsource.com/blog/the-new-sonarqube-free-tier-is-here/), [SonarQube Cloud subscription plans](https://docs.sonarsource.com/sonarqube-cloud/administering-sonarcloud/managing-subscription/subscription-plans)
- Render, Supabase pooler, pgvector and Vercel facts: as cited in part 02 §8 (not re-checked by me)
