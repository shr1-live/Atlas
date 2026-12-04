# Owner handover: everything only the owner can do

Written 2026-12-01 on branch `ticket/x-w5`. This is one checklist. Claude cannot do these steps: they need your accounts, your machine settings, your words or your merge. Each item has the exact command or click and what Claude does next.

Rules that apply to every item:

- Never paste a key, password, token or connection string into chat or into a file in the repo. Keys go in `ai/.env.local` (git-ignored) or in host settings that you enter by hand. Tell Claude only "done" or "failed" and the error text without the secret.
- Claude does not push to `main` or `develop` and does not merge. You merge. Claude gives the compare link.
- Tick a box only when the check on its line is true. Claude ticks the matching ticket in `TASKS.md` with the proof you report.

For the ordered go-live steps (Supabase, SMTP, Gemini, Render, Vercel, GitHub, smoke test, what to send back) use [`../GO-LIVE.md`](../GO-LIVE.md); this page is the full list of owner items.

Ticket numbers are the ones in `TASKS.md`. Plan numbers are in `../plan/00-master-plan.md` section 7.

## 1. Decisions (answer in chat)

- [ ] **A-001 Confirm decisions.** Answer the questions in `../plan/00-master-plan.md` section 7: (1) deadline and evaluator, (2) public or private repo, (4) folder and name, (5) hours per day, (14) licence. Click or command: none, reply in chat. Claude next: writes your answers at the top of `TASKS.md`, flips the matching ADR status in `../decisions/README.md` (ADR-0055 repo visibility, ADR-0056 licence, ADR-0066 name and folder, ADR-0067 deadline, ADR-0068 hours), adds the licence file if you choose one, and applies the cut order if the deadline is short.
- [ ] **A-002b Free space on C:.** Free at least 10 GB, then run `powershell -File scripts/check-machine.ps1` and tell Claude the PASS, WARN and FAIL counts. Last recorded run: 10 PASS, 6 WARN, 1 FAIL (C: 0.14 GB free). Claude next: prints the `setx` lines for caches not yet on D:, updates `RUNBOOK.md`.
- [ ] **A-009 gitleaks and git hooks.** Install gitleaks at user level, then in the repo run `gitleaks version` and `git config core.hooksPath .githooks`. Test: stage a fake key such as a made-up `AIza...` string in a scratch file and check the commit is blocked, then unstage and delete the file. Claude next: records the output as proof, runs `gitleaks detect` over the full history and fills the "secrets" lines of the security checklist in `w5d4.md`. Today this is **Not run** (gitleaks is not installed).
- [ ] **A-010 Postgres 16 with pgvector on D:.** Install natively on D: (no Docker). Check: `psql --version`. Claude next: runs `dotnet test api/Atlas.sln` and `python -m pytest ai/tests -q` with `ATLAS_TEST_DB` and `ATLAS_TEST_PG=1` against it, so the Postgres tests no longer depend on the throwaway server on port 64085.
- [ ] **A-102 Live hook check.** Start Claude inside the Atlas folder and do the 5 steps in `guardrail-tests.md`. Tell Claude whether each step was blocked as written. Claude next: records the result in that page. The 100 hook tests passed on 2026-12-01; the live check has not been done.

## 2. GitHub repository (A-100)

- [ ] **Create the empty repo `shr1-live/atlas`.** Visibility is your answer to A-001 item 2. Command (after `gh auth login` as `shr1-live`): `gh repo create shr1-live/atlas --private` or `--public`, then in the repo folder `git remote add origin https://github.com/shr1-live/atlas.git`. Check: `git remote -v` shows origin. Claude next: pushes only feature branches (never `main` or `develop`), gives compare links `https://github.com/shr1-live/atlas/compare/develop...<branch>?expand=1`, and watches the first CI run.
- [ ] **Default branch `develop`, branch rules.** Settings, Branches. PR required, 0 approvals for a solo owner, required checks, no force push. If the repo is private on a free account, protection may be unavailable (ADR-0055 and `../../SECURITY.md` "Honest limits"). Save the `gh api repos/shr1-live/atlas/branches/develop/protection` output, or the not-available message, and tell Claude. Claude next: writes it into the security checklist.
- [ ] **Turn on secret scanning and push protection** (Settings, Code security). Claude next: records the setting as evidence.
- [ ] **Merge the work branches.** The worktree branches (`ticket/*`, `integration/week3-clean`) are not pushed. You decide the merge order. Claude next: gives one compare link per PR and does not merge.

## 3. Keys and hosted accounts (A-007)

Follow `../plan/00-master-plan.md` section 7 items 9 to 12. Free plans only.

- [ ] **Gemini key.** Open Google AI Studio, sign in, "Get API key", new Google project named `atlas`. Write down the free requests per minute and per day shown for each Flash or Flash-Lite model, with today's date (Google may not show exact numbers). Put the key only in `D:\Downloads\atlas\ai\.env.local` as `GEMINI_API_KEY=...` and set `GEMINI_MODEL` to the model id you choose. Later add the key to Render and to GitHub Actions secrets yourself. Claude next: runs the commands in `w5d3.md` ("Commands that will run once the key exists"), writes `spikes.md`, runs the real-model eval (the service already builds the model from `GEMINI_API_KEY`, see `deploy/ENVIRONMENT.md`) and records quota, latency and cost.
- [ ] **Supabase project `atlas-prod`.** Sign in with GitHub, create the project. In Authentication: turn public sign-up **off**, turn email and password **on** for the demo users, add the site URL later. Tell Claude the public values only: project URL and JWKS URL (these are not secrets). Keep the anon key and the database connection strings in host settings. Claude next: runs the pgvector, JWKS and RLS spike, the uninvited-email test (A-093) and the Supabase part of B-142 and B-140.
- [ ] **Demo passwords.** In the Supabase dashboard set passwords for the three demo users (Eva, Max, Ada). Send them to judges only through the official channel, never in the repo or chat (plan item 11).
- [ ] **Custom SMTP for real invites (optional).** Built-in Supabase email is about 2 per hour and only for team addresses. If you own a domain, set a free SMTP sender and enter its credentials in Supabase. If not, say so: real invites are limited to team addresses and the demo uses password accounts only (plan item 12, ADR-0070).
- [ ] **Render and Vercel accounts** (free, sign in with GitHub). Create the services when Claude gives the settings list. Enter environment values by hand: for the AI service `GEMINI_API_KEY`, `GEMINI_MODEL`, `SUPABASE_JWKS_URL`, `SUPABASE_JWT_ISSUER`, `SUPABASE_JWT_AUDIENCE`, `ATLAS_WEB_ORIGIN`, `ATLAS_CORE_URL`, `ATLAS_STORE=pg`, `ATLAS_DB_URL`; for the API the connection string and auth settings (names are in `w5-wiring.md`). Claude next: smoke test, cold-start measurement, rollback drill.
- [ ] **Web CSP hosts.** `web/vercel.json` still has the placeholders `YOUR-PROJECT.supabase.co`, `YOUR-CORE-HOST.onrender.com` and `YOUR-AI-HOST.onrender.com` in `connect-src`. After the hosts exist, tell Claude the three public host names. Claude next: replaces them and re-checks the CSP.
- [ ] **Seed user ids.** After real Supabase users exist, give Claude the user id to role mapping through a local file, not chat, so the seed map `ATLAS_SEED_AUTH_IDS` can be set.
- [ ] **SonarCloud (optional).** Add `SONAR_TOKEN` yourself in GitHub secrets, or say you skip it.

## 4. Unlocks (protected files)

Claude cannot edit `.claude/`, `.githooks/`, `.github/`, any CODEOWNERS file, `docs/AI-USAGE-POLICY.md` or `evals/baseline.json` (hook `protect-files`, D-098, ADR-0072). Unlock lasts 2 hours and only you can create the file.

- [ ] **Unlock command (PowerShell, you run it):** `New-Item -ItemType Directory -Force "$env:USERPROFILE\.atlas-owner"; New-Item -ItemType File -Force "$env:USERPROFILE\.atlas-owner\unlock"`. **Lock again when done:** `Remove-Item "$env:USERPROFILE\.atlas-owner\unlock"`. Tell Claude which files to change.
- [ ] **`.github/workflows/evals-real.yml`:** runs `python evals/run_evals.py --real-model`. The option exists now (`evals/run_evals.py`, added with the Gemini hardening; it needs `GEMINI_API_KEY` and refuses to run without it). Not run for real yet, because no key exists. Nothing to unlock for it; check the first run when you have added the key as a GitHub Actions secret (section 3).
- [ ] **Missing CI jobs** (migration, keep-warm, commit-lint, license-check, e2e; listed in `TASKS.md` A-004). Unlock to let Claude add them after the repo exists.
- [ ] **`evals/thresholds.json` and `evals/baseline.json`.** Note: the hook protects `evals/baseline.json` (which does not exist yet), not `evals/thresholds.json`. Thresholds are guarded by the rule in `evals/CLAUDE.md` ("never lower a threshold") and by ADR-0057 and ADR-0058, not by the hook. If a real-model baseline is written, create `evals/baseline.json` under unlock. Claude never lowers a threshold to get green; any change to `thresholds.json` needs your explicit yes in chat.
- [ ] **Skills for A-003c** (`add-safe-tool`, `log-ai-failure`, vendored superpowers with licences) go under `.claude/`. Unlock, then Claude writes them.

## 5. ADR confirmations (marked "owner to confirm")

Read each file, then reply "confirmed" or give the change. Claude then changes the status line in the ADR and in `../decisions/README.md`. A changed decision gets a new ADR that supersedes the old one; the old file is not edited.

- [ ] ADR-0002 who approves (`../decisions/ADR-0002-who-approves.md`)
- [ ] ADR-0008 admin sees leave (read-only)
- [ ] ADR-0044 pending leave on the calendar (manager and admin switch)
- [ ] ADR-0055 repo visibility
- [ ] ADR-0056 licence (MIT recommended)
- [ ] ADR-0066 repo name and folder
- [ ] ADR-0067 deadline
- [ ] ADR-0068 hours
- [ ] ADR-0070 sign-in: the SMTP sender part
- [ ] **New, from W5 D2:** an admin cannot change the role or departments of an existing person (`PATCH /admin/users/{id}` takes `status` only). If you want that, say so and Claude writes a new ADR and the route (`w5d2-admin.md`).

## 6. Your own words

- [ ] **Programme sheet cells.** Each W3 to W5 row has a cell for you to write in your own words. Claude drafts the facts from the evidence pages; you rewrite them so that you can explain them. Format rule from your earlier work: short text, always a hyperlink (the reference file lives in the training API repo and was not checked from this branch). Status words must match `LEARNING-MAP.md`: never write Built for a row marked Studied or Gap.
- [ ] **One-minute explanations.** Each evidence page (`w3d1.md` to `w5d5.md`) says the owner explains in own words. Read the page, say the 1-minute text aloud once, and change any sentence you could not defend. Tell Claude which lines you changed.
- [ ] **Spot-check of 5 real answers** (A-067), after the real-model run: read the 5 answers Claude lists, mark each right or wrong, tell Claude. It writes the agreement rate.
- [ ] **Mentor review (A-057).** Send `../PRODUCT.md` (section "Capstone proposal") and `../plan/00-master-plan.md` summary to the mentor, or meet. Ask the section 7 questions. Save the reply text. Claude next: logs every requested change in `TASKS.md` as done or deferred and updates `w5d1.md`. Status today: **not done**.

## 7. Recordings and the submission

- [ ] **Wake the services** about 30 minutes before recording. `scripts/wake.ps1` is planned and does not exist yet; until it does, open the two `/health/ready` URLs in a browser. Claude writes the script once the hosts exist.
- [ ] **Demo video.** The plan says 5 minutes or less (`../plan/05-delivery-and-qa.md` A-075). Follow the 6 to 8 minute script in `w5d5.md` and use the marked 5-minute cut. Record in one or two takes. Check the length. Keep a backup recording of the local stack. Claude next: reviews the script against what was shown and lists any claim the video makes that the evidence does not support.
- [ ] **Screen recording of the core journey** (A-061, 1 minute) and one real email screenshot only if an email service is ever wired (not planned, D-052).
- [ ] **Submission ZIP.** `scripts/make-submission.ps1` does not exist yet. After Claude writes it, you run it, unpack in a new folder, run `git log --oneline | wc -l` and `gitleaks detect` on the copy, and tell Claude the counts. No `.env*`, keys, dumps, `node_modules` or `.venv` inside.
- [ ] **Judge access notes** go through the official channel, not the repo.
- [ ] **Rollback drill on hosting.** On Vercel use instant rollback, then forward again; on Render roll back the service. Claude cannot click these. Tell Claude the result and the time; it fills the rollback part of `w5d4.md` (currently **Gap**).
- [ ] **Notion day pages** if the programme asks for them: Claude drafts from the evidence pages, you check and publish.

## 8. What stays open until you do the above

| Blocked work | Needs |
|---|---|
| Real Gemini answers, quota, cost, latency, real-model eval, model choice (A-121, B-016, `w5d3.md`) | Gemini key (section 3) |
| Supabase sign-in, JWKS, pgvector on Supabase, hosted run (B-140, B-142) | Supabase project, Render, Vercel (section 3) |
| CI runs, branch protection, B-031 red-run proof | GitHub repo (section 2) |
| Secret scan evidence, hook-in-session proof | gitleaks and the live hook check (section 1) |
| Rollback validation, smoke on production | Hosting (section 3), your clicks (section 7) |
| Mentor-driven scope changes | Mentor reply (section 6) |
