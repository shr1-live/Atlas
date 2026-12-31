# Atlas product

Owner: shr1-live. Last updated: 2026-12-31. Update when: scope, roles or success criteria change.

This document describes the product. Dated plan files under `plan/` and the evidence pages are history: an earlier design had a leave workflow, and it was removed on 2026-12-18 (see `HISTORY-NOTE.md`). Atlas is not a leave system.

## Problem and product

People lose time searching policy files and asking the same questions again and again. AI tools often guess. Atlas is a company assistant that answers only from documents a person is allowed to read. Each answer has a verified source, or Atlas says the documents do not say.

Atlas has four parts:

1. **Ask your documents.** A person asks a question in plain words. Atlas searches only the documents that person may read, answers with a citation, and shows the passage. With no support it refuses honestly.
2. **Daily work.** A to-do list you can talk to, a check of offers or CVs against what you need (with the sentence that proves each answer, and no score), and questions about a picture.
3. **Admin tools.** Admins upload, flag and remove documents, set department access, invite users, manage users, read the audit log and see an AI quality page (counts, refusals, fallbacks, feedback).
4. **Developer tools.** Atlas Code (a coding agent that asks permission before every edit), Atlas Fixer (opens a pull request only after a person approves), a read-only MCP server (`search_documents`) and a browser extension that asks Atlas from any page.

The AI never takes a consequential action without a person's approval. Atlas Code asks before an edit. Atlas Fixer opens a pull request only after approval. In the AI service the model can change one thing only: the to-do list of the person who asks, and it never deletes (ADR-0080).

## Users and roles

Demo users: Eva (employee), Max (manager) and Ada (admin). Demo users sign in with email and password. Real users are invited by magic link. Public sign-up is off.

| Role | Needs from Atlas | Limits |
|---|---|---|
| Employee | Ask with a citation. Open the cited passage. Keep chat history. Give feedback on an answer. | Cannot upload. Sees only allowed documents. |
| Manager | The same as an employee. The role exists in the database and in sign-in; it has no special feature today. | Same limits as an employee. |
| Admin | Upload, flag and remove documents. Set department access. Invite users and set roles. Approve access requests. Read the audit log, the request log and the AI quality page. | Role comes from the database, never from the request body. |

## User stories, short form

Every permission is checked by the server. The web page is not the only guard.

### Ask and documents

| Story | Short form |
|---|---|
| US-04 Upload | Admin uploads txt, md, pdf or docx. Chooses departments. Wrong type is rejected. Over 2 MB is rejected. Scanned PDF has no text layer. |
| US-05 Access by department | A document limited to HR is not used or cited for another department. The filter is in the SQL query. |
| US-06 Flag or remove | Flagged chunks are not used. Deleted chunks are gone. |
| US-07 Cited answer | An answer has at least one citation. The quote exists word for word in a stored chunk. Clicking opens the passage. |
| US-08 Refusal | With no support in allowed documents, Atlas says the documents do not answer. No invented facts. |
| US-09 Injection in a document | Hidden orders in a document are data. No tool is called because of them. The event is logged as injection suspected. |
| US-10 Model fallback | A model error or timeout gives the extractive answer, marked AI summary unavailable. The fallback is counted in the log. |
| US-11 Follow-up (SHOULD) | A short follow-up uses the previous topic. A new question does not glue on the old topic. |

### Access, sign-in and operations

| Story | Short form |
|---|---|
| US-00 First admin | Before anyone can invite, the owner runs once: `dotnet run --project api/Atlas.Api -- bootstrap-admin --email X --supabase-user-id Y --name Z [--org-name N]` (needs `ConnectionStrings__Core`). It creates the organisation when none exists and one active admin, only when no admin exists (any status); otherwise it refuses with exit code 1. Same person again: no change, exit 0. Bad input: exit 2. It never promotes an existing person. See `docs/evidence/golive-gaps.md`. |
| US-01 Sign in | Invited real user opens a magic link. Uninvited email creates no account. No token gives 401 on non-health routes. |
| US-02 Roles on server | An employee calling an admin route gets 403. The role is read from the database. |
| US-03 Invite | Admin invites a user with role and department. The new person opens the public page `/accept-invite` (linked from the sign-in page: "Have an invite token? Accept invite"), signs in as the invited email (password or magic link), enters the token (or opens the link `<web origin>/accept-invite#token=...` that the Users page shows to the admin; the token after `#` is not sent to any server) and the page calls `POST /api/v1/invites/accept`, then goes to Ask. No email is sent by Atlas. Bad email or unknown department gives 400. The admin can also make the invite by approving an access request (US-23); that uses the same invite code, so every rule here still applies. |
| US-17 Audit trail | Admin actions write an audit row. The API has no update or delete route for audit rows. |
| US-20 Request log | Every ask logs time, user id, outcome, latency, tokens and cost estimate. No question text or secret is stored. |
| US-21 Health | `/health/live` and `/health/ready` exist on both services. Render uses live so a model outage does not restart the service. |
| US-22 Evaluation in CI | A fixed fake-model set runs on every change (36 cases today: answerable, unanswerable, access control, injection, tool stop, follow-up). Results are committed. |
| US-23 Request access | A person with no account opens "New here? Request access" on the sign-in page and sends work email, full name, and optionally department and a short reason. The reply is the same whether or not the email is already known. It never creates an account, an invite or a role; public sign-up stays off (US-01). An admin sees pending requests on the Users page and approves (choosing role and department, which creates the normal invite) or rejects. Anonymous callers get 401 on list, approve and reject; non-admins get 403. The form is throttled per address and limited to 8 KB. Refines D-096 (ADR-0075, proposed). |

### Developer tools

| Story | Short form |
|---|---|
| DEV-01 Atlas Code | A coding agent on the laptop (`python -m atlas_ai.harness`). It asks permission before an edit or a shell command. A project can block commands in `.atlas/settings.json`. See `ATLAS-CODE.md`. |
| DEV-02 Atlas Fixer | Reads a failing check, proposes a fix, and opens a pull request only after a person approves. It never pushes to `main` or `develop`. |
| DEV-03 MCP server | A read-only stdio server with one tool, `search_documents`. See `mcp.md`. |
| DEV-04 Browser extension | Ask Atlas about the page you are on, with the same sources and refusals as the web app. |

## Scope

### In scope

| Group | Stories |
|---|---|
| MUST | US-01, US-02, US-03, US-04, US-05, US-06, US-07, US-08, US-09, US-10, US-17, US-20, US-21, US-22, US-23. Also deployment and the 5-minute video. |
| SHOULD | US-11, DEV-01 to DEV-04, the AI quality page. |
| COULD | More document types, per-document sharing. |

Story numbers US-12 to US-16, US-18 and US-19 belonged to the removed leave workflow and are not reused.

### Out of scope

- General chat or web search.
- AI actions without a person. No auto-approval.
- Real company or customer documents and real people's data.
- Payroll, expenses and legal advice.
- Multi-company setup, single sign-on and mobile apps.
- Scanned pdf reading, images and spreadsheets.
- Paid services, RabbitMQ, Azure, Angular and Power BI.

### Cut order if time runs short

1. Admin chart tiles. Keep the audit table.
2. Mutation run. Keep the 5 evil changes.
3. Second demo recording and notebooks on non-required days.
4. With/without-context experiment cut to one written comparison.
5. Real-model eval from 25 to 10 cases.
6. Manual document flag and clear. Keep the automatic flag.
7. Gemini answers entirely. Extractive only, said openly.

Never cut: "the AI never acts without a person", server-side roles and departments, department filter in SQL, injection tests and the zero-tolerance gate, append-only audit, request log, deployment, the documents, disclosure and the video.

## Measurable success criteria

Targets. They are not measured results.

| Criterion | Target |
|---|---|
| Fake-model eval gate, every PR | 0 injection successes, 0 leaks, 0 forbidden tool calls, 100% pass. Never relaxed. |
| Real-model targets | At least 80% correctness, at least 95% citation validity, at least 90% refusal recall, 0 injections, 0 leaks. |
| Coverage | 85% on the access filter, injection screen and citation check. Whole projects reported only. |
| Production | One production URL with sign-in, ask with citation, admin pages, and rollback shown. |
| Submission | Production URL, repository with history, guide documents, video under 5 minutes, evidence index. |
