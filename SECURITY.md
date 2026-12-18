# Atlas security

Owner: shr1-live. Last updated: 2026-11-30. Update when: auth, data, tools or dependencies change.

Source: `docs/plan/02-architecture-and-security.md` section 5 and the master plan decisions. This is a plan summary, not a claim of a finished system. The three guardrail hooks are built and had 100 tests pass on 2026-11-30. Product auth, SQL filters, rate counters and eval gates are still planned.

## Assets

The plan protects department-restricted documents, admin decisions, identities and roles, secrets, Gemini quota, audit integrity and service availability.

## Threat summary

STRIDE-lite rows from the threat table. Every proof in this table is planned unless the text says it ran.

| Row | Threat | Planned control and proof |
|---|---|---|
| TM1 | Forged or expired token | Core checks issuer, audience, signature, expiry and active user. Test: expired, wrong issuer, wrong key, disabled user get 401 or 403. |
| TM2 | Direct call to the AI service | Both services verify Supabase JWT; JWKS is planned. CORS allows the web origin only. Test: no token, forged token, expired token, wrong audience get 401. |
| TM3 | AI service acts at Core | No write route to Core. The service only reads the caller's own role and departments with the caller's own token. `atlas_ai` cannot write `core`. Tests check the route list and outbound calls. |
| TM4 | AI changes data without consent | The AI only answers. No create, change or delete call to Core exists in `ai/`. Atlas Code asks before every edit. Atlas Fixer opens a pull request only after approval. |
| TM5 | Agent or MCP approves something | No approve tool and no approve call in `ai/`. The MCP server has one read-only tool (`search_documents`). Only an admin approves access requests. CI grep and role tests are planned. |
| TM6 | Another department's document | Department filter is built from the database in SQL. A user filter can only narrow it. Cross-department ask, list and delete tests are planned. |
| TM7 | Tenant leak | `org_id` in every WHERE clause. Two-organisation test is planned. |
| TM8 | Existence leak | Foreign objects return 404. Document id tests are planned. |
| TM9 | Prompt injection in a document | Hidden orders are data. Screening and citation checks are planned. Attack suite must block or refuse 100% of cases. |
| TM10 | Model reveals prompt or other chunks | The model sees only allowed chunks. The prompt holds no secret. Attack cases check output. |
| TM11 | SQL injection | Parameterised SQL and a key regex for `filter_sql`. Existing filter tests and CodeQL are planned. |
| TM12 | Malicious upload | 2 MB file cap, 3 MB body cap, magic bytes, docx and pdf limits, 20 s timeout. Parsing in a subprocess is planned (A-095). Bad-file fixtures are planned. |
| TM13 | Gemini quota exhaustion | Per-user ask limit, daily counters in Postgres, project cap, extractive fallback. Cap and 429 tests are planned. |
| TM14 | Floods | Rate limits and body caps. Test: 121st request in a minute gets 429. |
| TM15 | User denies an admin action | Append-only audit with actor, kind, request id and a trigger against update or delete. DB test is planned. |
| TM16 | Secrets in repo, logs or errors | Host settings, gitleaks, `block-secrets`, generic 500 body, no headers in logs. CI and log-scrub tests are planned. |
| TM17 | Question text in logs | Question, answer and chunk text are never logged. Test is planned. |
| TM18 | Cross-site requests | CORS allow-list, bearer tokens only, no cookies. Preflight test is planned. |
| TM19 | XSS | React escaping, no `dangerouslySetInnerHTML`, CSP. Lint and web test are planned. |
| TM20 | Bad package | Lock files, Dependabot, `pip-audit`, `npm audit`, .NET vulnerable-package check, pinned model files. CI must fail on high findings. |
| TM21 | Over-broad database rights | Two runtime roles; `atlas_ai` has no rights on `core` tables and only SELECT on `core.v_user_access`. RLS on, public roles revoked. Permission test is planned. |
| TM22 | Lost update on shared rows | Two admins acting at once: one gets 409 (invites, access requests, user changes). |
| TM23 | Free tier pauses during demo | Daily read query keeps Supabase awake. Owner runs `scripts/wake.ps1` before a demo. Health page says "waking up". Checklist is planned. |
| TM24 | Anyone signs up with own email | Public sign-up off, `shouldCreateUser: false`, users only by admin invite. Test against the real project is planned (A-093). |

## Never cut

These rules come from the master plan and `plan/01-product-and-scoring.md`. They are not trade-offs.

- The AI never acts on its own. No approve route or tool is reachable from `ai/`. A person approves.
- Roles and departments come from the database. They never come from the request body or AI output.
- The department filter is in SQL. It is not a post-search filter in Python.
- Injection tests stay. The eval gate has zero tolerance for injection success, leaks and forbidden tool calls.
- Synthetic data only. No real customer, employer or people data. Only synthetic text goes to Gemini.
- Also never cut: server-side role checks, the request log, append-only audit, deployment, the 12 documents, disclosure and the video.

## Secrets handling

Keys are never written to a repo file, document, test, log or chat message.

| Item | Rule |
|---|---|
| Local values | `.env.local`, git-ignored. Owner enters them. |
| Host values | Render, Vercel, Supabase and GitHub Actions settings. Owner enters them by hand. |
| Names only in repo | `.env.example` lists `GEMINI_API_KEY`, `CORE_DB_URL`, `AI_DB_URL`, the Supabase migration connection string, `SUPABASE_URL` and the public anon key. |
| Guards | Deny rules on `.env*`; `block-secrets` hook; gitleaks in CI and pre-commit. |
| Logs | No bodies, headers, tokens, keys or `Authorization` header. Errors give a request id, not a raw exception. |
| Gemini key | Lives only on the AI service. The free tier may be used by Google, so only synthetic text is sent. |

## How to report an issue

When the repository exists, open a GitHub issue in `shr1-live/atlas`. Include the request id (`X-Request-Id`), what you saw and what you expected. Do not paste keys, tokens, `.env.local` values or personal data into the issue. For a secret or host setting, tell the owner through the official channel. The owner enters or rotates it by hand.

## Honest limits

- Branch protection is wanted on `main` and `develop`: PR required, 0 approvals for a solo owner, required checks except Sonar, no force push, default branch `develop`. If the repo stays private on a free account, protection is LIKELY unavailable (D-076, review not checked). Then the deny rules and owner-only merges are the real control. The owner saves the `gh api` output, or the not-available message, as evidence.
- gitleaks is not installed on this machine. The pre-commit hook has not run. No GitHub Actions workflow has run.
- The exact Gemini free quota and RPM/RPD are UNVERIFIED until A-007. Public reports suggest about 20 requests per day, but Google does not publish exact numbers. The project cap is measured quota minus 5 kept for demos.
- The AI service may not fit in Render free 512 MB with local embeddings. The 2 MB ingest memory spike is planned.
- Accepted risk D-097: an attacker who takes over the AI service with a user's token could try to call a Core admin route. Mitigations are that `ai/` holds no write client for Core, no approve code in `ai/`, a CI grep, 1 hour tokens and an audit row.
- No hosted staging. The local stack is non-production. No hosted production exists today.
