# Changelog

Versions follow `vMAJOR.MINOR.PATCH`. Below `v1.0.0` means working but not finished.
Each version is a git tag on `main`: https://github.com/shr1-live/Atlas/tags

## v0.4.2 (next, in the open pull request)
- Security: `Microsoft.Bcl.Cryptography` raised from 10.0.2 to 10.0.16 in the Core API (high severity, GHSA-jhxf-6qff-p2jg). `dotnet list package --vulnerable` now reports none.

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
