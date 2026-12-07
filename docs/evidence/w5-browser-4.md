# W5 browser check 4 (web, mock mode, real Chrome)

Date: 2026-12-07. Branch `ticket/fin-web`. Folder `web/`.

## What was run
- `VITE_MOCK` mock mode (`vite --mode mock`) on port 5231. No backend, no secrets, seed data only.
- Playwright with the system Chrome (channel `chrome`), axe-core 4.14 injected into each page.
- Scripts (kept next to the screenshots): `check.cjs` (per page checks) and `interact.cjs` (keyboard and message checks).
- Raw output: `w5-browser-4/results-pages.txt` and `w5-browser-4/results-interaction.txt`.

## Pages and matrix
Request access (public), Accept invite (signed in as new.hire@example.com, opened with `#token=demo-invite-token`), Sign in, Ask documents, Leave draft (the "Draft with AI" part of My requests), Approvals (manager), Users with Access requests (admin), Audit log (admin).
Each page at 375 px and 1280 px, light and dark = 8 pages x 4 = 32 page runs (33 lines in the file: one extra tab-order note). Signed-in pages were reached by in-app navigation, because the mock session lives in memory only.

Per page run: axe rules wcag2a, wcag2aa, wcag21aa, wcag22aa and best-practice; horizontal scroll (`scrollWidth` vs window width); console and page errors; heading levels (starts at h1, never skips down); form fields and buttons without an accessible name; Tab through up to 40 stops and check a visible focus outline on each.

## Result
- axe: 0 violations of any impact on all 32 page runs (so 0 serious or critical).
- Sideways scroll: none (scrollWidth equals the window width everywhere, 375 and 1280).
- Console errors and page errors: 0.
- Headings: h1 first, no skipped levels on every page.
- Unnamed fields or buttons: 0.
- Focus outline: visible on every stop, except 4 reports on Leave draft that are the browser's own date-picker button inside `<input type="date">` (Chrome draws its own ring; not our code). Counted as a false positive of my script, not fixed.
- Note on the first run of `check.cjs`: it reloaded the page after sign-in, which dropped the in-memory mock session, so signed-in pages showed Sign in. That was a script error, found by reading the tab order, and fixed (in-app navigation) before the numbers above were taken. The run in `results-pages.txt` is the corrected one.

## Keyboard and messages (375 px, light, `results-interaction.txt`)
- Sign in: Space on the method toggle works (`aria-pressed` flips). Empty submit shows an alert "Enter a valid email address."
- Request access: empty submit shows `role=alert` "Fix the form" with the list. Space on Send works.
- Accept invite: token is read from `#token=`, the hash is removed from the address bar at once, empty token shows an alert, Enter accepts and goes to /ask.
- Ask: Enter on empty shows an alert; Enter sends; the answer is in a `role=status` card; source button toggles with Enter and Space (`aria-expanded`).
- Leave draft: Enter in the draft box returns a proposal in a polite live region; the "Fill the form" button works with Enter.
- Approvals: empty reject reason shows an alert.
- Users: Reject opens the browser's own confirm dialog; dismissing it (what Escape does) keeps focus on the Reject button. Approve with Space shows the one-time token.
- There is no custom modal dialog in the app (only native `confirm`), so no focus trap to test.

## Findings and fixes (all have a vitest test, `web/src/test/focus.test.tsx`)
1. Approvals: pressing Reject removed the button and focus fell to the top of the page. Now focus goes to the reason box; Back returns it to Reject; after Approve or Reject, focus goes to the confirmation message.
2. Request access: after sending, the form vanished and focus fell to the top. Now focus goes to the confirmation.
3. Users: after approving an access request (or making an invite) focus fell to the top. Now focus goes to the one-time token notice.
4. Wording: the Request access success text promised an email. v1 sends none unless the owner configures SMTP. It now says "An administrator will review it and, if approved, send you an invite." (mock text and ADR-0075 updated; test updated).

Seen but not changed: after Accept invite succeeds the app goes to /ask and focus is at the page top (route change; the skip link is the first Tab stop). Low impact, left as is.

## Not checked
- A screen reader was NOT used (no NVDA, JAWS, VoiceOver or TalkBack). "Announced" above means the right ARIA role or live region exists in the DOM, not that it was heard.
- Only Chrome. No Firefox, Safari, real iPhone or Android device (375 px is a Chrome window size).
- Mock mode only: not the real backend, real Supabase sign-in, magic links or real AI answers.
- Colour contrast is what axe can measure; no manual contrast check of every state (hover, disabled).
- Zoom to 200 percent and text-only zoom were not tried.
