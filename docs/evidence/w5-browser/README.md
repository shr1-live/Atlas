# B-141 Browser pass on the web shell (mock mode)

Date: 2026-11-30. Branch: ticket/w5-browser.

## How it ran
- App: `web/` with `vite --mode mock --port 5199` (fake data, no backend). Signed in as `priya@example.com` (manager) for the five pages, and as `sam@example.com` (employee) for the extra states.
- Browser: Chromium headless shell 159 driven by Playwright. Playwright and axe-core were installed in a temp folder (`D:/Temp/claude/pw`), NOT added to `web/package.json`.
- Sizes: 375x812 and 1280x800. Colour schemes: light and dark via `prefers-color-scheme` emulation.
- axe-core rules: tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, best-practice, run on the whole document.
- Horizontal scroll: `document.scrollingElement.scrollWidth <= innerWidth`.
- Keyboard: Tab pressed up to 14 times from the top of the page; for each stop we read the element and whether it has a computed outline.
- Raw data: `results.json` (5 pages) and `states.json` (3 extra states). Screenshots are the `*.png` files here (full page).

## Results: five pages (20 runs)
| Page | Width | Scroll width / inner width (light, dark) | axe violations light | axe violations dark | Tab stops reached (in order) |
|---|---|---|---|---|---|
| Sign in | 375 | 375/375, 375/375 | 0 | 0 | Password, Email me a link, Email, Password, Sign in |
| Sign in | 1280 | 1280/1280, 1280/1280 | 0 | 0 | same |
| Ask | 375 | 375/375, 375/375 | 0 | 0 | 4 nav links, Theme, Sign out, question box, Ask |
| Ask | 1280 | 1280/1280, 1280/1280 | 0 | 0 | same |
| My requests | 375 | 375/375, 375/375 | 0 | 0 | nav, Theme, Sign out, text box, Draft with the assistant, Type, date fields |
| My requests | 1280 | 1280/1280, 1280/1280 | 0 | 0 | same |
| Approvals | 375 | 375/375, 375/375 | 0 | 0 | nav, Theme, Sign out, Approve, Reject, Approve, Reject |
| Approvals | 1280 | 1280/1280, 1280/1280 | 0 | 0 | same |
| Team calendar | 375 | 375/375, 375/375 | 0 | 0 | nav, Theme, Sign out (list is read only, no actions) |
| Team calendar | 1280 | 1280/1280, 1280/1280 | 0 | 0 | same |

Violation ids: none in any run (0 of 20).

## Results: extra states (12 runs, employee)
| State | Width | Scroll / inner | axe light | axe dark |
|---|---|---|---|---|
| Sign in with an error shown | 375 / 1280 | equal | 0 | 0 |
| Ask with an answer, sources and feedback | 375 / 1280 | equal | 0 | 0 |
| My requests as an employee (balance, form) | 375 / 1280 | equal | 0 | 0 |

## Focus visibility
- Every tab stop had a visible outline (the `:focus-visible` rule, 2px solid accent) except one: the calendar picker icon inside the date input. That is the browser's own control. It draws its own focus box (see `focus-date-picker-375.png`). Not an app defect.

## Defects found
None. No change was made in `web/src`. Observations that are not defects:
- On 375 px the top bar wraps to three rows (about 150 px tall). It does not overflow.
- A manager with no manager of their own sees "You have no manager in Atlas yet" and the Send request button is disabled. This is mock data for the `priya` user, and is correct behaviour.

## Not covered (be honest)
- Mock mode only; the real API, real sign-in and real documents were not tested.
- Chromium only. No Safari or Firefox, no real iPhone or Android device (375 px is an emulated viewport).
- axe finds about a third of accessibility problems. No screen reader run, no 200 percent zoom or reflow check, no forced-colors check. Contrast was checked by axe only.
- Tab order was checked on the first 14 stops per page, not every control in every state (for example the Reject confirmation).

## Other checks after the pass
`npm test` 49 passed (8 files), `tsc --noEmit` clean, `npm run build` ok.
