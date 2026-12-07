# Browser pass 2: admin and remaining pages (mock mode)

Branch: ticket/q-browser. Follow-up to `w5-browser/README.md`, which covered five pages for a manager and employee.

## How it ran
- App: `web/` with `vite --mode mock --port 5199 --strictPort` (fake data, in-memory mock API). Mock sign-in: `admin@example.com` (admin), `sam@example.com` (employee), `priya@example.com` (manager).
- Browser: installed Google Chrome via Playwright `channel: 'chrome'`. Sizes 375x812 and 1280x800; light and dark via `prefers-color-scheme` emulation.
- axe-core (same install as the first pass, outside the repo): tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice, whole document.
- Scroll ok: `document.scrollingElement.scrollWidth <= innerWidth`. Console errors: `console.error` and uncaught page errors during the page visit.
- Scripts live outside the repo (`D:/Temp/claude/pw-atlas/run.cjs`). Raw data: `w5-browser/results-2.json`. Screenshots (full page) are in `w5-browser/`, named `<page>-<width>-<theme>.png`; where the name already existed from pass 1 the new file has a `b2-` prefix (ask, requests, calendar, approvals, signin). Admin shots: `documents-*`, `users-*`, `audit-*`; employee notices: `*-employee-*`; Draft leave: `draft-leave-*`.

## Results (axe violations | no horizontal scroll | console errors), light then dark
| Page | Signed in as | Width | Light | Dark |
|---|---|---|---|---|
| Sign in | none | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Sign in | none | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Ask | admin | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Ask | admin | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Documents | admin | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Documents | admin | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Users and invites | admin | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Users and invites | admin | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Audit log (/admin/audit) | admin | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Audit log (/admin/audit) | admin | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Ask | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Ask | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| My requests | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| My requests | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Draft leave (Draft with AI proposal shown) | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Draft leave (Draft with AI proposal shown) | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Team calendar | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Team calendar | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Documents (admin page) | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Documents (admin page) | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Users (admin page) | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Users (admin page) | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Audit log (admin page) | employee | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Audit log (admin page) | employee | 1280 | 0 | yes | 0 | 0 | yes | 0 |
| Approvals | manager | 375 | 0 | yes | 0 | 0 | yes | 0 |
| Approvals | manager | 1280 | 0 | yes | 0 | 0 | yes | 0 |

Totals: 52 runs, axe violations 0 in all, no horizontal scroll in all, console errors 0 in all (after the favicon fix below).

## Admin notice for non-admins
As an employee, opening Documents, Users and Audit log by URL shows the "... is for admins. You are not allowed to open this page." text in all 12 runs (3 pages x 2 widths x 2 themes: 12 of 12 showed it). Admin nav links are not shown to employees or managers. As admin, the Audit log shows the five mock events (with a Refused badge) and Users lists people and invites.

## Defects found and fixed
1. Console error on the first page load: `GET /favicon.ico 404` (the app had no favicon). Fixed with `web/public/favicon.svg` and a `<link rel="icon">` in `web/index.html` (CSP `img-src 'self'` allows it). Test: `web/src/test/favicon.test.ts`. Re-run after the fix: 0 console errors.

No contrast, overflow or missing-label defects were found by axe or the scroll check.

## Honest notes
- Mock mode only: fake data, no real Supabase, API, AI or e-mail. Nothing here proves real services.
- axe finds only automatable issues (about a third of WCAG). No screen reader pass, no keyboard pass in this round (pass 1 did a Tab-stop check), no real phone: 375 px is a desktop Chrome viewport.
- Dark mode is the OS preference emulation, not the in-app theme selector (left on System).
- Admin pages were visited through nav links for admin, and by changing the URL inside the running app for the employee (the mock session is in memory, so a full reload would sign out).
- The 375 px full-page screenshots show the sticky header drawn over content in places; that is a screenshot artefact of full-page capture, not checked as a layout defect.
