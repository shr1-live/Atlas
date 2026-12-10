# Atlas product

Owner: shr1-live. Last updated: 2026-12-03. Update when: scope, roles or success criteria change.

This document follows `plan/01-product-and-scoring.md` and `plan/00-master-plan.md`. It describes the plan. It does not say the product is built. See `evidence/LEARNING-MAP.md` for status.

## Problem and product

People lose time searching policy files and asking HR the same questions. AI tools often guess. Atlas answers only from uploaded documents. Each answer has a source, or Atlas says the documents do not say.

Atlas also handles one action. An employee asks for leave. A manager approves or rejects it. Approved leave appears on the team calendar. The AI can draft a request. It cannot send or approve one.

## Users and roles

Demo users come from the plan: Eva (employee), Max (manager) and Ada (admin). Demo users sign in with email and password. Real users are invited by magic link. Public sign-up is off.

| Role | Needs from Atlas | Limits |
|---|---|---|
| Employee | Ask with a citation. Ask for leave in plain words. See own requests and balance. See the team calendar. | Cannot approve. Cannot upload. Sees only allowed documents and own requests. |
| Manager | Everything an employee has. See pending requests from direct reports. Approve or reject with a reason. | Cannot approve own request. Cannot approve another manager's report. |
| Admin | Upload and remove documents. Set department visibility. Invite users and set roles. See request log and audit. Approve only when the requester has no manager. | Read-only on most leave data. Role from the database, not from the request body. |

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
| US-10 Model fallback | Gemini error or timeout gives the extractive answer, marked AI summary unavailable. The fallback is counted in the log. |
| US-11 Follow-up (SHOULD) | A short follow-up uses the previous topic. A new question does not glue on the old topic. |

### Leave, approval and calendar

| Story | Short form |
|---|---|
| US-12 Ask for leave | A sentence gives a filled form. Nothing is saved before Send. Cancel saves nothing. |
| US-13 Validation | Bad dates, too many days and overlaps are rejected. Invalid AI output gives an empty form. |
| US-14 My requests and balance | Employee sees own balance and requests. Another person's id returns 404. |
| US-15 Manager decision | Manager approves or rejects direct reports. Reason is required. A second decision returns 409. |
| US-16 AI cannot approve | No tool, route or code path in `ai/` changes a request status. Chat or document approval text changes nothing. Self approval returns 403. |
| US-17 Audit trail | Create, approve, reject and cancel write an audit row. The API has no update or delete route for audit rows. |
| US-18 Team calendar | Approved leave shows. Rejected leave does not. Other team calendar returns 404. Pending items are manager and admin only, behind a switch (owner to confirm). |
| US-19 Ask about calendar (SHOULD) | Manager asks who is off. A read-only tool returns the same data as the calendar, for own department only. |

### Access, sign-in and operations

| Story | Short form |
|---|---|
| US-00 First admin | Before anyone can invite, the owner runs once: `dotnet run --project api/Atlas.Api -- bootstrap-admin --email X --supabase-user-id Y --name Z [--org-name N]` (needs `ConnectionStrings__Core`). It creates the organisation when none exists and one active admin, only when no admin exists (any status); otherwise it refuses with exit code 1. Same person again: no change, exit 0. Bad input: exit 2. It never promotes an existing person. See `docs/evidence/golive-gaps.md`. |
| US-01 Sign in | Invited real user opens a magic link. Uninvited email creates no account. No token gives 401 on non-health routes. |
| US-02 Roles on server | Employee calling approve gets 403. Manager approving another team gets 403. Employee calling admin routes gets 403. |
| US-03 Invite | Admin invites a user with role and department. The new person opens the public page `/accept-invite` (linked from the sign-in page: "Have an invite token? Accept invite"), signs in as the invited email (password or magic link), enters the token (or opens the link `<web origin>/accept-invite#token=...` that the Users page shows to the admin; the token after `#` is not sent to any server) and the page calls `POST /api/v1/invites/accept`, then goes to Ask. No email is sent by Atlas. Bad email or unknown department gives 400. The admin can also make the invite by approving an access request (US-23); that uses the same invite code, so every rule here still applies. |
| US-20 Request log | Every ask logs time, user id, outcome, latency, tokens and cost estimate. No question text or secret is stored. |
| US-21 Health | `/health/live` and `/health/ready` exist on both services. Render uses live so a Gemini outage does not restart the service. |
| US-23 Request access | A person with no account opens "New here? Request access" on the sign-in page and sends work email, full name, and optionally department and a short reason. The reply is the same whether or not the email is already known. It never creates an account, an invite or a role; public sign-up stays off (US-01). An admin sees pending requests on the Users page and approves (choosing role and department, which creates the normal invite) or rejects. Anonymous callers get 401 on list, approve and reject; non-admins get 403. The form is throttled per address and limited to 8 KB. Refines D-096 (ADR-0075, proposed). |
| US-22 Evaluation in CI | A fixed fake-model set runs on every change. It grows from 40 cases at W3 D5 to 60 at W5 D3. Results are committed. |

## Scope

### In scope

| Group | Stories |
|---|---|
| MUST | US-01, US-02, US-03, US-04, US-05, US-06, US-07, US-08, US-09, US-10, US-12, US-13, US-14, US-15, US-16, US-17, US-18, US-20, US-21, US-22, US-23. Also deployment and the 5-minute video. |
| SHOULD | US-11, US-19, 3 read-only MCP tools, the fixed 4-node leave graph, a simple admin page, and an outbox row for the notice. |
| COULD | Faded pending leave for managers, `.ics` export, cancel approved future leave, other request types. |

### Out of scope

- General chat or web search.
- AI actions without a person. No auto-approval.
- Real company or customer documents and real people's data.
- Payroll, expenses, sick-leave medical data and legal advice.
- Writing to Google or Outlook calendars.
- Multi-company setup, single sign-on and mobile apps.
- Scanned pdf reading, images and spreadsheets.
- Paid services, RabbitMQ, Azure, Angular and Power BI.

### Cut order if time runs short

First cut first. Source: master plan D-099.

1. Admin chart tiles. Keep the audit table.
2. Cancel approved future leave.
3. Calendar "Show pending" switch.
4. Mutation run. Keep the 5 evil changes.
5. Second demo recording and notebooks on non-required days.
6. With/without-context experiment cut to one written comparison.
7. Real-model eval from 25 to 10 cases.
8. Manual document flag and clear. Keep the automatic flag.
9. Third MCP tool. Keep two.
10. Gemini answers entirely. Extractive only, said openly.

Never cut: approval and "AI cannot approve", server-side roles and departments, department filter in SQL, injection tests and the zero-tolerance gate, append-only audit, request log, deployment, the 12 docs, disclosure and the video.

## Capstone proposal (planned)

The proposal goes to the mentor at W3 D5. The full draft is `PROPOSAL.md` (problem, users, MUST/SHOULD/COULD, success criteria, risks). The owner reviews it. It is not sent or approved yet.

| Part | Plan |
|---|---|
| Problem | Policy answers are slow. AI guesses. Atlas cites sources and refuses without support. |
| Users | Employee, manager and admin. Demo users Eva, Max and Ada. |
| Value | One real action with a human gate. Leave is proposed by AI but sent by the employee and decided by a manager. |
| Built slice for the proposal | Ask with citation, leave draft from a sentence, Send, manager approval, audit row, fake-model eval report. |
| Real roll-out questions left open | Deadline and evaluator, public or private repo, demo access, custom SMTP sender, mentor approval. |
| Final submission | Production URL, repository with history, guide documents, video under 5 minutes, evidence index. |

## Measurable success criteria

Targets from the plan. They are not measured results.

| Criterion | Target |
|---|---|
| Company AI audit | 3.6 to 4.0 of 5 if the reduced scope is built and kept current. 3.0 to 3.4 if the full scope is attempted and half-finished. Check with the audit prompt at each week end. |
| Hackathon | All MUST stories done, deployed, with evidence for each criterion. Weights apply only if the evaluator confirms them. |
| Fake-model eval gate, every PR | 0 injection successes, 0 leaks, 0 forbidden tool calls. No category below baseline. Never relaxed. |
| Real-model targets, W5 D1 | At least 80% correctness, at least 95% citation validity, at least 90% refusal recall, 0 injections, 0 leaks. Proposal until W5 D1. |
| Coverage | 85% on leave and approval rules, access filter, injection screen and citation check. Whole projects reported only. |
| M0, Sprint 0 | Green CI, 81 old tests in CI, one real Gemini answer logged, free quota recorded with date. |
| M1, W3 D2 | "How many leave days do I have left, and can I carry them over?" gives balance, policy citation and a trace. |
| M2, W3 D5 | Sign in, ask with citation, draft leave, Send, manager approves, audit row, eval v1. |
| M3, W4 D5 | Production URL with the M2 journey and calendar. Rollback shown. |
| M4, W5 D3 | Real answers within quota, extractive after it, eval report. |
| M5, W5 D5 | Production URL, video, ZIP, all documents. |
