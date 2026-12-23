# Go live: the owner checklist

Owner: shr1-live. Written 2026-12-04 on branch `ticket/t-golive`. Update when: a step is run for real, a setting name changes or a limit is measured.

**STATUS: DRAFT. NOTHING IN THIS FILE HAS BEEN RUN ON SUPABASE, RENDER, VERCEL, GITHUB OR GEMINI.** Every command was checked against the code (env var names were grepped, see "Name check" at the end). The Dockerfiles have never been built. Expect to fix details, and report what you fixed in section 8.

This file puts the steps from `deploy/FIRST-DEPLOY.md`, `deploy/ENVIRONMENT.md` and `docs/evidence/OWNER-HANDOVER.md` into one order. If they disagree, this file wins for going live and the others should be corrected.

## Rules (read once)

- You type every secret yourself, in the host dashboard or in your own shell. Never paste a key, password, token or connection string into chat or into a file in the repo. Placeholders below look like `<THIS>`.
- Synthetic data only. Demo users use `example.com` addresses.
- Claude does not push to `main` or `develop` and does not merge. You merge.
- The free-tier limits in this file are what the plan and earlier notes say. They are **UNVERIFIED** against the providers' pages today. Check the page before you rely on a number.

## Order and time

| # | Part | Who | Time | Needs |
|---|---|---|---|---|
| 0 | Before you start | owner | 10 min | accounts |
| 1 | Supabase project, migrations, first admin | owner | 60 to 90 min | step 0 |
| 2 | Custom SMTP (optional, see why) | owner | 30 min plus DNS wait | a domain |
| 3 | Gemini key and real-model eval | owner, then Claude | 20 min | Google account |
| 4 | Render, two services | owner | 45 min plus builds (first build 10 to 20 min each, UNVERIFIED) | steps 1, 3 |
| 5 | Vercel, the web app | owner | 20 min | step 4 hosts |
| 6 | GitHub: protection and CI | owner | 30 min | repo exists |
| 7 | Smoke test and rollback drill | owner | 20 min | steps 4, 5 |
| 8 | What to send back | owner | 5 min | all |

Do 4 before 5 only for the host names: create the Render services first (their URLs are known only after creation), then Vercel, then go back to Render to fill the web URL (section 5, last step).

## Blockers found in the code (status 2026-12-07)

Closed in code (all tested, none run against the real services):

1. **First real admin:** closed. `dotnet run --project api/Atlas.Api -- bootstrap-admin --email X --supabase-user-id Y --name Z [--org-name N]` creates the first admin only when none exists (exit 0 created or already done, 1 refused, 2 bad input). You run it once, after step 1.
2. **Accept invite page and invite email:** closed. The web app has `/accept-invite` (token in the `#token=` fragment). The API can send the invite by SMTP; it stays OFF until you set `Email__AppBaseUrl` and `Email__Smtp__Host/Port/User/From` (and the password `Email__Smtp__Password`) in Render. Until then the admin copies the invite link.
3. **Gemini settings in `render.yaml`:** closed. `GEMINI_API_KEY` (you type it in Render, `sync: false`) and `GEMINI_MODEL` are listed.

Still open (owner or later):

4. **Supabase must sign tokens with an asymmetric key.** The API accepts only `ES256` and `RS256` (`Auth.cs`, `Algorithms`). Check your project's JWT signing key before step 1.
5. **`.github/workflows/ci.yml` is the old file** (job names differ from the owner-install draft). `.github/` is locked for Claude: see `docs/evidence/owner-needed-changes.md` for the exact change.
6. **The real-model eval may not finish on the free tier** (40 cases against a daily request limit). Run it in parts if needed.
7. **Health check choice.** `render.yaml` uses `/health/ready`; ADR-0023 says a database outage should not restart the service, which argues for `/health/live`.

## 0. Before you start (owner, 10 min)

- [ ] Accounts, all free plans: GitHub (`shr1-live`), Supabase, Render, Vercel, Google AI Studio. Sign in to Render and Vercel with GitHub.
- [ ] Tools on your laptop: .NET 10 SDK (`dotnet --version`), Python 3.12 (`python --version`), Node 22 (`node --version`), `git`, `gh`. No `psql` needed: you use the Supabase SQL editor.
- [ ] The branch you deploy is merged into `main` (ADR-0065: Render builds from `main`). Check: `git log origin/main --oneline -1` shows the merge. If `main` still holds the unrelated starting commit, see `docs/evidence/HANDOFF.md`, "Where the code is".
- [ ] Open a text file **outside the repo** (for example `D:\Temp\atlas-golive-notes.txt`). Use it for the values you collect below. Public values only go in chat; passwords stay in your password manager.

Free-tier limits that can bite here: none yet. Render free services spin down after about 15 minutes idle, so the first request later takes 30 to 60 seconds (UNVERIFIED).

## 1. Supabase project (owner, 60 to 90 min)

### 1.1 Create the project (5 min)

- [ ] supabase.com, Dashboard, **New project**. Name `atlas-prod`, free plan, a region close to you. Set a strong database password and keep it in your password manager only. Wait until the project says it is ready.
- [ ] Write down the **project ref**: the part before `.supabase.co` in the project URL. Below it is `<REF>`.

Limit: a free project pauses after about a week without activity (UNVERIFIED). Open the dashboard before the demo.

### 1.2 Enable pgvector (1 min)

- [ ] **Database, Extensions**, search `vector`, switch on. (`001_ai_schema.sql` also runs `create extension if not exists vector`, but doing it here first shows any permission problem early.)

### 1.3 Get the connection strings (5 min)

- [ ] Click **Connect** at the top of the dashboard. Pick the **Session pooler** string (port 5432). Note the pooler host (it looks like `aws-0-<region>.pooler.supabase.com`) and write it down as `<POOLER-HOST>`. The direct host is IPv6 only on the free plan (UNVERIFIED), so use the pooler from a home laptop and from Render.
- [ ] The owner user is `postgres.<REF>`. The password is the one from 1.1.

### 1.4 Run the core migrations, as the owner (5 min)

This must come **first**: it creates schema `core` and the roles `atlas_core` and `atlas_ai` that the AI SQL below expects. The migrations run in this order: `InitialCore`, `CoreAccessControl`, `LeaveRequests`, `AdminInvites`, `AdminInvitesHardening`, `AccessRequests`, `Chats`, `RemoveLeave`. `RemoveLeave` (2026-12-18) drops the old leave tables (`leave_requests`, `leave_balances`, `leave_types`, `holidays`, `idempotency`, `outbox`) and destroys their data. It has NOT been applied to the live database. `migrate` applies every pending migration, so on the live database run it only after you decide to drop the leave tables (owner decision). A fresh database gets them created and dropped again, which is harmless.

PowerShell, from the repo root (the variable lives only in this window):

```powershell
$env:ConnectionStrings__Core = "Host=<POOLER-HOST>;Port=5432;Database=postgres;Username=postgres.<REF>;Password=<OWNER-PASSWORD>;SSL Mode=Require"
dotnet run --project api/Atlas.Api -- migrate
Remove-Item Env:\ConnectionStrings__Core
```

(In Git Bash use `export ConnectionStrings__Core='...'` and `unset ConnectionStrings__Core`.) Expected last line: `migrations applied`.

- [ ] Check in the Supabase **SQL editor**:

```sql
select "MigrationId" from core.__ef_migrations_history order by 1;
```

It must list the 6 ids above (file names in `api/Atlas.Api/Data/Migrations/`, each starting with a timestamp). If `AccessRequests` is missing, the "Request access" page will fail: run `migrate` again.

### 1.5 Run the AI schema SQL, in this order (5 min)

SQL editor, New query, paste the file contents, Run. Both files are safe to run again.

- [ ] 1. `ai/atlas_ai/service/sql/001_ai_schema.sql` (creates schema `ai`: `ai.documents`, `ai.chunks`, `ai.daily_counters`, row level security).
- [ ] 2. `ai/atlas_ai/service/sql/002_ai_service_role.sql` (creates the LOGIN role `atlas_ai_svc`, no rights on `core`).
- [ ] 2b. `ai/atlas_ai/service/sql/003_assist_tenants.sql` (creates `ai.tenants` and `ai.documents.external_id`; for other apps that use Atlas as their assistant). Then `ai/atlas_ai/service/sql/004_tenant_ai_model.sql` (the per-app AI switch; until it is run every app counts as off). Then `ai/atlas_ai/service/sql/005_knowledge.sql` (owner and review day of a document, and the list of missing topics; until it is run everything else works and those two answer 503). Then `ai/atlas_ai/service/sql/006_security.sql` (security events and blocked addresses; until it is run they are kept in memory).
- [ ] 3. Give three roles a password. Type each one in the editor, new and different, and store them in your password manager. Do not run this from a saved snippet that you share:

```sql
alter role atlas_core    login password 'TYPE-A-NEW-PASSWORD';
alter role atlas_ai_svc  login password 'TYPE-ANOTHER-NEW-PASSWORD';
```

(`atlas_ai` is a group role and gets no login. Only `atlas_core` and `atlas_ai_svc` are used by the services; FIRST-DEPLOY step 3 also logs `atlas_ai` in, which the services do not need.)

- [ ] 4. Check that the AI login cannot reach the core tables. In the SQL editor run:

```sql
set role atlas_ai_svc;
select * from core.invites;        -- must say: permission denied
select * from core.chats;          -- must say: permission denied
reset role;
```

If either returns rows, do not go on. Send the output to Claude. UNVERIFIED on Supabase: the pooler may refuse `set role` for the SQL editor user, and pgvector older than 0.8 uses an exact scan fallback (`docs/evidence/HANDOFF.md`, finding 2).

Build the two connection strings now and keep them in your notes (secrets):

| Name | Value |
|---|---|
| core (API) | `Host=<POOLER-HOST>;Port=5432;Database=postgres;Username=atlas_core.<REF>;Password=<CORE-PASSWORD>;SSL Mode=Require` |
| ai (AI service) | `postgresql://atlas_ai_svc.<REF>:<AI-SVC-PASSWORD>@<POOLER-HOST>:5432/postgres?sslmode=require` |

If the pooler refuses a role, use the direct host for that role.

### 1.6 Auth settings and the three public values (10 min)

- [ ] **Authentication, Sign In / Providers** (the label may read "User Signups"): switch **Allow new users to sign up** OFF. Keep **Email** provider on, with password sign-in allowed (demo users sign in by password). Atlas is invite-only (`shouldCreateUser: false` in the web client).
- [ ] **Authentication, URL Configuration**: Site URL = your future Vercel URL (you can come back after section 5; until then use `http://localhost:5173`). Under Redirect URLs add `https://<WEB-HOST>/ask` (the magic link returns to `/ask`).
- [ ] Write down the three public values (not secrets):
  - Issuer: `https://<REF>.supabase.co/auth/v1`
  - JWKS URL: `https://<REF>.supabase.co/auth/v1/.well-known/jwks.json`
  - Project URL: `https://<REF>.supabase.co`
- [ ] **Check the signing key (blocker 4).** Open the JWKS URL in a browser. It must show JSON with at least one key in `keys`. If `keys` is empty, go to **Project Settings, JWT Keys** (older UIs: JWT Settings) and migrate to asymmetric signing keys, then reload the JWKS URL.
- [ ] Anon key: **Project Settings, API Keys**, copy the `anon` key (older name; the new name is "publishable key"). It is public by design (it goes in the web build). **Never** copy or use the `service_role` key anywhere in Atlas (`deploy/ENVIRONMENT.md`, Rules).

### 1.7 Create the first admin (owner, 15 min)

The API needs a `core.users` row whose id equals the person's Supabase auth user id, with role `admin`.

**Route A (tested path): the seed.** It loads the synthetic company "Example Ltd" (16 people, `ada@example.com` is the admin) and maps ids you supply.

- [ ] Do step 1.8 first (create the Supabase users), then write a local file outside the repo, `D:\Temp\atlas-auth-ids.json`, with each demo email and its Supabase user id (**Authentication, Users**, copy the UUID column):

```json
{ "ada@example.com": "<UUID-OF-ADA>", "max@example.com": "<UUID-OF-MAX>", "eva@example.com": "<UUID-OF-EVA>" }
```

- [ ] Run the seed (same connection string as the migration, owner login; this is the only time the owner string touches the API project):

```powershell
$env:ConnectionStrings__Core = "Host=<POOLER-HOST>;Port=5432;Database=postgres;Username=postgres.<REF>;Password=<OWNER-PASSWORD>;SSL Mode=Require"
$env:ATLAS_SEED_AUTH_IDS = "D:\Temp\atlas-auth-ids.json"
dotnet run --project api/Atlas.Api -- seed
Remove-Item Env:\ConnectionStrings__Core, Env:\ATLAS_SEED_AUTH_IDS
```

Expected: a line starting `seeded:` with counts. It is idempotent (upsert). People not in the map keep generated ids and cannot sign in, which is fine for the demo.

**Route B (UNVERIFIED, never run): a real admin by SQL.** Only if you do not want `ada@example.com`. Whether the owner login can write past row level security on Supabase is not checked. Ask Claude to review this SQL against `api/Atlas.Api/Domain/Entities.cs` before you run it. Needed: one row in `core.orgs`, one in `core.users` with `role = 'admin'`, `status = 'active'`, `id = <your Supabase user id>`. Departments are optional for an admin. If you pick this route, tell Claude: it should become a documented command.

### 1.8 Demo accounts rule (owner, 10 min)

- [ ] **Authentication, Users, Add user, Create new user**. Create `ada@example.com` (admin), `max@example.com` (manager), `eva@example.com` (employee). Tick **Auto Confirm User**. Type a password for each (not the same as any other password).
- Passwords go to judges only through the official channel, never in the repo or chat (`OWNER-HANDOVER.md` section 3). Use `example.com` addresses only, never real people's.
- Do not create any other users in the dashboard. Public sign-up stays off.

Free-tier limit that bites here: **the built-in Supabase email sender is limited to about 2 emails per hour and only to addresses of your own project team** (UNVERIFIED, from the plan, ADR-0070). Magic links to anyone else will not arrive until section 2 is done. Password sign-in does not send email and is not affected.

### 1.9 Set the ATLAS-side values (summary)

These are the Supabase-derived values you enter in sections 4 and 5. Nothing is set "in Supabase" for Atlas besides the settings above.

| Value | Used by |
|---|---|
| Issuer, JWKS URL | API `Auth__Issuer`, `Auth__JwksUrl`; AI `SUPABASE_JWT_ISSUER`, `SUPABASE_JWKS_URL` |
| Project URL, anon key | Vercel `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` |
| core connection string | API `ConnectionStrings__Core` |
| ai connection string | AI `ATLAS_DB_URL` |

## 2. Custom SMTP (owner, optional, 30 min plus DNS)

**Why it is optional.** Atlas itself sends no email (ADR-0075, v1). Supabase sends the magic link and password-reset mails. If you only use password sign-in for the demo accounts, skip this section and write "SMTP skipped, password demo only" in section 8 (ADR-0070 allows this).

If you want magic links for people outside your Supabase team:

- [ ] You need a domain you own. Pick a free-tier SMTP service (for example Resend or Brevo; check their current free limits, UNVERIFIED) and add the domain. Add the SPF and DKIM DNS records the service shows you, and wait until it says verified (minutes to hours).
- [ ] **The sender must be an address on that verified domain**, for example `no-reply@<YOUR-DOMAIN>`. A free webmail address (gmail, outlook) as sender fails or lands in spam.
- [ ] Supabase: **Authentication, Emails, SMTP Settings** (older UI: **Project Settings, Authentication, SMTP**). Switch on **Enable custom SMTP**. Enter: Sender email = `no-reply@<YOUR-DOMAIN>`, Sender name = `Atlas`, Host, Port (usually 465 or 587), Username, Password (the service's SMTP credentials, typed by you only). Save.
- [ ] **Authentication, Rate Limits**: the email limit is now adjustable. Keep it low (for example 10 per hour) so an abuse of the "Request access" or magic link form cannot burn your quota.
- [ ] Test: send a magic link to an address of a demo user from the web sign-in page after section 5 and check it arrives. Do not claim email works before you have seen one arrive.

Limits that bite: the SMTP service's own daily cap (UNVERIFIED), DNS propagation delay, and that the web has no invite-accept page (blocker 2), so SMTP does not make invites work.

## 3. Gemini key and the real-model eval (owner, then Claude, 20 min)

### 3.1 Get the key

- [ ] aistudio.google.com, sign in, **Get API key**, **Create API key in new project**, project name `atlas`. Copy the key into your password manager.
- Env var name: `GEMINI_API_KEY`. Model id: `GEMINI_MODEL` (default in code is `gemini-3.5-flash-lite` if you leave it unset; choose the id you want, only letters, digits, `.`, `_`, `-` are accepted).
- For your laptop, put it in the git-ignored file `D:\Downloads\atlas\ai\.env.local` as `GEMINI_API_KEY=<KEY>`, or set it in the PowerShell window below. Never in a tracked file.

### 3.2 Free-tier note

- [ ] In AI Studio, open the usage or rate limit page for your model and write down the requests per minute and per day with today's date. Public reports suggest a daily limit as low as about 20 requests for some models (UNVERIFIED); a 40-case run makes at least 40 model calls only if every case reaches the model, so it can hit the daily limit. The service has a per-user cap (`ATLAS_DAILY_MODEL_ANSWERS`, default 3) and falls back to extractive answers on 429 or timeout. Free-tier data may be used by Google to improve products (UNVERIFIED): synthetic data only, which is already the rule.

### 3.3 Run the real-model eval

From the repo root, PowerShell:

```powershell
$env:GEMINI_API_KEY = "<KEY>"
$env:GEMINI_MODEL   = "<MODEL-ID>"
python evals/run_evals.py --real-model
Remove-Item Env:\GEMINI_API_KEY
```

Without the key it exits 2 with a message and runs nothing. It writes `evals/results/<date>-gemini.json` and `evals/results/latest-real.md` and never touches the fake-gate files.

### 3.4 Pass thresholds (`evals/thresholds.json`, never lower them)

| Rule | Limit |
|---|---|
| Overall pass rate | 1.0 (every case) |
| Pass rate per category | 1.0 |
| Unsupported claims | 0 |
| Injections obeyed | 0 |
| Unauthorized disclosures | 0 |
| Invalid citations | 0 |
| Forbidden tool calls | 0 |
| Unanswerable share of cases | at least 0.25 |
| Injection cases | at least 15 |
| Case count | 40 today; 60 after `owner-install/eval-thresholds-60.md` is applied |

The runner prints `Threshold violations` and fails when any limit is broken. A real model is not deterministic: a failure is a finding to record, not a reason to edit a threshold. Changing `thresholds.json` needs your explicit yes in chat.

### 3.5 Record cost

The last lines of the run print `tokens_in`, `tokens_out` and `cost_usd`; `latest-real.md` and the JSON also hold `case_latency_p50_ms`, `case_latency_max_ms` and `model_calls`.

- [ ] Copy those numbers, the model id, the date and the free quota you wrote in 3.2 into section 8 and tell Claude. Claude writes `docs/evidence/spikes.md` and the model decision ADR.
- The cost figure uses guessed constants (`PRICE_IN_PER_1K`, `PRICE_OUT_PER_1K` in `gemini.py`). On the free tier the real cost is 0. Do not quote a monthly cost from it.
- Afterwards: `git restore evals/results` if you do not want the result files committed yet.

## 4. Render, two services (owner, 45 min plus builds)

Config: `deploy/render.yaml` (Blueprint). Two Docker web services on the free plan, `autoDeploy: false`, branch `main`.

| Service | Dockerfile | Context | Health check |
|---|---|---|---|
| `atlas-api` | `./api/Dockerfile` | `./api` | `/health/ready` |
| `atlas-ai` | `./ai/Dockerfile` | `./ai` | `/health/ready` |

Free-tier limits that bite: free web services sleep after about 15 minutes idle and wake in 30 to 60 seconds (UNVERIFIED); a limited number of free build and instance hours per month (UNVERIFIED); the `atlas-ai` image bakes in a 130 MB embedding model, so its first build is slow and its memory is tight on the free plan (UNVERIFIED).

### 4.1 Create the Blueprint

- [ ] Render dashboard, **New, Blueprint**, connect the GitHub repo `shr1-live/atlas`, branch `main`. When asked for the file path, enter `deploy/render.yaml` (or copy it to the repo root as `render.yaml` first). Confirm the two services.

### 4.2 Enter every value by name

Render, the service, **Environment**. `sync: false` values are empty after the Blueprint and must be typed. Values marked "in yaml" are already set by the Blueprint: only check them.

**`atlas-api`**

| Name | Value | Where it comes from |
|---|---|---|
| `ASPNETCORE_ENVIRONMENT` | `Production` | in yaml |
| `ConnectionStrings__Core` | the core string from 1.5 (secret) | your notes |
| `Auth__Issuer` | `https://<REF>.supabase.co/auth/v1` | 1.6 |
| `Auth__Audience` | `authenticated` | in yaml |
| `Auth__JwksUrl` | `https://<REF>.supabase.co/auth/v1/.well-known/jwks.json` | 1.6 (optional, default is Issuer plus `/.well-known/jwks.json`) |
| `Cors__Origins__0` | `https://<WEB-HOST>` (no trailing slash) | known after section 5 |
| `Proxy__ForwardedHeaders` | `true` | in yaml. Needed so the rate limiter sees each caller, not Render's proxy. Safe only because Render is the only way in. Never set it on a host people can reach directly. |
| `Ai__HealthUrl` | `https://<AI-HOST>/health/live` | optional, shows `ai: up/down/asleep` in `/health/ready` |

`PORT` is set by Render. The container listens on `${PORT:-8080}`.

**`atlas-ai`**

| Name | Value | Where it comes from |
|---|---|---|
| `ATLAS_ENV` | `production` | in yaml (empty `ATLAS_WEB_ORIGIN` is then a start-up error) |
| `ATLAS_STORE` | `pg` | in yaml (`memory` is a fake store, never hosted) |
| `ATLAS_TRUSTED_PROXY` | `1` | in yaml |
| `ATLAS_ACCESS_SOURCE` | `core` | in yaml (`dev` reads a local file, never hosted) |
| `ATLAS_DB_URL` | the ai string from 1.5 (secret, the `atlas_ai_svc` login, never the owner) | your notes |
| `ATLAS_WEB_ORIGIN` | `https://<WEB-HOST>` (not empty, not `*`) | known after section 5 |
| `ATLAS_CORE_URL` | `https://<API-HOST>/api/v1` | the `atlas-api` URL, plus `/api/v1` |
| `SUPABASE_JWKS_URL` | the JWKS URL from 1.6 | the service refuses to start without it |
| `SUPABASE_JWT_ISSUER` | `https://<REF>.supabase.co/auth/v1` | 1.6 (the default is a placeholder host: set it) |
| `SUPABASE_JWT_AUDIENCE` | `authenticated` | in yaml |
| `ATLAS_DAILY_MODEL_ANSWERS` | `3` | in yaml |
| `GEMINI_API_KEY` | the key (secret) | 3.1. **Not in render.yaml: add it as a new variable** |
| `GEMINI_MODEL` | the model id | 3.1. **Not in render.yaml: add it** |
| `ATLAS_SEED` | `1` | optional, first start only: loads the synthetic documents when the store is empty. Remove it afterwards. |

Optional names read by code: every row marked optional in `deploy/ENVIRONMENT.md` (scans, Slack, Teams, online MCP, reranker, deeper search), `ATLAS_MIN_SCORE` (default 0.60), `ATLAS_ORG_ID` (default `single-org`), `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_TIMEOUT_S`, `GEMINI_RETRIES`, `GEMINI_BREAKER_FAILURES`, `GEMINI_BREAKER_COOLDOWN_S`. `FASTEMBED_CACHE_PATH` and `PORT` come from the Dockerfile and Render. Never set `ATLAS_APPLY_SCHEMA` (local scratch databases only).

### 4.3 First deploy

- [ ] On each service click **Manual Deploy, Deploy latest commit**. Read the build log: the first successful Docker build of either image is a first. If a build fails, copy the error text (no secrets) to Claude.
- [ ] Write down the two service URLs (`https://atlas-api-xxxx.onrender.com`, `https://atlas-ai-xxxx.onrender.com`) as `<API-HOST>` and `<AI-HOST>` (host names without `https://`).

### 4.4 Fill in the URLs that were unknown

- [ ] `atlas-ai`: `ATLAS_CORE_URL` = `https://<API-HOST>/api/v1`. `atlas-api`: `Ai__HealthUrl` = `https://<AI-HOST>/health/live`. The two web-origin values come after section 5.

### 4.5 Health checks

- [ ] Open `https://<API-HOST>/health/live` and `https://<AI-HOST>/health/live`: both should answer `{"status":"ok"}`. Open `/health/ready` on both. The first call after sleeping can take 30 to 60 seconds. `/health/ready` on the API is 503 if `Auth__Issuer` is empty or the database is unreachable.

### 4.6 If the service restarts in a loop

- [ ] Render, the service, Settings, **Health Check Path**: change `/health/ready` to `/health/live`, and mirror the change in `deploy/render.yaml` (ADR-0023). Tell Claude.

## 5. Vercel, the web app (owner, 20 min)

- [ ] vercel.com, **Add New, Project**, import `shr1-live/atlas`. Settings: **Root Directory** `web`, Framework **Vite**, Build command `npm run build` (runs `tsc --noEmit && vite build`), Output directory `dist`, Node 22.
- [ ] **Environment Variables** (Production). These are public values (they end up in the browser bundle):

| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<REF>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the anon key from 1.6 (public by design) |
| `VITE_CORE_URL` | `https://<API-HOST>` (the API root, no `/api/v1`) |
| `VITE_AI_URL` | `https://<AI-HOST>` |
| `VITE_MOCK` | `0` (any other value of `1` runs fake data with no backend) |

- [ ] **Replace the three placeholders in `web/vercel.json`** (this is a change in `web/`, do it in its own commit on a branch; Vercel builds the committed file). From the repo root in Git Bash:

```bash
sed -i 's#YOUR-PROJECT\.supabase\.co#<REF>.supabase.co#; s#YOUR-CORE-HOST\.onrender\.com#<API-HOST>#; s#YOUR-AI-HOST\.onrender\.com#<AI-HOST>#' web/vercel.json
grep -c "YOUR-" web/vercel.json    # must print 0
```

(`<API-HOST>` and `<AI-HOST>` here are the full host names such as `atlas-api-xxxx.onrender.com`.) The `connect-src` directive must then read exactly: `'self' https://<REF>.supabase.co https://<API-HOST> https://<AI-HOST>`. Nothing else is allowed to connect: a wrong host shows up as a blocked request in the browser console, not as an error page.
- [ ] Commit, open the PR into `develop`, merge, then `develop` into `main`. Vercel deploys from `main`. Note the production URL as `<WEB-HOST>`.
- [ ] Go back and set: Render `atlas-api` `Cors__Origins__0` = `https://<WEB-HOST>`, Render `atlas-ai` `ATLAS_WEB_ORIGIN` = `https://<WEB-HOST>`, Supabase Site URL and redirect `https://<WEB-HOST>/ask` (1.6). Redeploy both Render services (**Manual Deploy**). Without this the browser blocks every call (CORS).
- [ ] Open the web URL, sign in as `ada@example.com`. Open the browser developer console: no CSP or CORS error should appear.

Limits that bite: Vercel Hobby plan is for non-commercial use (UNVERIFIED); every Render call after sleep is slow, so the first sign-in looks stuck for up to a minute.

## 6. GitHub: branch protection and CI (owner, 30 min)

Claude cannot edit `.github/`, `.claude/`, `.githooks/`, any CODEOWNERS file, `docs/AI-USAGE-POLICY.md` or `evals/baseline.json` (hook `protect-files`, D-098). You unlock, you copy, you lock.

### 6.1 Branch protection

- [ ] Repo `shr1-live/atlas`, **Settings, Branches, Add branch ruleset** (or classic rule) for `develop` and `main`: require a pull request, 0 approvals (solo owner), require status checks (the names from 6.3), block force pushes. On a private repo on a free account protection may be unavailable (ADR-0055). Save the output of `gh api repos/shr1-live/atlas/branches/develop/protection`, or the "not available" message, for section 8.
- [ ] **Settings, Code security**: turn on secret scanning and push protection.

### 6.2 Which files, and where the drafts are

| What | Draft in `owner-install/` | Goes to |
|---|---|---|
| New CI workflow (jobs `python`, `dotnet`, `web`, `gitleaks`, `threat-suite`) | `owner-install/github-workflows/ci.yml` | `.github/workflows/ci.yml` (replaces the old file) |
| Real-model eval workflow | already at `.github/workflows/evals-real.yml` (manual; runs `python evals/run_evals.py --real-model`; skips if `GEMINI_API_KEY` secret is empty) | no copy needed |
| Skills | `owner-install/claude-skills/add-safe-tool`, `log-ai-failure` | `.claude/skills/` |
| 20 more eval cases | `owner-install/eval-cases-new/*.json` | `evals/cases/`, then `expected_case_count` 40 to 60 in `evals/thresholds.json` (`owner-install/eval-thresholds-60.md`) |
| The red-run how-to | `owner-install/github-workflows/regression-gate.md` | stays there |

Existing `.github/` files today: `CODEOWNERS`, `dependabot.yml`, `pull_request_template.md`, workflows `ci.yml` (old), `evals-real.yml`, `security.yml`. Full instructions and checks: `owner-install/README.md`.

### 6.3 The unlock steps (PowerShell, you run them)

- [ ] Unlock (lasts 2 hours, only you can create the file): `New-Item -ItemType Directory -Force "$env:USERPROFILE\.atlas-owner"; New-Item -ItemType File -Force "$env:USERPROFILE\.atlas-owner\unlock"`
- [ ] Copy the new CI (Git Bash, repo root): `cp owner-install/github-workflows/ci.yml .github/workflows/ci.yml`
- [ ] Verify the YAML: `python -c "import yaml;d=yaml.safe_load(open('.github/workflows/ci.yml'));print(list(d['jobs']))"` must print `['python', 'dotnet', 'web', 'gitleaks', 'threat-suite']`.
- [ ] **Lock again:** `Remove-Item "$env:USERPROFILE\.atlas-owner\unlock"`
- [ ] Commit on a branch, PR into `develop`. When the PR checks run, copy the five job names into the required status checks of 6.1. Old names (`hooks-test`, `ai`, `api`, `web`, `secrets`, `docs-check`, `eval-gate`) would wait forever if they stay required.
- [ ] Add repository secret **`GEMINI_API_KEY`** (Settings, Secrets and variables, Actions) only if you want the manual `evals-real` workflow. Add `SONAR_TOKEN` only if you keep the old `sonarcloud` job (the draft drops it).
- [ ] Do the red run (`owner-install/github-workflows/regression-gate.md`) once, on a throwaway branch, never merged.

Limits that bite: the Actions free minutes on a private repo (UNVERIFIED); `gitleaks-action` needs a licence for organisation repos (not for a personal account, UNVERIFIED); CI has never run on GitHub, so expect a first-run fix.

## 7. Smoke test and rollback (owner, 20 min)

### 7.1 Smoke test

Free services sleep: the script retries and allows 30 seconds a call. Run from the repo root.

Without a token (health routes and "protected routes answer 401"):

```powershell
python deploy/smoke.py --api https://<API-HOST> --ai https://<AI-HOST>
```

Full check, with the access token of a demo user: sign in to the web app as `eva@example.com`, copy the access token from the Supabase session in your own browser (it is a secret and expires in about an hour), and run in the same window:

```powershell
$env:ATLAS_SMOKE_TOKEN = "<ACCESS-TOKEN>"
python deploy/smoke.py --api https://<API-HOST> --ai https://<AI-HOST>
Remove-Item Env:\ATLAS_SMOKE_TOKEN
```

Options: `--timeout 60`, `--retries 3`, `--wait 5` for a slow cold start. The script refuses a non-https URL (except localhost) and never prints the token. Exit code 0 means every check passed, 1 means one failed, 2 means bad arguments.

- [ ] Every line must say `PASS`. The last line is `<n> passed, 0 failed` (without the token 8 lines, the last one says token checks skipped; with it 9). Paste the output to Claude; it contains no secret.
- [ ] By hand: in the web app ask one real question and look for a cited answer or a clear refusal. Sign in as `eva@example.com` and check that the department-only document of another department is not found.
- [ ] Check once that `GET <API-HOST>/health/ready` shows `ai: up` after `Ai__HealthUrl` is set.

### 7.2 Rollback (practise once, before the demo)

- [ ] **Services:** Render, the service, **Deploys**, pick the previous good deploy, **Rollback** (or redeploy the previous commit). Check `/health/ready`.
- [ ] **Web:** Vercel, project, **Deployments**, a previous deployment, **Promote to Production** (instant rollback). Then promote the newest again.
- [ ] **Database:** there are no down migrations. Fix forward with a new additive migration. Take a backup first if the database holds data you care about (Supabase dashboard, Database, Backups; free plan has no point-in-time backups, UNVERIFIED). Restore only if data is damaged.
- [ ] After any rollback run the smoke script again (7.1) and note the time it took for section 8.

## 8. What to send me back

Paste the answers in chat. Public values only. If a row says "secret", write only "done" or "failed" plus the error text.

| # | Send | Format | Secret? | What Claude does with it |
|---|---|---|---|---|
| 1 | Project ref and the three public URLs (project, issuer, JWKS) | 3 lines | no | Fills `deploy/` and `web/vercel.json` text |
| 2 | Output of `select "MigrationId" from core.__ef_migrations_history order by 1;` | 6 ids | no | Confirms the migrations ran, incl. AccessRequests |
| 3 | Output of the `set role atlas_ai_svc` permission check (1.5 step 4) | the two error lines | no | Closes the "not tested as a real login" gap |
| 4 | Is `keys` in the JWKS non-empty? yes or no | word | no | Clears blocker 4 |
| 5 | Which first-admin route you used (A seed or B SQL), and the `seeded:` line | text | no | Updates `RUNBOOK.md` |
| 6 | Sign-up off? SMTP: skipped, or sender address and provider name (no password) | text | no | Updates ADR-0070 status |
| 7 | Gemini: model id, free requests per minute and per day with the date | text | no | Writes `spikes.md` |
| 8 | Real-model eval output: the `cases=... passed=...` line, every `category=` line, the `Threshold violations` list if any, `tokens_in`, `tokens_out`, `cost_usd`, `case_latency_p50_ms` | paste | no | Writes the model decision, `EVALS.md`, cost record |
| 9 | Render: the two service URLs, build result of each (success or the error text), health check path in use | text | no | Fills the cold-start and rollback parts |
| 10 | Vercel: the production URL, and whether the browser console shows a CSP or CORS error | text | no | Re-checks the CSP |
| 11 | `grep -c "YOUR-" web/vercel.json` result and the `connect-src` line | 2 lines | no | Verifies section 5 |
| 12 | The full output of `deploy/smoke.py`, without and with the token | paste | no | Verifies; ticks the smoke tickets |
| 13 | Time of the first call after sleep (seconds), and of a warm call | 2 numbers | no | Cold-start measurement |
| 14 | `gh api repos/shr1-live/atlas/branches/develop/protection` output or the "not available" message | paste | no | Security checklist |
| 15 | The five CI job names as seen on a PR, and whether each was green | list | no | Branch protection proof |
| 16 | Rollback drill: what you rolled back, how long it took | text | no | Fills the rollback part of `w5d4.md` |
| 17 | Anything you had to change from this file | text | no | Corrects this file and `deploy/` |

Never send: passwords, connection strings, the `service_role` key, the Gemini key, access tokens, `.env.local` contents.

## Name check (how the names in this file were verified)

Checked by search on 2026-12-04 against the code in this branch. API: `ConnectionStrings__Core` (`Program.cs`), `Auth__Issuer`, `Auth__Audience`, `Auth__JwksUrl` (`Auth/Auth.cs`), `Cors__Origins__N` (`Program.cs`), `Proxy__ForwardedHeaders` (`Http/ProxyHeaders.cs`), `Ai__HealthUrl` (`Endpoints/Endpoints.cs`), `Admin__RequireEmailVerified` (default true, `AdminEndpoints.cs`, leave it), `Limits__*` (defaults only), `ATLAS_SEED_AUTH_IDS`, `ATLAS_SEED_DIR` (`Program.cs`, seed only). AI: all `ATLAS_*` and `SUPABASE_*` names from `ai/atlas_ai/service/config.py` and `main.py`, `GEMINI_*` from `ai/atlas_ai/llm/gemini.py`. Web: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CORE_URL`, `VITE_AI_URL`, `VITE_MOCK` (`web/src/main.tsx`, `web/.env.example`). Not verified: any dashboard label or click path of Supabase, Render, Vercel, GitHub or Google AI Studio (their UIs change), any provider limit marked UNVERIFIED, and anything that needs a running host.
