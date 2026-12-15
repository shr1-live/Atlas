# Changelog

Versions follow `vMAJOR.MINOR.PATCH`. Below `v1.0.0` means working but not finished.
Each version is a git tag on `main`: https://github.com/shr1-live/Atlas/tags

## Unreleased (one pull request from `wave/w5-all` into `develop01`)
- Long documents: PDFs are read page by page; each source can show "page N"; chunks overlap by about 60 characters; PDF limit 10 MB; a document may have up to 600 passages (about 80 pages) and larger ones get a clear message. At most 2 documents are indexed at once.
- Admin: new "AI quality" page (answers, refusals by reason, answer speed, model use, flagged documents) from `GET /v1/admin/stats`. The new table `ai.request_log` holds no question, answer, file name or user id.
- Admin: "Export CSV" on the Audit log (`GET /api/v1/audit/export`); formula-looking cells are neutralised; the export is itself audited.
- Sign-in: a magic link no longer creates an account for an address that was not invited; real mail faults are shown.
- Docs: capstone brief, handover guide, third-party notices, Week 5 hardening evidence.
- Showcase folder `docs/showcase/`: a 17-slide deck, a Gamma outline, 5 architecture and flow diagrams, 25 live screenshots, a plan-vs-done count (about 78% of the planned scope) and a project summary. The narrated demo video and the Figma design are linked from its README.
- **Deploy order:** run `001_ai_schema.sql` then `002_ai_service_role.sql` on Supabase first. The AI service now refuses to start without the new column and table.

## v0.6.0 (10 Dec 2026, `6921de9`)
- Ask about any document, not only leave. "What is this document about?" and "Summarise ..." now give a short summary with sources instead of "Not in your documents".
- After you upload a document in a chat, the next questions in that chat use that document. A new "Search in" box under the question picks all documents or one.
- Documents page: "Ask about this" on every ready document.
- Suggested questions come from your own documents (no more fixed leave questions). Wording no longer says Atlas is about leave.
- A summary with no document named now asks "Which document do you mean?". Refusals say what to try next.
- Local demo mode (`VITE_MOCK=1`) answers from document text on any topic; before, it only answered questions with the word "leave", "holiday" or "days".
- API: `POST /v1/ask` takes an optional `document_id` (404 if you cannot read it) and can return reason `pick_document`.

## v0.5.1 (10 Dec 2026, `d0d6398`)
- Security: `Microsoft.Bcl.Cryptography` raised from 10.0.2 to 10.0.16 in the Core API (high severity, GHSA-jhxf-6qff-p2jg). `dotnet list package --vulnerable` now reports none.

## v0.5.0 (10 Dec 2026, `f2bcd66`)
- New look: one chat page like ChatGPT. A sidebar with New chat and Recent chats; attach a document and ask in the same box. Light and dark.
- Anyone signed in can add a document to their own department and ask about it at once. Limits: 5 uploads a minute, 20 documents each. Flagged files stay hidden until an admin looks.
- Documents page open to everyone; you can remove your own uploads.
- Admin Setup page: company name, departments, leave types, yearly allowance, holidays, with a checklist.
- Approvals shows Approve and Reject only to the person who can decide.
- Clearer message when a file has no readable text (scanned pages, slides saved as PDF).
- Review fixes: recent chats can no longer carry over to another account in the same tab; the duplicate check no longer reveals files in other departments.

## v0.4.1 (10 Dec 2026, `326310c`)
- A duplicate upload now shows the heading "Already uploaded" instead of "Something went wrong".
- Added this changelog.

## v0.4.0 (10 Dec 2026, `ceaa304`)
- Ask: chat-style page with sources, example questions and recent questions.
- Documents: drag-and-drop upload, search, status chips, "Ask a question now" after an upload.
- Leave: balance cards, request timeline, working-days preview, manager and admin inbox, month calendar.
- Menu: changes with the person's role; admin screens sit under an "Admin" label.
- Browser extension for Chrome and Edge in `extension/`.
- Admins can open Approvals.

## v0.3.0 (9 Dec 2026, `86a450d`)
- Go-live: Render (API and AI service), Vercel (web) and Supabase connected; sign-in works.
- The web app ignores a trailing `/api/v1` in `VITE_CORE_URL` and `VITE_AI_URL`.

## v0.2.0 (8 Dec 2026, `3e350e5`)
- Weeks 4 and 5: MCP calendar tool, QA and review fixes, local wiring check, deploy drafts.

## v0.1.0 (2 Dec 2026, `a35d579`)
- First merge to `main`: weeks 1 to 3 (AI service, Core API, web app with demo data).

## Not done yet (before `v1.0.0`)
- Admin Setup page and People page (today departments, leave types and balances need SQL).
- Written answers need `GEMINI_API_KEY` on the Atlas-Ai service; until then Ask quotes the matching passage.
