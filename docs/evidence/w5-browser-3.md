# Browser pass 3: request access and admin access requests (mock mode)

Branch: ticket/t-verify, 2026-12-04. Follow-up to `w5-browser-2.md`; same method.

## How it ran
- App: `web/` with `vite --mode mock --port 5198 --strictPort` (in-memory mock API, fake data). The dev server was stopped by its PID only.
- Browser: installed Google Chrome via Playwright `channel: 'chrome'`, 375x812 and 1280x800, light and dark by `prefers-color-scheme` emulation.
- axe-core tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice, whole document. Scroll ok: `scrollWidth <= innerWidth`. Console errors: `console.error` and uncaught page errors.
- Flow per size and theme (one browser context): sign-in page, then the Request access link, empty form, submit empty (validation errors), fill and submit (success), back to sign-in, sign in as `admin@example.com`, Users page. The mock holds one seeded pending request; the one just sent makes two. Approve the sent one as Manager (invite made, notice shown), then Reject the seeded one (the page asks to confirm; the script accepts the dialog).
- Script (outside the repo): `D:/Temp/claude/pw-atlas/run3.cjs`. Raw data: `w5-browser/results-3.json`. Screenshots: `w5-browser/c-<step>-<width>-<theme>.png`, each under 300 KB (largest 209 KB).

## Results (32 runs: 8 steps x 2 widths x 2 themes)
| Step | Page | axe violations | No horizontal scroll | Console errors |
|---|---|---|---|---|
| c-signin | Sign in, shows "Atlas is invite-only." and a "Request access" link (both checked in the text) | 0 in all 4 | yes in all 4 | 0 |
| c-reqaccess-empty | /request-access, empty | 0 in all 4 | yes | 0 |
| c-reqaccess-errors | /request-access, empty submit, error list and field errors | 0 in all 4 | yes | 0 |
| c-reqaccess-success | /request-access, "Request received" state | 0 in all 4 | yes | 0 |
| c-users-pending | Users, Access requests, 2 pending (checked: 2 in all 4) | 0 in all 4 | yes | 0 |
| c-users-choose | Role set to Manager on one request | 0 in all 4 | yes | 0 |
| c-users-approved | After Approve: success notice "Approved New Person. An invite was created below; the token is shown once." (all 4) | 0 in all 4 | yes | 0 |
| c-users-rejected | After Reject: list went from 1 to 0 pending (all 4) | 0 in all 4 | yes | 0 |

Totals: axe violations 0 in 32 of 32, no horizontal scroll in 32 of 32, console errors 0 in 32 of 32.

## Defects
None found, so no code was changed. One mistake in my own first script run: Playwright dismissed the Reject confirm dialog, so the reject did nothing; the script now accepts the dialog and the re-run is what is recorded above.

## Honest limits
- Mock mode only: fake data, no real API, database, Supabase or e-mail. This does not prove the real request-access route, its rate limit, or the invite e-mail.
- axe finds only automatable issues (about a third of WCAG). No screen reader, no keyboard pass, no real phone: 375 px is a desktop Chrome viewport.
- Dark mode is OS preference emulation, not the in-app selector.
- The approve step checks the notice and the list; it does not open the shown invite token.
- Full-page screenshots draw the sticky header over content in places (capture artefact, as in pass 2).
