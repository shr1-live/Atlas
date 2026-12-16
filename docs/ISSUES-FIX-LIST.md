# Atlas issues fix list (2026-12-16)

Status words: **done** (code and tests in this pull request), **open** (not changed yet), **owner** (needs the owner). Nothing here was run against real GitHub or a real sign-in.

| # | Issue | Cause found | Fix | Status |
|---|---|---|---|---|
| 1 | Atlas Fixer: `gh repo fork failed:` followed only by help text (a constant failure) | `gitops.gh` showed the text before `USAGE`, or the last 400 characters of the help when nothing came first, so the real reason was lost. `gh repo fork` also depends on flag handling | Fork with `gh api -X POST repos/<owner>/<repo>/forks`, wait until `repos/<login>/<repo>` answers, then push to it. A help-only failure now says there was no reason and how to see it. 4 new tests in `fixer/tests/test_gh_fork.py` | **done** (FX-1). Not tried against real GitHub: it would create a real fork |
| 2 | `/ask` "does not work, I don't know why" | The page returns 200 and both services report `ok`. A real question needs a sign-in, so the failure was not reproduced. Likely causes: the free AI server was asleep (Core showed `ai: asleep`), or no `GEMINI_API_KEY`, so answers are plain extracts | A cloud check runs at 6:30pm IST on 2026-12-16 (public page and health only). The exact message shown on screen is still needed | **open** |
| 3 | Core logs `libgssapi_krb5.so.2: cannot open shared object file` about 20 seconds after every start | The Npgsql database driver probes for Kerberos (GSS) and the image has no such library. Harmless, but it is an `error` line on every start | Turn GSS encryption off in the Npgsql connection settings, or accept the noise | **open** (FX-3) |
| 4 | Core logs ASP.NET Data Protection warnings on every start (keys not persisted) | Keys live in the container and are lost at each restart | Check whether anything needs them (cookies, antiforgery). If not, say so in the docs; if yes, store them in the database | **open** (FX-3) |
| 5 | Free servers sleep, so the first request after quiet time is slow or fails | Render free tier. The web app already retries by itself ("Atlas is waking up") | A free external ping every 10 minutes (an uptime checker), set up by the owner | **owner** |
| 6 | No access policy on `ai.request_log` in Supabase | The run was declined for Claude. Ask still works (stats writes never break a request), but the AI quality page cannot record | Run the policy loop from `002_ai_service_role.sql` | **owner** (FX-2) |
| 7 | AI service logs could not be read | The Render log service answered 503 at the time | Retry later | **open** (FX-3) |
| 8 | No real Gemini run and no `GEMINI_API_KEY` on Render | Owner step (UX-6) | Set the key, then run `python evals/run_evals.py --real-model` | **owner** |
| 9 | No GitHub Release page for v0.7.0 | The GitHub login Claude uses is read-only | Create it at https://github.com/shr1-live/Atlas/releases/new?tag=v0.7.0 | **owner** |
