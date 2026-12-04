# Go-live gaps closed (branch ticket/u-golive-gaps)

Written 2026-12-04. Update when: a command or page below changes, or a step is run for real. This file complements `docs/GO-LIVE.md` (owned by branch `ticket/t-golive`, not edited here). Where the two disagree on the gaps below, this file is newer.

**Status: built and tested locally. NOT run on Supabase, Render, Vercel or Gemini. The Accept invite page was NOT opened in a real browser** (only vitest with jsdom and the mock API). The real sign-in, magic link return and `POST /api/v1/invites/accept` against a real Supabase token are UNVERIFIED.

## What changed

| # | Gap in GO-LIVE.md | Change |
|---|---|---|
| 1 | "The web app has no page to accept an invite" | New public page `/accept-invite` (`web/src/pages/AcceptInvite.tsx`). Linked from the sign-in page and from the admin Users page. |
| 2 | "No tool creates the first real admin" | New command `bootstrap-admin` (`api/Atlas.Api/Data/AdminBootstrap.cs`, wired in `Program.cs`). |
| 3 | `render.yaml` has no `GEMINI_API_KEY` or `GEMINI_MODEL`; `ENVIRONMENT.md` says the model is not wired | `deploy/render.yaml` lists both (`sync: false`); `deploy/ENVIRONMENT.md` lists all seven `GEMINI_*` names and says the service builds the model from the environment. |
| 4 | `OWNER-HANDOVER.md` says `--real-model` is missing | It exists (`evals/run_evals.py`, used by `.github/workflows/evals-real.yml`); note corrected. Also the stale "Claude wires the model" sentence. |
| 5 | `FIRST-DEPLOY.md` step 3 gives `atlas_ai` a login | Dropped. Checked: no code, Dockerfile, workflow or Blueprint connects as `atlas_ai`. The API uses `atlas_core`, the AI service uses `atlas_ai_svc` (step 4). `atlas_ai` stays a NOLOGIN group role. |

## 1. Accept invite page

Flow for a new person:

1. The admin approves an access request (or creates an invite) on the Users page. The page now shows the exact link to send: `<web origin>/accept-invite#token=<token>` (with a "Copy invite link" button), plus the plain token as before. The token is shown once. No email is sent by Atlas.
2. The person opens the link. The token is read from the URL fragment (`#token=`), put in the token field and removed from the address bar at once. A fragment is never sent to any server, so it stays out of host and proxy logs. The page has no analytics and never writes the token to the console (tested).
3. Step 1 on the page: sign in with the invited email. Password, or "Email me a link". The magic link comes back to `/accept-invite` (not `/ask`). The token is kept in this tab's `sessionStorage` only while the person waits for the link, and is cleared on success or a refusal. If the link opens in another browser or tab, paste the token into the field.
4. Step 2: the person presses "Accept invite". The page calls `POST /api/v1/invites/accept` with the Supabase access token as the Bearer token and body `{token, display_name?}`. 201 returns the new profile, and the page goes to Ask.
5. The page is rendered before the app shell, because a person without an account yet is signed in but `/api/v1/me` has nothing to return for them.

States (all from what the API really returns, see `docs/API-CONTRACT.md`):

| API answer | What the person sees |
|---|---|
| 404 `not_found` | One message: token mistyped, used, revoked or expired, or signed in with a different email than the invited one (shows the signed-in address). The API gives one answer on purpose, so the page cannot say which. |
| 409 `user_exists` | "You already have an Atlas account", link to Ask. |
| 401 | "Your session has ended. Sign in again." |
| 400 | Empty token is caught in the page; other 400 messages are shown. |
| 429, 5xx, network | The standard error notice with retry wording. |

The API only accepts the invite when the token's email is verified (setting `Admin__RequireEmailVerified`, default true). With Supabase magic links the email is verified by the link itself. With a password account the admin created in the dashboard, tick "Auto confirm user" or the accept will answer 404. UNVERIFIED against real Supabase.

Mock mode: `npm run dev:mock`, sign in with `new.hire@example.com` and any password, open `/accept-invite#token=demo-invite-token`.

Files: `web/src/pages/AcceptInvite.tsx`, `App.tsx`, `pages/SignIn.tsx` (link and an embedded mode), `pages/AdminUsers.tsx`, `pages/AccessRequests.tsx`, `api/types.ts`, `api/real.ts`, `api/mock.ts`, `auth/client.ts` (magic link return path, same-site paths only), tests in `web/src/test/acceptinvite.test.tsx`.

## 2. bootstrap-admin

After `migrate`, as the owner, from the repo root (PowerShell, the variable lives only in that window):

```powershell
$env:ConnectionStrings__Core = "<owner or atlas_core connection string>"
dotnet run --project api/Atlas.Api -- bootstrap-admin --email you@example.com --supabase-user-id <uuid> --name "Your Name" --org-name "Your Org"
Remove-Item Env:\ConnectionStrings__Core
```

`<uuid>` is the user's id in Supabase, Authentication, Users (the account must exist first; it is the `sub` of the person's token). `--name` defaults to the part of the email before the `@`, `--org-name` to `Atlas` (used only when no organisation exists yet).

Rules (all tested):

- Creates the organisation when none exists, and one active admin, only when no admin exists (any status, so a disabled admin also blocks it). Otherwise: refused, exit code 1.
- Same email and user id as the existing admin: nothing changes, "Nothing to do", exit 0 (safe to re-run).
- Never promotes an existing person: a non-admin with the same email or id is refused.
- Bad email, bad or empty uuid, names over 80 characters, unknown or valueless options: exit 2, nothing written.
- Writes one audit row (`system.bootstrap_admin`, actor kind `system`).
- The output holds the email, the user id, the organisation name and id. No connection string, password or token. (The EF Core command log lines that `dotnet run` prints in Development mode contain SQL only.)
- Two bootstraps at the same instant on an empty database: the database constraints hold and the loser is refused with a clear message.

The seed (`seed`) still loads only the synthetic people; it is for demos, not for the first real admin.

## Checks run (2026-12-04)

See the final report of the ticket for exact counts. Commands: `npx tsc --noEmit`, `npx vitest run`, `npm run build` in `web/`; `dotnet test api/Atlas.sln` with `ATLAS_TEST_DB` on port 64085; `python scripts/docs_check.py`; `python scripts/check-context.py`.
