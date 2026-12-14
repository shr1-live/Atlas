# Atlas handover and support guide

Owner: shr1-live. Last updated: 2026-12-14. Update when: a service, a limit, a role or a support step changes.

For the person who runs Atlas after the build. Plain steps first; the long procedures are in the files linked at the end.

## What you are taking over

| Part | Where it runs | Address |
|---|---|---|
| Web app | Vercel | https://atlas-wheat-eta.vercel.app |
| Core API (people, leave, approvals, setup, audit) | Render | https://atlas-d2ir.onrender.com |
| AI service (upload, ask, leave draft, AI stats) | Render | https://atlas-ai-vjt0.onrender.com |
| Database and sign-in | Supabase | one project; `core` and `ai` schemas |
| Code | GitHub | https://github.com/shr1-live/Atlas |

All are on free plans. Render services sleep after 15 minutes without traffic, so the first request after a pause can take about a minute. The web app wakes both at sign-in.

## Who can do what

| Role | Can |
|---|---|
| Employee | Add documents to their own department, ask, request leave, see own requests and the team calendar |
| Manager | Also approve or reject direct reports' requests (never their own) |
| Admin | Also invite people, edit setup (company, departments, leave types, holidays), read the audit log, export it as CSV, read the AI quality page |

Roles and departments live in the database. Nobody can change their own role.

## Daily and weekly care

| When | Check | How |
|---|---|---|
| Daily | Both services are up | Open `/health/ready` on the Core API and the AI service. Expect `"status":"ok"` with the database up. |
| Weekly | AI quality | Admin, then **AI quality**. Watch refusals by reason, slow answers (p95) and errors. |
| Weekly | Flagged documents | Admin, **Documents**. A flagged document is hidden from answers until an admin reads it and clears or removes it. |
| Weekly | Audit | Admin, **Audit log**, then **Export CSV** if you need a copy. |
| Weekly | Supabase is awake | Supabase free pauses a project after about 7 days with no use. Open the app once a week. |

## Common problems

| Symptom | Likely cause | What to do |
|---|---|---|
| Sign-in or the first question is slow | A free service was asleep | Wait a minute and try again |
| "Not in your documents" for a question you expect to work | The document is not uploaded, is flagged, belongs to another department, or the wording is far from the text | Check the Documents page; try the "Search in" box to pick the document |
| Answers quote a passage instead of writing one | No Gemini key is set on the AI service | Set `GEMINI_API_KEY` on Render (owner step). Nothing else changes. |
| An upload is refused | Too big, too many chunks, no readable text (a scanned PDF), or a limit: 5 uploads a minute and 20 documents per person | Read the message on screen; scanned PDFs need text first |
| A person cannot sign in | No invite, or the invite expired | Admin, **Users**, create a new invite |
| Leave request cannot be approved | You are not the requester's manager, or it is your own request | An admin may decide only when the person has no manager |

## Security rules to keep

- Keys and passwords live only in the host dashboards (Render, Vercel, Supabase). Never put one in the repository or in a chat.
- The AI service has no route that creates, approves or rejects leave. Keep it that way; a CI test checks it.
- Only synthetic or approved text should be sent to a model. The free Gemini tier may be used by Google.
- If a key leaks, rotate it in the host and redeploy. Steps: [RUNBOOK.md](RUNBOOK.md), "Key and incident notes".

## Release and rollback

- Order: feature branch, then `develop01`, then `main`. A merge into `main` deploys all three services and gets a version tag and a changelog entry ([RELEASING.md](RELEASING.md)).
- Rollback: on Render, open the service, **Events**, and redeploy the previous deploy. On Vercel, open the project, **Deployments**, and promote the previous one. The database is not rolled back by this; a schema change needs its own plan. The drill is written in [RUNBOOK.md](RUNBOOK.md) and has **not** been run yet.
- Backup: Supabase free has limited backups. A `pg_dump` note is in the runbook. A restore drill has **not** been run yet.

## Known limitations

| Limit | Detail |
|---|---|
| No written answers yet | Needs the Gemini key; until then answers quote the best passage. No real-model quality result exists. |
| No OCR | A scanned PDF with no text layer is refused. |
| Free-tier ceilings | 512 MB memory on Render, 500 MB database on Supabase (shared with other apps). The numbers measured for large files are in [evidence/w5-hardening.md](evidence/w5-hardening.md). |
| Stats before the database log | The AI quality page says whether its numbers survive a restart (it shows its source). |
| No rollback or restore drill | See above. |
| No Playwright suite in CI | Browser checks were run by hand; unit and accessibility tests run in CI. |
| Calendar shows approved leave only | The manager "Show pending" switch is not built (ADR-0044 needs a decision). |

## Support path

1. Check the health addresses above.
2. Check the AI quality page and the audit log.
3. Search [RUNBOOK.md](RUNBOOK.md) and [GO-LIVE.md](GO-LIVE.md).
4. If it is a code problem, open an issue on GitHub with the time, the page, and the request id shown in the error (never a password or a key).

More: [PRODUCT.md](PRODUCT.md) (what it does), [ARCHITECTURE.md](ARCHITECTURE.md) (how it fits together), [API-CONTRACT.md](API-CONTRACT.md) (routes), [SECURITY.md](../SECURITY.md) (security policy), [CAPSTONE-BRIEF.md](CAPSTONE-BRIEF.md) (the brief).
