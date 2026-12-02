# Atlas: UI and UX design

Date: 2026-11-27. Status: plan only. There is no Atlas repository yet; nothing here is built.

Sources read for this plan: `docs/CAPSTONE-STATUS-REPORT.md` (product and decisions), the house design system `fde-tracker-appv2/DESIGN.md`, and the existing assistant screen `FDE-Learning-Tracker-latest/src/pages/DocQA.tsx`. Contrast ratios in section 2 were computed with the WCAG 2.x relative-luminance formula in a small script during this session; semi-transparent dark-mode fills were blended over `--surface` before measuring.

What Atlas does, in one line: people upload documents and ask questions (cited answer or a clear refusal), request leave, managers approve or reject, and a team calendar shows approved leave. Roles: employee, manager, admin.

---

## 1. Design principles and information architecture

### 1.1 Principles

1. **Show the evidence, or say no.** Every answer shows where it came from (citation chips that open the passage). When the documents do not say, Atlas says so plainly and does not guess. A refusal is a normal, calm result, not an error.
2. **A person makes every decision that matters.** The assistant can draft a leave request; only the employee sends it, and only a manager approves it. The screen always shows who decided what and when.
3. **Quiet chrome, loud content.** Same house style as the tracker: neutral surfaces, one indigo accent, colour only for meaning (status, the primary action, where you are). One primary button per screen.
4. **Always say what is going on.** Every wait, failure, limit and refusal has its own short sentence and a next step ("Try again", "Ask in 0:23", "Open the document").
5. **Works for everyone, everywhere.** WCAG 2.2 AA, light and dark, keyboard and screen reader, no sideways scroll from 360 px phones to 1920 px screens, nothing that only works on hover.

### 1.2 Sitemap

```
/login                     Sign in (magic link)
/auth/callback             Finishes sign-in, then goes to /ask
/ask                       Ask your documents (home for everyone)
/documents                 Documents I may read; upload; flagged files
/documents/:id             One document: details and passages (citation target, #p-<n>)
/leave                     My leave: balance, requests, history
/leave/new                 Request leave (form; can be pre-filled by the assistant)
/leave/:id                 One request: details and its audit trail
/approvals                 Approvals queue (manager, admin)
/approvals/:id             One request to decide (manager, admin)
/calendar                  Team calendar (month grid and list view; ?view=list)
/admin                     Overview: health and observability (admin)
/admin/audit               Audit log (admin)
/admin/people              People, roles, departments, manager links (admin)
*                          Not found (404)
```

Session expired, offline and "server waking up" are states shown on top of any page, not routes.

### 1.3 Navigation per role

The UI hides what a role cannot use. This is a convenience only: the API checks every permission on every call.

| Item | Employee | Manager | Admin |
|---|---|---|---|
| Ask | yes | yes | yes |
| Documents | yes (own departments) | yes (own departments) | yes (all, plus flagged files) |
| My leave (+ "Request leave" button) | yes | yes | yes |
| Approvals (with count badge) | no | yes (own team only) | yes (all teams) |
| Team calendar | own team | own team | all teams, team filter |
| Admin: Overview, Audit log, People | no | no | yes |

Desktop and tablet: a left side panel (256 px, folds to a 72 px icon rail; rail by default under 1200 px), same as the tracker. Order: brand row "Atlas", then the items above, then the account button at the bottom (name, role badge, theme switch System / Light / Dark, Sign out).

### 1.4 Mobile navigation (under 768 px)

A bottom tab bar with at most 5 tabs, icon plus an 11 px label, 44 px tall targets, above the home indicator (`env(safe-area-inset-bottom)`):

| Role | Tabs |
|---|---|
| Employee | Ask, Documents, Leave, Calendar, More |
| Manager | Ask, Leave, Approvals (badge), Calendar, More (Documents is inside More) |
| Admin | Ask, Approvals (badge), Calendar, Admin, More (Documents and Leave inside More) |

"More" opens the drawer (the full side panel over a scrim). Focus moves into the drawer; Esc, the scrim, the X, a link or Android Back closes it; focus returns to the More tab; the page behind is `inert`. Android Back closes the top layer (drawer, dialog, popover, citation sheet) before it leaves the page, as in the tracker (`lib/layers.ts`).

---

## 2. Design tokens

Atlas reuses the house palette from `DESIGN.md` so the two products feel related. Two changes, both found by computing contrast for this plan:

- **`--border-strong` in DESIGN.md fails 3:1 in both themes** (`#A1A1AA` on white is 2.56:1; `#52525B` on `#131317` is 2.40:1). Atlas uses `#8A8A93` (light) and `#71717A` (dark). The tracker should get the same fix (raise this with the owner; not changed here).
- **Dark `--accent-bg-hover` `#6E6EE0` with white text is 4.23:1**, under 4.5:1. Atlas uses `#4B4BC4` (6.77:1).

One new token pair, `--leave` / `--leave-soft` (teal), marks approved leave on the calendar so it is not confused with the indigo "selected" state.

### 2.1 Colour and measured contrast

Text needs 4.5:1. Control borders, focus rings and large text need 3:1.

| Pair (text on background) | Light | Ratio | Dark | Ratio | Needs | Pass |
|---|---|---|---|---|---|---|
| `--text` on `--bg` | `#18181B` / `#F7F7F8` | 16.55 | `#EDEDEF` / `#0B0B0E` | 16.81 | 4.5 | yes |
| `--text` on `--surface` | `#18181B` / `#FFFFFF` | 17.72 | `#EDEDEF` / `#131317` | 15.85 | 4.5 | yes |
| `--text` on `--surface-2` | `#18181B` / `#F4F4F5` | 16.12 | `#EDEDEF` / `#1A1A20` | 14.81 | 4.5 | yes |
| `--text-2` on `--surface` | `#52525B` / `#FFFFFF` | 7.73 | `#A1A1AA` / `#131317` | 7.23 | 4.5 | yes |
| `--text-2` on `--bg` | `#52525B` / `#F7F7F8` | 7.22 | `#A1A1AA` / `#0B0B0E` | 7.67 | 4.5 | yes |
| `--text-2` on `--surface-2` | `#52525B` / `#F4F4F5` | 7.03 | `#A1A1AA` / `#1A1A20` | 6.76 | 4.5 | yes |
| `--text-3` on `--surface` | `#6B6B74` / `#FFFFFF` | 5.28 | `#8E8E98` / `#131317` | 5.71 | 4.5 | yes |
| `--text-3` on `--bg` | `#6B6B74` / `#F7F7F8` | 4.93 | `#8E8E98` / `#0B0B0E` | 6.06 | 4.5 | yes |
| `--text-3` on `--surface-2` | `#6B6B74` / `#F4F4F5` | 4.80 | `#8E8E98` / `#1A1A20` | 5.34 | 4.5 | yes |
| `--accent` (links) on `--surface` | `#4F46E5` / `#FFFFFF` | 6.29 | `#A5B4FC` / `#131317` | 9.30 | 4.5 | yes |
| `--accent` on `--bg` | `#4F46E5` / `#F7F7F8` | 5.87 | `#A5B4FC` / `#0B0B0E` | 9.86 | 4.5 | yes |
| `--accent` on `--surface-2` | `#4F46E5` / `#F4F4F5` | 5.72 | `#A5B4FC` / `#1A1A20` | 8.69 | 4.5 | yes |
| white on `--accent-bg` (primary button) | `#FFFFFF` / `#4F46E5` | 6.29 | `#FFFFFF` / `#5B5BD6` | 5.37 | 4.5 | yes |
| white on `--accent-bg-hover` | `#FFFFFF` / `#4338CA` | 7.90 | `#FFFFFF` / `#4B4BC4` | 6.77 | 4.5 | yes |
| `--accent-soft-text` on `--accent-soft` (chip, active nav) | `#4338CA` / `#EEF2FF` | 7.07 | `#C7D2FE` / `#20203A`* | 10.59 | 4.5 | yes |
| `--text` on `--accent-soft` (selected row) | `#18181B` / `#EEF2FF` | 15.84 | `#EDEDEF` / `#20203A`* | 13.51 | 4.5 | yes |
| `--success` on `--success-soft` | `#047857` / `#ECFDF5` | 5.21 | `#6EE7B7` / `#132A26`* | 9.93 | 4.5 | yes |
| `--success` on `--surface` | `#047857` / `#FFFFFF` | 5.48 | `#6EE7B7` / `#131317` | 12.16 | 4.5 | yes |
| `--warning` on `--warning-soft` (refusal) | `#B45309` / `#FFFBEB` | 4.84 | `#FCD34D` / `#332615`* | 10.19 | 4.5 | yes |
| `--warning` on `--surface` | `#B45309` / `#FFFFFF` | 5.02 | `#FCD34D` / `#131317` | 12.85 | 4.5 | yes |
| `--text` on `--warning-soft` (refusal body) | `#18181B` / `#FFFBEB` | 17.08 | `#EDEDEF` / `#332615`* | 12.57 | 4.5 | yes |
| `--danger` on `--danger-soft` | `#B91C1C` / `#FEF2F2` | 5.91 | `#FCA5A5` / `#321A1D`* | 8.50 | 4.5 | yes |
| `--danger` on `--surface` | `#B91C1C` / `#FFFFFF` | 6.47 | `#FCA5A5` / `#131317` | 9.76 | 4.5 | yes |
| `--text` on `--danger-soft` | `#18181B` / `#FEF2F2` | 16.20 | `#EDEDEF` / `#321A1D`* | 13.80 | 4.5 | yes |
| white on `--danger-bg` (danger button) | `#FFFFFF` / `#B91C1C` | 6.47 | `#FFFFFF` / `#B91C1C` | 6.47 | 4.5 | yes |
| `--info` on `--info-soft` | `#0369A1` / `#F0F9FF` | 5.57 | `#7DD3FC` / `#122734`* | 9.22 | 4.5 | yes |
| `--info` on `--surface` | `#0369A1` / `#FFFFFF` | 5.93 | `#7DD3FC` / `#131317` | 11.11 | 4.5 | yes |
| `--leave` on `--leave-soft` (calendar chip) | `#0F766E` / `#F0FDFA` | 5.25 | `#5EEAD4` / `#132A2B`* | 10.19 | 4.5 | yes |
| `--leave` on `--surface` | `#0F766E` / `#FFFFFF` | 5.47 | `#5EEAD4` / `#131317` | 12.53 | 4.5 | yes |
| `--border-strong` (input border) on `--surface` | `#8A8A93` / `#FFFFFF` | 3.42 | `#71717A` / `#131317` | 3.83 | 3.0 | yes |
| `--border-strong` on `--bg` | `#8A8A93` / `#F7F7F8` | 3.20 | `#71717A` / `#0B0B0E` | 4.07 | 3.0 | yes |
| `--border-strong` on `--surface-2` | `#8A8A93` / `#F4F4F5` | 3.11 | `#71717A` / `#1A1A20` | 3.58 | 3.0 | yes |
| Focus ring (`--accent`) on `--surface` | `#4F46E5` / `#FFFFFF` | 6.29 | `#A5B4FC` / `#131317` | 9.30 | 3.0 | yes |
| Tooltip (inverted) | `#FFFFFF` / `#18181B` | 17.72 | `#18181B` / `#EDEDEF` | 15.15 | 4.5 | yes |

\* Dark soft fills are `rgba(...)` over `--surface`; the value shown is the blended colour used for the measurement. On `--bg` the blend is slightly darker and the ratio slightly higher.

Not allowed (fails): `--text-3` on any `-soft` fill in light mode is not measured, so do not use it there; use `--text-2`. Never put `--accent` text on `--accent-bg`.

### 2.2 Type, spacing, radius, elevation, focus, motion

- **Font**: Inter 400/500/600/700, self-hosted (D-062), system stack fallback; `tabular-nums` for dates, counts, scores and timings.
- **Scale** (size / line height in px): xs 12/16 badges; sm 13/20 meta, table cells; md 14/20 controls, nav; base 15/24 body and answers; lg 17/26 card titles; xl 20/28 h2; 2xl 26/32 h1. Inputs are 16 px on touch screens so iOS Safari does not zoom.
- **Spacing**: 4 px base (4, 8, 12, 16, 20, 24, 32, 40, 48).
- **Radius**: 6 inputs and buttons, 10 cards and menus, 14 dialogs and sheets, full for chips.
- **Elevation**: xs resting card, sm raised, md menus and toasts, lg dialogs. In dark mode every raised surface also has a 1 px border.
- **Focus ring**: 2 px `--accent` outline, 2 px offset, on `:focus-visible`, never removed; inputs also get a 3 px soft ring.
- **Motion**: 150 / 200 / 250 ms, ease-out, only `opacity` and `transform`. Under `prefers-reduced-motion: reduce` all of it drops to near zero, skeletons stop shimmering, the streaming caret stops blinking.

### 2.3 Paste-ready token block (top of `web/src/styles.css`)

```css
/* ===== Atlas design tokens. Change the token, not the page. ===== */
:root {
  color-scheme: light;
  /* Neutrals (zinc) */
  --bg: #F7F7F8;
  --surface: #FFFFFF;
  --surface-2: #F4F4F5;
  --surface-3: #E9E9EC;
  --border: #E4E4E7;
  --border-strong: #8A8A93;      /* 3.42:1 on surface */
  --text: #18181B;
  --text-2: #52525B;
  --text-3: #6B6B74;              /* only on --bg, --surface, --surface-2 */
  --scrim: rgba(9, 9, 11, .48);
  --topbar: rgba(255, 255, 255, .82);
  /* Accent (indigo) */
  --accent: #4F46E5;
  --accent-bg: #4F46E5;
  --accent-bg-hover: #4338CA;
  --accent-on: #FFFFFF;
  --accent-soft: #EEF2FF;
  --accent-soft-text: #4338CA;
  /* Meaning */
  --success: #047857;  --success-soft: #ECFDF5;
  --warning: #B45309;  --warning-soft: #FFFBEB;   /* refusals, pending */
  --danger:  #B91C1C;  --danger-soft:  #FEF2F2;
  --danger-bg: #B91C1C; --danger-bg-hover: #991B1B;
  --info:    #0369A1;  --info-soft:    #F0F9FF;
  --leave:   #0F766E;  --leave-soft:   #F0FDFA;   /* approved leave on the calendar */
  /* Focus */
  --ring: rgba(79, 70, 229, .28);
  --focus: 2px solid var(--accent);
  --focus-offset: 2px;
  /* Type */
  --font: "Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --fs-xs: 12px;   --lh-xs: 16px;
  --fs-sm: 13px;   --lh-sm: 20px;
  --fs-md: 14px;   --lh-md: 20px;
  --fs-base: 15px; --lh-base: 24px;
  --fs-lg: 17px;   --lh-lg: 26px;
  --fs-xl: 20px;   --lh-xl: 28px;
  --fs-2xl: 26px;  --lh-2xl: 32px;
  --fw-body: 400; --fw-control: 500; --fw-title: 600;
  /* Spacing */
  --s-1: 4px; --s-2: 8px; --s-3: 12px; --s-4: 16px; --s-5: 20px;
  --s-6: 24px; --s-8: 32px; --s-10: 40px; --s-12: 48px;
  /* Radius */
  --r-sm: 6px; --r-md: 10px; --r-lg: 14px; --r-full: 999px;
  /* Elevation */
  --shadow-xs: 0 1px 2px rgba(16, 16, 20, .05);
  --shadow-sm: 0 1px 3px rgba(16, 16, 20, .08), 0 1px 2px rgba(16, 16, 20, .04);
  --shadow-md: 0 8px 24px rgba(16, 16, 20, .10), 0 2px 6px rgba(16, 16, 20, .06);
  --shadow-lg: 0 24px 48px rgba(16, 16, 20, .18), 0 4px 12px rgba(16, 16, 20, .08);
  --raised-border: 0 0 0 0 transparent;
  /* Layout */
  --sidebar: 256px; --rail: 72px; --topbar-h: 56px; --tabbar-h: 64px;
  --content: 1120px; --reading: 72ch; --ask-width: 760px;
  --target: 24px;                 /* 44px on coarse pointers, below */
  /* Motion */
  --dur-fast: 150ms; --dur: 200ms; --dur-slow: 250ms;
  --ease: cubic-bezier(.2, .8, .2, 1);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]) {
    color-scheme: dark;
    --bg: #0B0B0E; --surface: #131317; --surface-2: #1A1A20; --surface-3: #24242B;
    --border: #27272F; --border-strong: #71717A;
    --text: #EDEDEF; --text-2: #A1A1AA; --text-3: #8E8E98;
    --scrim: rgba(0, 0, 0, .64); --topbar: rgba(19, 19, 23, .82);
    --accent: #A5B4FC; --accent-bg: #5B5BD6; --accent-bg-hover: #4B4BC4; --accent-on: #FFFFFF;
    --accent-soft: rgba(99, 102, 241, .16); --accent-soft-text: #C7D2FE;
    --success: #6EE7B7; --success-soft: rgba(16, 185, 129, .14);
    --warning: #FCD34D; --warning-soft: rgba(245, 158, 11, .14);
    --danger: #FCA5A5;  --danger-soft: rgba(239, 68, 68, .14);
    --danger-bg: #B91C1C; --danger-bg-hover: #991B1B;
    --info: #7DD3FC;    --info-soft: rgba(14, 165, 233, .14);
    --leave: #5EEAD4;   --leave-soft: rgba(20, 184, 166, .14);
    --ring: rgba(165, 180, 252, .32);
    --shadow-xs: 0 1px 2px rgba(0, 0, 0, .5);
    --shadow-sm: 0 2px 6px rgba(0, 0, 0, .55);
    --shadow-md: 0 10px 28px rgba(0, 0, 0, .6);
    --shadow-lg: 0 28px 56px rgba(0, 0, 0, .7);
    --raised-border: 0 0 0 1px var(--border);
  }
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0B0B0E; --surface: #131317; --surface-2: #1A1A20; --surface-3: #24242B;
  --border: #27272F; --border-strong: #71717A;
  --text: #EDEDEF; --text-2: #A1A1AA; --text-3: #8E8E98;
  --scrim: rgba(0, 0, 0, .64); --topbar: rgba(19, 19, 23, .82);
  --accent: #A5B4FC; --accent-bg: #5B5BD6; --accent-bg-hover: #4B4BC4; --accent-on: #FFFFFF;
  --accent-soft: rgba(99, 102, 241, .16); --accent-soft-text: #C7D2FE;
  --success: #6EE7B7; --success-soft: rgba(16, 185, 129, .14);
  --warning: #FCD34D; --warning-soft: rgba(245, 158, 11, .14);
  --danger: #FCA5A5;  --danger-soft: rgba(239, 68, 68, .14);
  --danger-bg: #B91C1C; --danger-bg-hover: #991B1B;
  --info: #7DD3FC;    --info-soft: rgba(14, 165, 233, .14);
  --leave: #5EEAD4;   --leave-soft: rgba(20, 184, 166, .14);
  --ring: rgba(165, 180, 252, .32);
  --shadow-xs: 0 1px 2px rgba(0, 0, 0, .5);
  --shadow-sm: 0 2px 6px rgba(0, 0, 0, .55);
  --shadow-md: 0 10px 28px rgba(0, 0, 0, .6);
  --shadow-lg: 0 28px 56px rgba(0, 0, 0, .7);
  --raised-border: 0 0 0 1px var(--border);
}

@media (pointer: coarse) {
  :root { --target: 44px; }
  input, select, textarea { font-size: 16px; }   /* no iOS zoom on focus */
}

@media (prefers-reduced-motion: reduce) {
  :root { --dur-fast: 1ms; --dur: 1ms; --dur-slow: 1ms; }
  *, *::before, *::after {
    animation-duration: 1ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 1ms !important;
    scroll-behavior: auto !important;
  }
}

body { background: var(--bg); color: var(--text); font: var(--fw-body) var(--fs-base)/var(--lh-base) var(--font); }
:focus-visible { outline: var(--focus); outline-offset: var(--focus-offset); }
html, body { max-width: 100%; overflow-x: clip; }  /* backstop only; fix the cause of any overflow */
```

The theme choice (System / Light / Dark) is stored as `data-theme` on `<html>`, set before first paint by an external `public/theme-init.js` (no inline script, so the CSP stays strict).

---

## 3. Screens

Layout rules shared by every screen:

- **375 px**: one column, 16 px side gutter, top bar (56 px) and bottom tab bar (64 px + safe area). Primary action full width at the bottom of the form or as a sticky bar.
- **768 px**: icon rail (72 px) + content, 24 px gutter. Two-column only where stated.
- **1280 px**: side panel (256 px) + content up to 1120 px, centred; text never wider than 72 characters.
- Tables never cause page scroll: on phones they become stacked cards; on wider screens a table that is still too wide scrolls inside its own focusable, labelled `.table-wrap`.
- Loading is a skeleton in the shape of the real content, inside an `aria-busy="true"` region with a hidden "Loading" label. No full-page spinners.

States that apply everywhere (shown once here, not repeated per screen):

| State | Shown as | Copy |
|---|---|---|
| Offline | Sticky banner under the top bar, `role="status"` | "You are offline. Anything you typed is kept here. Try again when you are back online." |
| Server waking up (Render free tier sleeps) | Banner with a progress line after 3 s of no answer from `/health` | "Waking the server. On the free plan this can take up to a minute." |
| Session expired (401) | Centred card, replaces the page; draft text is kept in memory | "Your session has expired." Button: "Sign in again" |
| No permission (403) | ErrorState in the page | "You do not have access to this page." Button: "Go to Ask" |
| Rate-limited (429) | Inline next to the action, button disabled with a countdown | "Too many requests. Try again in 0:23." |
| Server error (5xx) | ErrorState or toast with request id | "Something went wrong on our side. Try again. Reference: 7f3a2c." |

### 3.1 Login (`/login`, `/auth/callback`)

**Purpose**: sign in with a magic link (Supabase Auth). No passwords in Atlas.

```
375 px                        768 px                               1280 px
+-----------------------------+ +----------------------------------+ +-----------------------------------------------+
|                             | |                                  | |                                               |
|  [A] Atlas                  | |        +--------------------+    | |              +----------------------+         |
|                             | |        | [A] Atlas          |    | |              | [A] Atlas            |         |
|  Sign in                    | |        | Sign in            |    | |              | Sign in              |         |
|  We email you a link.       | |        | We email you a     |    | |              | We email you a link. |         |
|                             | |        | link. No password. |    | |              | No password.         |         |
|  Work email                 | |        | Work email         |    | |              | Work email           |         |
|  [______________________]   | |        | [________________] |    | |              | [__________________] |         |
|                             | |        | [ Email me a link ]|    | |              | [  Email me a link  ]|         |
|  [   Email me a link    ]   | |        +--------------------+    | |              +----------------------+         |
|                             | |   Synthetic demo data only.      | |          Synthetic demo data only.            |
+-----------------------------+ +----------------------------------+ +-----------------------------------------------+
```

Components: AuthCard (form card pattern), TextField, Button, Banner. Centred card with soft accent glow on 768 and 1280.

| State | Copy |
|---|---|
| Idle | Title "Sign in". Sub "We email you a link. No password." Label "Work email". Button "Email me a link" |
| Invalid email | Inline: "Enter an email address like name@company.com." |
| Sending | Button "Sending" (disabled) |
| Sent (success) | "Check your email. We sent a link to a***@company.com. It works for 1 hour." Link button "Use a different email" |
| Not invited | Same "Check your email" copy (do not reveal who has an account). Footnote: "No email after 5 minutes? Ask your admin to invite you." |
| Rate-limited | "Too many sign-in emails. Try again in 0:59." |
| Callback, working | Skeleton card, "Signing you in" |
| Callback, link expired or used | "This link has expired or was already used." Button "Send a new link" |
| Offline | Global banner; button disabled with "You are offline" |

### 3.2 Documents (`/documents`, `/documents/:id`)

**Purpose**: see the documents you may read, upload new ones, remove your own, and see which files are flagged and not used.

```
375 px                         768 px                                  1280 px
+-----------------------------+ +--------------------------------------+ +-------------------------------------------------------------+
| = Documents                 | |R| Documents          [ Upload file ] | | Side  | Documents                            [ Upload file ] |
|-----------------------------| |a| Documents you may read. Atlas only | | panel | Documents you may read. Atlas answers only from these.|
| Documents you may read.     | |i| answers from these.                | |       |-------------------------------------------------------|
| [ Upload file            ]  | |l| [Search____] [Dept v] [Flagged  ]  | |       | [Search_______] [Department v] [Region v] [Flagged]   |
| [Search_________] [Filter]  | | |--------------------------------------| |       |-------------------------------------------------------|
|-----------------------------| | | Leave policy 2025.pdf              | |       | Title             Dept   Region  Year  Passages  .. |
| Leave policy 2025.pdf       | | | hr . UK . 2025 . 14 passages   ... | |       | Leave policy 2025 hr     UK      2025  14        ... |
| hr . UK . 2025 . 14 pass.   | | |--------------------------------------| |       | Remote work       hr     All     2025  9         ... |
| [Ready]                 ... | | | Remote work.md                     | |       | Expenses.docx     fin    DE      2024  21        ... |
|-----------------------------| | | hr . All . 2025 . 9 passages   ... | |       | notes.txt         it     All     2025  -  [Flagged]  |
| notes.txt                   | | |--------------------------------------| |       |-------------------------------------------------------|
| [Flagged: not used]     ... | | | notes.txt [Flagged: not used]  ... | |       | 4 documents . 1 flagged                               |
+-----------------------------+ +--------------------------------------+ +-------------------------------------------------------------+
| Ask  Docs  Leave  Cal  More |
+-----------------------------+
```

Upload opens a **Dialog** (sheet from the bottom on phones): file picker (drag-and-drop zone on desktop, plain "Choose file" button everywhere), Department, Region, Year, a line "We check every file for hidden instructions to an AI. Flagged files are kept but never used for answers." Primary "Upload".

`/documents/:id`: title, meta, status chip, and the passages as a numbered list (`id="p-3"`), so a citation chip can link straight to `/documents/:id#p-3`; the target passage gets a 2 s soft highlight (none with reduced motion) and receives focus.

Components: PageHeader, SearchField, Select, FilterChip, DocumentList / DocumentTable, StatusChip, Menu (Open, Remove), UploadDialog, FileDrop, EmptyState, Skeleton.

| State | Copy |
|---|---|
| Loading | 4 skeleton rows |
| Empty (nothing readable) | Title "No documents yet". Body "Upload a policy or guide, then ask about it on the Ask page." Button "Upload file" |
| Empty after filter | "No documents match these filters." Button "Clear filters" |
| Upload: wrong type | Inline: "Atlas reads .txt, .md, .pdf and .docx files." |
| Upload: too big | Inline: "This file is 3.4 MB. The limit is 2 MB." |
| Upload: reading | Row appears at the top with chip "Reading" and a progress line; "Reading the file and splitting it into passages" |
| Upload: success | Toast: "Added Leave policy 2025: 14 passages in hr." |
| Upload: flagged | Toast (warning tone, stays 7 s): "Added notes.txt, but it is flagged: it looks like it contains instructions to an AI. It will not be used for answers." |
| Upload: no text found (scanned PDF) | Inline error: "We could not find any text in this file. Scanned PDFs are not supported yet." |
| Remove | Confirm dialog: title "Remove Leave policy 2025?" body "Atlas will stop using it for answers. Past answers that cited it keep their citation text." Buttons "Cancel" / "Remove document" (danger). Toast: "Removed Leave policy 2025." |
| Remove not allowed | Menu item hidden; API 403 shows toast "Only the person who uploaded it or an admin can remove it." |
| Error loading | "We could not load your documents." Button "Try again" |
| Rate-limited upload | "Too many uploads. Try again in 0:40." |
| Offline | Upload button disabled: "You are offline" |

Flagged chip text: "Flagged: not used". Its tooltip and the detail page explain: "This file looks like it contains orders for an AI model, so Atlas never uses it. An admin can review it."

### 3.3 Ask (`/ask`)

**Purpose**: ask a question in plain words; get a cited answer or a clear refusal. Full detail in section 4.

```
375 px                         768 px                                 1280 px
+-----------------------------+ +-------------------------------------+ +------------------------------------------------------------------+
| = Ask          [New chat]   | |R| Ask your documents   [New chat]   | | Side  | Ask your documents                [New conversation]      |
|-----------------------------| |a|-------------------------------------| | panel |--------------------------------------+---------------------|
| You                         | |i| You: How many days of paid leave?  | |       | You: How many days of paid leave?    | Why this answer     |
| How many days of paid leave?| |l|                                     | |       |                                      | (for answer 2)      |
|                             | | | Atlas                               | |       | Atlas                                | Evidence: passed    |
| Atlas                       | | | You get 25 days of paid annual     | |       | You get 25 days of paid annual leave | best match 0.78     |
| You get 25 days of paid     | | | leave a year [1], plus public      | |       | a year [1], plus public holidays [2] | gate 0.60           |
| annual leave a year [1],    | | | holidays [2].                      | |       |                                      | Model: Gemini Flash |
| plus public holidays [2].   | | | [1 Leave policy p.3] [2 Holidays]  | |       | [1 Leave policy . p3] [2 Holidays]   | Searched for: ...   |
| [1 Leave policy] [2 Holid.] | | | Why this answer v   Copy   Up Down | |       | Copy . Helpful? Up Down              | Sources             |
| Why this answer v           | | |                                     | |       |                                      | [1] 0.78 Leave pol  |
|                             | | | You: and in Germany?               | |       | You: and in Germany?                 | [2] 0.66 Holidays   |
| ...                         | | | Searched for: "How many days of    | |       | Searched for: "How many days of paid | 1 file skipped      |
|                             | | |  paid leave in Germany?" [Undo]    | |       |  leave in Germany?" [Ask as new]     | (flagged)           |
|-----------------------------| | |-------------------------------------| |       |--------------------------------------|                     |
| [Ask about your documents ] | | | [Ask about your documents...  ][>] | |       | [Ask about your documents...    ][Ask]                     |
| [Ask]                       | | | 500 characters max                 | |       |                                      |                     |
| Ask  Docs  Leave  Cal  More | +-------------------------------------+ +------------------------------------------------------------------+
+-----------------------------+
```

At 375 and 768 the "Why this answer" panel is a disclosure under each answer. At 1280 it is a right-hand panel (320 px) that follows the selected answer (the newest by default).

Components: ConversationLog, Message (user / assistant), AnswerText, CitationChip, SourceSheet (bottom sheet on phones, popover on desktop), RefusalCard, WhyPanel, FollowUpNote, Composer, StreamingIndicator, RateLimitNotice, StarterQuestions, EmptyState.

States and copy: see section 4.6.

### 3.4 Request leave (`/leave/new`)

**Purpose**: send a structured, validated leave request to your manager.

```
375 px                         768 px                                  1280 px
+-----------------------------+ +--------------------------------------+ +----------------------------------------------------------------+
| < Request leave             | |R| Request leave                      | | Side | Request leave                                           |
|-----------------------------| |a|--------------------------------------| | panel|------------------------------------+-------------------------|
| [i] Drafted by the          | |i| [i] Drafted by the assistant.      | |      | Form card                          | Your balance            |
|  assistant. Check it.       | |l|  Check the dates before you send.  | |      | Type      [Annual leave v]         | Annual: 18 of 25 left   |
| Type                        | | | Type        [Annual leave      v]  | |      | From      [2027-01-12]             | After this: 15          |
| [Annual leave           v]  | | | From [2027-01-12] To [2027-01-14]  | |      | To        [2027-01-14]             |-------------------------|
| From         To             | | | Half day  ( ) none (o) ...         | |      | Note (optional) [______________]   | Team that week          |
| [12 Jan 27 ] [14 Jan 27 ]   | | | Note (optional)                    | |      | 3 working days                     | 2 people off: Sam, Ana  |
| 3 working days              | | | [____________________________]     | |      | Goes to: Priya Shah (manager)      |                         |
| Note (optional)             | | | 3 working days . 15 left after     | |      | [        Send request          ]   |                         |
| [_________________________] | | | Goes to: Priya Shah                | |      |                                    |                         |
| Balance: 18 left, 15 after  | | | [         Send request          ]  | |      |                                    |                         |
| Goes to: Priya Shah         | | |--------------------------------------| |      |                                    |                         |
| [      Send request       ] | +--------------------------------------+ +----------------------------------------------------------------+
+-----------------------------+
```

Components: FormCard, Select, DateRangeField (native `<input type="date">` pair: good keyboard and screen-reader support, no custom picker), RadioGroup (full day / morning / afternoon), Textarea with counter, BalanceSummary, TeamOverlapNote, AssistantDraftNotice, Button, ConfirmDialog.

Rules: working days are computed by the API and shown before sending; the form keeps unsaved input and warns before leaving the page. Pressing "Send request" opens a short confirm dialog only when the request was drafted by the assistant (so a person reads it), otherwise it sends straight away.

| State | Copy |
|---|---|
| Loading balance | Skeleton in BalanceSummary; form usable |
| Pre-filled by assistant | Info banner: "Drafted by the assistant from your message: \"Book 3 days from 12 January\". Check every field before you send." |
| Field errors (inline, `aria-describedby`) | "Choose a start date." / "The end date must be on or after the start date." / "This is more than your 18 days left." / "These dates are in the past." / "You already asked for leave on 13 January." |
| Error summary (on submit with errors) | Box at top, focused: "Fix 2 problems before sending" with links to each field |
| Sending | Button "Sending" |
| Success | Navigate to `/leave/:id`, toast "Request sent to Priya Shah. You will see her decision here." |
| No manager set | Banner: "You have no manager in Atlas yet, so requests cannot be approved. Ask your admin." Button disabled |
| Rate-limited | "Too many requests in a short time. Try again in 0:30." |
| Offline | Button disabled: "You are offline. Your form is kept." Never auto-sends later |
| Server rejected (409 overlap) | Inline on dates: "You already have a request for these dates." Link "Open it" |

### 3.5 My leave (`/leave`, `/leave/:id`)

**Purpose**: see balance, pending and past requests, and cancel what can still be cancelled.

```
375 px                         768 px                                  1280 px
+-----------------------------+ +--------------------------------------+ +----------------------------------------------------------------+
| = My leave                  | |R| My leave          [Request leave]  | | Side | My leave                              [Request leave]   |
|-----------------------------| |a| +--------+ +--------+ +---------+  | | panel| +------------+ +------------+ +------------+            |
| [ Request leave          ]  | |i| |Annual  | |Pending | |Taken    |  | |      | |Annual left | |Pending     | |Taken 2026  |            |
| Annual  18 of 25 left       | |l| |18 / 25 | |3 days  | |7 days   |  | |      | |18 of 25    | |3 days      | |7 days      |            |
| Pending 3 days . Taken 7    | | | +--------+ +--------+ +---------+  | |      | +------------+ +------------+ +------------+            |
|-----------------------------| | | [All][Pending][Approved][Rejected]  | |      | [All][Pending][Approved][Rejected][Cancelled]            |
| [All][Pending][Approved]>   | | |--------------------------------------| |      | Dates            Type    Days  Status     Decided by    |
|-----------------------------| | | 12-14 Jan 2027 . Annual . 3 days   | |      | 12-14 Jan 2027   Annual  3     [Pending]  -             |
| 12-14 Jan 2027              | | | [Pending] waiting for Priya     ...| |      | 3-7 Aug 2026     Annual  5     [Approved] Priya, 20 Jul  |
| Annual . 3 days [Pending]   | | | 3-7 Aug 2026 . Annual . 5 days     | |      | 2 Jun 2026       Sick    1     [Rejected] Priya, 1 Jun   |
| 3-7 Aug 2026                | | | [Approved] by Priya, 20 Jul     ...| |      |                                                          |
| Annual . 5 days [Approved]  | | |--------------------------------------| |      |                                                          |
+-----------------------------+ +--------------------------------------+ +----------------------------------------------------------------+
```

`/leave/:id` shows the request card (dates, type, days, note, status) and the **AuditTimeline** (section 5.5) with a "Cancel request" button when allowed.

Components: StatTile, SegmentedFilter, LeaveList / LeaveTable, StatusChip, AuditTimeline, ConfirmDialog, EmptyState.

Status chip words (never colour only): "Pending" (warning), "Approved" (success), "Rejected" (danger), "Cancelled" (neutral), "Cancellation pending" (warning).

| State | Copy |
|---|---|
| Loading | 3 stat skeletons, 3 row skeletons |
| Empty | "No leave requests yet." Body "When you ask for time off, it shows here with your manager's decision." Button "Request leave" |
| Empty filter | "No rejected requests." |
| Cancel pending | Dialog: "Cancel your request for 12-14 January?" body "Priya will no longer see it." Buttons "Keep request" / "Cancel request". Toast "Request cancelled." |
| Cancel approved (before start) | Dialog: "Cancel approved leave for 3-7 August?" body "Your 5 days go back to your balance and Priya is told. This is saved in the request history." |
| Cannot cancel (already started) | Button hidden; note "Leave that has started cannot be cancelled here. Talk to your manager." |
| Error | "We could not load your leave." Button "Try again" |

### 3.6 Approvals queue (`/approvals`, `/approvals/:id`)

**Purpose**: the human gate. A manager sees requests waiting for them and approves or rejects each one. Details in section 5.

```
375 px                         768 px                                  1280 px
+-----------------------------+ +--------------------------------------+ +-----------------------------------------------------------------+
| = Approvals (3)             | |R| Approvals          3 waiting       | | Side | Approvals  3 waiting   | Ana Silva . Annual . 3 days       |
|-----------------------------| |a| [Waiting][Decided]                 | | panel| [Waiting][Decided]     | 12-14 Jan 2027 (Tue-Thu)          |
| [Waiting][Decided]          | |i|--------------------------------------| |      |------------------------| Note: "Family visit"              |
|-----------------------------| |l| Ana Silva                          | |      | > Ana Silva   12-14 Jan| Sent 27 Nov via the assistant     |
| Ana Silva                   | | | 12-14 Jan . Annual . 3 days        | |      |   Annual . 3 d . 2 days| ----------------------------------|
| 12-14 Jan . Annual . 3 d    | | | Balance after: 15 . 2 others off   | |      |   ago                  | Balance: 18 left, 15 after        |
| 2 others off that week      | | | [ Reject ]          [ Approve ]     | |      |   Ben Okoro    3 Feb   | Team that week: Sam, Lee off      |
| [Reject]       [Approve]    | | |--------------------------------------| |      |   Sick . 1 d           | Policy: 25 days/yr [Leave pol. 1] |
|-----------------------------| | | Ben Okoro                          | |      |                        | ----------------------------------|
| Ben Okoro ...               | | | 3 Feb . Sick . 1 day               | |      |                        | [ Reject... ]       [ Approve... ] |
| Ask  Leave  Appr  Cal  More | | | [ Reject ]          [ Approve ]     | |      |                        | History: Sent 27 Nov 10:02 by Ana |
+-----------------------------+ +--------------------------------------+ +-----------------------------------------------------------------+
```

At 1280 the queue is a master-detail split (list 360 px, detail fills the rest). At 375 and 768 each card has the two buttons, and tapping the name opens `/approvals/:id` with the full context.

Components: QueueList, RequestCard, RequestDetail, BalanceSummary, TeamOverlapNote, CitationChip (policy reference), DecisionBar, ApproveDialog, RejectDialog, AuditTimeline, StatusChip, EmptyState, Toast.

| State | Copy |
|---|---|
| Loading | 3 card skeletons |
| Empty | Title "Nothing to approve." Body "New requests from your team show up here." (success icon) |
| Approve | Dialog, see 5.2 |
| Reject | Dialog with required reason, see 5.2 |
| Success | Card leaves the list with a 200 ms fade (none with reduced motion); toast "Approved Ana Silva's leave, 12-14 January. Ana has been told." Focus moves to the next card, or to the empty state |
| Already decided elsewhere (409) | Card updates in place: "Already approved by Raj Patel at 10:14." Buttons removed |
| Own request | Never shown here; if opened by URL: "You cannot approve your own request. It goes to your manager." |
| Not your team (403) | "This request belongs to another team." |
| Error | "We could not load the queue." Button "Try again" |
| Rate-limited | Buttons disabled: "Too many actions. Try again in 0:15." |
| Offline | Buttons disabled: "You are offline. Decisions need a connection." |

### 3.7 Team calendar (`/calendar`, `/calendar?view=list`)

**Purpose**: see who is off and when (approved leave only; pending is optional and marked).

```
375 px (list view by default)  768 px (month grid)                     1280 px (month grid + side list)
+-----------------------------+ +--------------------------------------+ +-------------------------------------------------------------------+
| = Team calendar             | |R| Team calendar   [Month][List]      | | Side | Team calendar           [Month][List] [Team: Support v]    |
|-----------------------------| |a| < January 2027 >      [Today]      | | panel| < January 2027 >  [Today]  [x] Show pending                |
| [Month][List]  [Today]      | |i| Mo  Tu  We  Th  Fr  Sa  Su         | |      | Mo     Tu     We     Th     Fr     Sa   Su | This month    |
| < January 2027 >            | |l| .   .   .   .   1   2   3          | |      |                            1      2    3  | 12-14 Ana     |
|-----------------------------| | | 4   5   6   7   8   9   10         | |      | 4      5      6      7      8      9    10 | Annual        |
| Tue 12 Jan                  | | | 11  12  13  14  15  16  17         | |      | 11     12     13     14     15     16   17 | 20 Ben        |
|  Ana Silva  Annual          | | |     Ana Ana Ana                    | |      |        [Ana][Ana][Ana]                    | Sick          |
|  Sam Lee    Annual          | | |     Sam +1                         | |      |        [Sam][+1 ]                         | 25-29 Sam     |
| Wed 13 Jan                  | | | 18  19  20  21  22  23  24         | |      | 18     19     20     21     22     23   24 | Annual        |
|  Ana Silva  Annual          | | |         Ben                        | |      |               [Ben]                       |               |
|  Sam Lee    Annual          | | | ...                                | |      | ...                                       |               |
+-----------------------------+ +--------------------------------------+ +-------------------------------------------------------------------+
```

The **list view is the accessible primary** and the default under 768 px (a month grid at 375 px cannot hold names without tiny text). The grid is a real `<table>` with a `<caption>` ("January 2027, approved leave for Support team"), `<th scope="col">` day names, and each day cell holding a list of names. "+1" is a button: "Show 1 more person off on 13 January". Pressing a day opens a popover (sheet on phones) listing everyone off that day.

Components: CalendarToolbar, SegmentedControl (Month / List), MonthGrid, AgendaList, LeaveChip (`--leave` tone; pending shown dashed with the word "Pending"), DayPopover, TeamSelect (admin), EmptyState.

| State | Copy |
|---|---|
| Loading | Grid skeleton or 5 list skeleton rows |
| Empty month | List: "No one is off in January 2027." Grid shows normally with the same sentence under the caption |
| Error | "We could not load the calendar." Button "Try again" |
| No team | "You are not in a team yet, so there is no team calendar. Ask your admin." |
| Offline | Shows the last loaded month with "You are offline. This may be out of date." |
| Today | Today's cell has an accent outline and "Today" in the cell's accessible name |

### 3.8 Admin: overview, audit log, people (`/admin`, `/admin/audit`, `/admin/people`)

**Purpose**: health and quality of the assistant (observability), every consequential action (audit), and who has which role.

```
375 px                         768 px                                  1280 px
+-----------------------------+ +--------------------------------------+ +------------------------------------------------------------------+
| = Admin                     | |R| Admin  [Overview][Audit][People]   | | Side | Admin   [Overview] [Audit log] [People]   Last 7 days v   |
| [Overview][Audit][People]   | |a| Last 7 days v                      | | panel| +----------+ +----------+ +----------+ +----------+      |
| Last 7 days v               | |i| +----------+ +----------+          | |      | |Questions | |Refused   | |p95 time  | |Fallback  |      |
| +-------------------------+ | |l| |Questions | |Refused   |          | |      | |412       | |18% (74)  | |4.2 s     | |6% (25)   |      |
| | Questions 412           | | | | |412       | |18%       |          | |      | +----------+ +----------+ +----------+ +----------+      |
| | Refused 18% (74)        | | | | +----------+ +----------+          | |      | API [Healthy]  Model [Rate-limited 3x]  DB [Healthy]     |
| | p95 4.2 s . Fallback 6% | | | | +----------+ +----------+          | |      | Most refused questions        | Flagged files (1)        |
| +-------------------------+ | | | |p95 4.2 s | |Fallback  |          | |      | "parking policy" 9            | notes.txt  hr  [Review]  |
| Services                    | | | +----------+ +----------+          | |      | "bonus dates" 6               |                          |
| API Healthy . Model 3x 429  | | | Most refused questions (table)     | |      | Recent requests (table, scrolls inside itself)           |
| Most refused questions      | | | Flagged files                      | |      |                                                          |
+-----------------------------+ +--------------------------------------+ +------------------------------------------------------------------+
```

Overview tiles: questions asked, refusal rate, answer time p50 and p95, model fallback rate (extractive answer used because the model failed or was rate-limited), rate-limit hits, uploads and flagged files, leave requests waiting longer than 3 days. Each tile has a word label and a number; trends are text ("up 4 from last week"), no chart is required. The "Recent requests" table lists request id, time, kind (ask / upload / leave), result (answered / refused / error), time taken, generator; it never shows the question text unless the admin presses "Show question" (logged).

Audit log: filter by person, action, date range; columns Time, Who, Action, Target, Details, Request id; "Download CSV". On phones each entry is a stacked card. Read-only: nothing in the audit log can be edited or deleted from the UI.

People: invite by email, set role (employee / manager / admin), department, manager. Changing a role opens a confirm dialog ("Make Ana Silva a manager? She will see and decide her team's leave requests.").

| State | Copy |
|---|---|
| Loading | Tile and table skeletons |
| Empty (new install) | "No activity yet. Numbers appear after the first question." |
| Audit empty filter | "No actions match these filters." Button "Clear filters" |
| Service down | Tile chip "Down" (danger) with text "The model service did not answer the last health check at 10:42." |
| Error | "We could not load the numbers." Button "Try again" |
| CSV ready | Toast "Downloaded audit-2026-11-27.csv (212 rows)." |

### 3.9 Error, 404 and empty states

```
375 px                         768 px / 1280 px (centred card on the canvas, same content)
+-----------------------------+ +--------------------------------------------------+
|                             | |                                                  |
|        [compass icon]       | |            +-----------------------------+       |
|   We cannot find that page  | |            | [compass icon]              |       |
|   The link may be old or    | |            | We cannot find that page    |       |
|   mistyped.                 | |            | The link may be old or      |       |
|   [     Go to Ask       ]   | |            | mistyped.  [Go to Ask]      |       |
|                             | |            +-----------------------------+       |
+-----------------------------+ +--------------------------------------------------+
```

| Case | Title | Body | Action |
|---|---|---|---|
| 404 | "We cannot find that page" | "The link may be old or mistyped." | "Go to Ask" |
| Unknown record (document, request) | "This item is not available" | "It may have been removed, or you may not have access." (same text for both, so nothing leaks) | "Back" |
| App crash (error boundary) | "Something broke on this page" | "Reload to try again. Reference: 7f3a2c." | "Reload page" |
| Session expired | "Your session has expired" | "Sign in again to continue. What you typed is kept on this page." | "Sign in again" |
| Generic empty | EmptyState: icon, one-line title, one sentence of what to do next, the action button when there is one | | |

---

## 4. The Ask screen in detail

### 4.1 Answer anatomy

```
+----------------------------------------------------------+
| Atlas                                     [Answered]      |
| You get 25 days of paid annual leave a year [1], plus     |
| public holidays in your region [2].                       |
|                                                           |
| Sources  [1 Leave policy 2025 . p.3]  [2 Holidays UK]     |
| Why this answer  v                Copy   Helpful? [^] [v] |
+----------------------------------------------------------+
```

- The answer text is **plain text**. The client splits it on the pattern `\[(\d{1,2})\]` and renders each marker as a `CitationChip` only if that number exists in `sources`; any other marker stays as text. No HTML, no `dangerouslySetInnerHTML`.
- **Inline marker** `[1]`: a small button inside the sentence, accessible name "Source 1: Leave policy 2025, passage 3".
- **Source row** under the answer: one chip per cited source (title plus passage), in citation order. Sources that were retrieved but not cited are inside "Why this answer", not here, so the row only shows real evidence.
- **Pressing a chip** opens the SourceSheet: the passage text with the quoted sentence highlighted (`<mark>`), the document title, department, region, year, and a link "Open in the document" to `/documents/:id#p-3`. Phones: bottom sheet (dialog, focus moves in, Back closes). Desktop: a popover anchored to the chip, Esc closes, focus returns to the chip.
- **Quote check**: if the API reports that a cited passage does not contain the quoted text (guardrail failure), the chip shows "Not verified" and the answer gets a warning line "One citation could not be checked against the document." This never happens silently.
- Footer actions: "Copy" (copies the answer plus sources as plain text), "Helpful?" thumbs (`aria-pressed`), logged with the request id.

### 4.2 Refusal

A refusal is a result, not an error: warning-soft card, not red, with an icon and the word "Not in your documents".

```
+----------------------------------------------------------+
| Atlas                              [Not in your documents]|
| I could not find this in the documents you can read, so   |
| I will not guess.                                         |
| Why: the closest passage scored 0.41; answers need 0.60.  |
| Try:  . Ask it another way                                |
|       . Browse documents                                  |
|       . Ask your manager or HR directly                   |
| Why this answer  v                                        |
+----------------------------------------------------------+
```

Refusal kinds, each with its own one-line reason (the API sends a `reason` code; the UI maps it to copy):

| Code | Chip | Reason line |
|---|---|---|
| `no_evidence` | "Not in your documents" | "Nothing in the documents you can read answers this." |
| `low_evidence` | "Not in your documents" | "The closest passage scored 0.41; answers need 0.60." |
| `no_documents` | "No documents yet" | "There are no documents you can read yet. Upload one first." Button "Upload file" |
| `out_of_scope` | "Outside Atlas" | "Atlas answers from company documents and handles leave. It cannot help with this." |
| `other_person` | "Not allowed" | "Atlas cannot share another person's leave or details." |
| `unsafe_input` | "Blocked" | "This message looked like an instruction to change how Atlas works, so it was not run." |
| `unverified_citation` | "Could not check" | "Atlas found an answer but could not match it to the document text, so it is not shown." |

Same wording rule as the evidence gate: never "I think" or a partial guess after a refusal.

### 4.3 "Why this answer" panel

A disclosure under each answer (phones, tablets) or the right panel (1280 px). Plain words first, numbers second.

| Row | Example | Notes |
|---|---|---|
| Result | "Answered from 2 passages" or "Refused: not enough evidence" | |
| Evidence gate | "Passed: best match 0.78, needs 0.60" / "Not passed: best match 0.41, needs 0.60" | With a one-line note: "The score shows how close a passage is to your question. It is a guide, not a guarantee." (honest, from the Week 2 Day 4 finding) |
| Searched for | "How many days of paid leave do I get in Germany?" | Only when a follow-up was rewritten |
| Sources considered | List: `[1] 0.78 Leave policy 2025 . passage 3 . cited` / `[3] 0.52 Expenses . passage 9 . not used` | Each row opens the SourceSheet |
| Files skipped | "1 file was skipped because it is flagged (it looks like it contains instructions to an AI)." | Shows the file name only if the person may read it; otherwise "1 file you cannot see was skipped" is NOT shown (no count leaks) |
| How it was written | "Written by Gemini 2.0 Flash from the passages" or "Quoted directly from the document (the AI model was busy)" | Fallback is never hidden |
| Time | "2.1 s (search 0.3 s, writing 1.8 s)" | `tabular-nums` |
| Reference | "Request 7f3a2c" with Copy | For support and the audit log |

### 4.4 Follow-up behaviour

- The last 3 question-and-answer pairs are sent as history. Conversation lives in memory only (not saved in the browser), so it is gone on reload; "New conversation" clears it on purpose and moves focus to the composer.
- When the API rewrites a short follow-up ("and in Germany?"), the answer shows **"Searched for: How many days of paid leave do I get in Germany?"** with a button **"Ask as a new question instead"**. This exists because the Week 2 assistant once glued an unrelated question to the previous one (AI failure 2 in the status report); the person can always undo the rewrite.
- A leave-shaped message ("Book 3 days from 12 January") is not acted on in the chat. Atlas replies "I drafted a leave request for 12-14 January (3 working days). Open it to check and send." with one button **"Review and send"** that opens `/leave/new` pre-filled. Nothing is sent from the chat.
- Starter questions on the empty state are buttons that fill the composer (they do not send), so the person can edit first.

### 4.5 Streaming and slow-model states

Timeline after pressing Ask (Gemini free tier can be slow or rate-limited; Render can be asleep):

| Time | What the person sees | Screen reader hears |
|---|---|---|
| 0 s | Question appears in the log; composer clears; Ask button becomes "Stop" | nothing yet |
| > 0.8 s | Assistant bubble with 3 skeleton lines and "Searching your documents" | "Searching your documents" (polite status, once) |
| Search done | "Writing the answer" ; streamed text appears with a caret (no caret blink under reduced motion) | nothing while text streams |
| > 8 s | Line under the bubble: "Still working. The free AI model is slow right now." | announced once |
| Done | Chips, footer and "Why this answer" appear (citations are shown only after the full answer is checked) | "Answer ready, with 2 sources." or "Atlas could not find this in your documents." |
| > 30 s | Stop; error card: "This took too long." Buttons "Try again" and "Get a quick answer" (extractive, no AI wording) | error announced (`role="alert"`) |
| Stop pressed | Bubble shows the partial text greyed with "Stopped. This part was not checked." No citations shown for a stopped answer | "Stopped" |

Streamed partial text is never shown as final: until "Done", the bubble carries the label "Writing, not checked yet".

### 4.6 All Ask states and copy

| State | Copy |
|---|---|
| Empty (no conversation) | Title "Ask your documents". Body "Answers come only from documents you can read, with sources. If they do not say, Atlas tells you." Starter buttons: "How many days of paid leave do I get?", "What is the remote work policy?", "Book 3 days of leave from 12 January" |
| No documents at all | "There are no documents you can read yet." Button "Upload file" (composer disabled with that reason as its description) |
| Composer | Label "Ask about your documents" (visible, sr-only on phones only if the placeholder repeats it). Hint "Up to 500 characters. Enter to send, Shift+Enter for a new line." |
| Too short / too long | "Type at least 2 characters." / "Keep it under 500 characters (you have 512)." |
| Answer (success) | As 4.1 |
| Refusal | As 4.2 |
| Fallback answer | Chip "Quoted answer"; line "The AI model was busy, so this is the matching passage word for word." |
| Rate-limited (Atlas or model quota) | Inline under the composer, `role="status"`: "You have asked a lot in the last minute. You can ask again in 0:23." Ask disabled, countdown in `tabular-nums`; the typed question is kept |
| Error | Error card in the log, `role="alert"`: "We could not get an answer. Try again." Button "Try again" (re-sends the same question) and reference id |
| Offline | Composer stays usable; Ask disabled with "You are offline. Your question is kept." |
| Session expired mid-question | The question stays in the composer after sign-in |

---

## 5. The approval step (the human gate)

### 5.1 How the gate is shown

- Every leave request has one visible state line: "Waiting for Priya Shah" / "Approved by Priya Shah on 28 Nov" / "Rejected by Priya Shah on 28 Nov: overlaps with the release week".
- Requests drafted by the assistant carry a chip **"Drafted by the assistant"** everywhere they appear (employee form, manager card, audit), so the manager knows a person confirmed an AI draft. The manager's card also shows "Sent by Ana Silva after review" because the employee had to press "Send request".
- The decision area shows the facts the manager needs, not just two buttons: dates with weekdays, working days, balance before and after, who else in the team is off, and the policy line with a citation chip (from the same knowledge base).
- Managers never see their own requests in the queue; the API also refuses self-approval.

### 5.2 Confirm dialogs

Approve:

```
+-----------------------------------------------+
| Approve Ana Silva's leave?                     |
| 12-14 January 2027 . Annual leave . 3 days     |
| Ana's balance goes from 18 to 15 days.         |
| Sam Lee is also off on 12-13 January.          |
| Ana is told, and it shows on the team calendar.|
|                                                |
|                   [ Cancel ]  [ Approve leave ]|
+-----------------------------------------------+
```

Reject:

```
+-----------------------------------------------+
| Reject Ana Silva's leave?                      |
| 12-14 January 2027 . Annual leave . 3 days     |
| Reason (Ana will see this)                     |
| [Overlaps with the release week, can we...  ]  |
| At least 5 characters.                         |
|                   [ Cancel ]  [ Reject leave ] |
+-----------------------------------------------+
```

Rules: native `<dialog>` with `showModal()`; title says the action, body says the consequence; initial focus on the dialog title (so the summary is read first), then Tab reaches the buttons; Cancel is first in the tab order and is the Esc action; the confirm button says the action ("Approve leave", "Reject leave"), never "OK"; the reason field is required for reject and validated inline; double-submit is blocked (button shows "Approving" and the dialog cannot close until the API answers); each decision sends an idempotency key so a retry never decides twice.

### 5.3 Undo rules

There is **no fake undo** (no "Undo" toast that secretly delays the API call): a decision is saved when the manager confirms, and the employee is told at once. Instead:

| Who | What | Until when | How it shows |
|---|---|---|---|
| Employee | Cancel a pending request | Any time before a decision | "Cancel request" on the request; audited |
| Employee | Cancel approved leave | Before the first day | Dialog explains days return to the balance and the manager is told; audited |
| Manager | Reverse own approval ("Withdraw approval") | Before the first day, reason required | Request returns to "Rejected" with the reason; employee told; audited |
| Manager | Reverse a rejection | Not possible; the employee sends a new request | Note on the rejected request: "Send a new request if plans change" |
| Admin | Any of the above for any team | Same limits, reason required | Audit shows "by admin" |

Nothing can be changed after the leave has started, and nothing is ever deleted: every change is a new audit event.

### 5.4 Agent-driven actions

If the agent (Week 3 workflow) proposes an action, the UI treats it exactly like a draft: it shows what will happen, who it affects, and needs a human press. The agent's own text can never change the dialog's wording, and text inside documents is displayed as data only (it cannot add buttons or links).

### 5.5 Audit trail display

On `/leave/:id`, `/approvals/:id` and in the admin audit log, as an ordered list (`<ol>`), newest last, each entry with time (`<time datetime>`, full date on hover and in the accessible name), actor, action and detail:

```
History
 o 27 Nov 2026, 10:01  Ana Silva asked the assistant: "Book 3 days from 12 January"
 o 27 Nov 2026, 10:01  Assistant drafted a request: 12-14 Jan, Annual, 3 days
 o 27 Nov 2026, 10:02  Ana Silva checked and sent the request to Priya Shah
 o 28 Nov 2026, 09:15  Priya Shah approved. Balance 18 -> 15
 o 28 Nov 2026, 09:15  Added to the Support team calendar
```

Each entry has an icon with an `aria-hidden` mark and the words carry the meaning. Admin view adds the request id and a link to the matching "Recent requests" row.

---

## 6. Accessibility checklist (WCAG 2.2 AA)

Bar: zero axe violations (WCAG 2.0, 2.1, 2.2 A and AA tags) in light and dark at 375, 768 and 1280 px, with dialogs, sheets and the drawer open.

| # | Item | How to test |
|---|---|---|
| 1 | **Skip link** "Skip to main content" is the first Tab stop and moves focus to `<main>` | Keyboard: Tab once from page load, Enter, next Tab lands in the page |
| 2 | **Keyboard order** follows the visual order: top bar, nav, page header, page content, primary action. Ask page: log, then composer; the "Why" panel comes after the answer it explains | Keyboard walk on every screen at 375 and 1280; Playwright asserts the first 10 focus stops on Ask and Approvals |
| 3 | **Route change** moves focus to the page `h1` (tabindex -1) and updates `document.title` ("Approvals (3) - Atlas") | Screen reader (NVDA + Firefox, VoiceOver + Safari): the new page title is read; Playwright checks `document.activeElement` |
| 4 | **Dialogs**: `<dialog>` + `showModal()`; focus goes to the title; Tab stays inside; Esc and Android Back cancel; focus returns to the opener; background is inert | Keyboard: open approve, Tab cycles 3 stops, Esc, focus back on "Approve"; Playwright asserts opener focus after close |
| 5 | **Answers appearing**: the conversation is `role="log"` with `aria-live="polite"` but **streamed tokens are not announced**: during streaming the bubble is `aria-busy="true"`; one separate `role="status"` region announces "Searching your documents", "Answer ready, with 2 sources" or the refusal line, once | NVDA and VoiceOver: ask a question; you should hear 2 short messages, not a word stream; check the answer is reachable by heading/arrow keys after |
| 6 | **Errors** use `role="alert"` (error card, failed toast); success uses `role="status"`; validation messages are inline, not toasts | axe passes; screen reader announces "We could not get an answer" once |
| 7 | **Rate-limit countdown** is not announced every second: the status text is announced once ("You can ask again in 23 seconds"), then again only when it is possible to ask ("You can ask again now") | Screen reader: no repeated chatter during the countdown |
| 8 | **Citation chips** are buttons with full names ("Source 1: Leave policy 2025, passage 3"), not just "[1]" | axe `button-name`; screen reader reads the full name |
| 9 | **Calendar**: list view is a full alternative (same data, headings per day, `<ul>` of people); grid is a `<table>` with `<caption>` and `scope` headers; "+N" buttons have full names; today and pending are in words, not only colour | Screen reader table navigation (Ctrl+Alt+arrows in NVDA); compare list and grid show the same people (Playwright) |
| 10 | **Forms**: every field has a visible `<label>`; hints and errors linked with `aria-describedby`; invalid fields `aria-invalid="true"`; on submit with errors an error summary gets focus and links to each field; required marked in words ("required") | Keyboard: submit an empty leave form, summary is focused, link moves to the field; axe `label`, `aria-valid-attr-value` |
| 11 | **Target size**: 44 x 44 px on touch (`pointer: coarse`), at least 24 x 24 px everywhere (WCAG 2.5.8) including the inline `[1]` chips and calendar "+N" | Playwright measures bounding boxes of all buttons and links at 375 px with `hasTouch`; fail under 44 |
| 12 | **Focus visible** on every control, never hidden behind the sticky top bar or tab bar (WCAG 2.4.11): `scroll-padding-top` and `scroll-padding-bottom` match the bars | Keyboard walk at 375 px; check the focused item is never covered |
| 13 | **Contrast** as computed in section 2.1, both themes | axe `color-contrast` in light and dark; manual check of states axe skips (hover, focus, disabled text which still has a word reason) |
| 14 | **Reflow** at 320 CSS px and 400% zoom with no sideways scroll; text spacing override (WCAG 1.4.12) does not clip | Playwright checks `scrollWidth <= clientWidth` at 320, 375, 768, 1280; manual browser zoom 400% |
| 15 | **Reduced motion**: no shimmer, no fade, no caret blink | Playwright with `reducedMotion: "reduce"`; computed transition duration is ~1 ms |
| 16 | **Status not by colour alone**: chips carry words; flagged files say "Flagged: not used" | Visual check in greyscale (DevTools rendering emulation) |
| 17 | **Landmarks and headings**: one `main`, `nav` labelled "Main", one `h1` per page, no skipped levels | axe `landmark-one-main`, `page-has-heading-one`, `heading-order` |
| 18 | **Language and names**: `<html lang="en">`; icon-only buttons have `aria-label`; icons `aria-hidden` | axe `html-has-lang`, `button-name` |
| 19 | **Time limits**: the session expiry and rate-limit never lose typed text (WCAG 2.2.1 style) | Expire a token in a test; the draft is still in the composer after sign-in |
| 20 | **Accessible authentication** (WCAG 3.3.8): magic link, no puzzle, email field allows paste and autofill (`autocomplete="email"`) | Manual: paste works, password managers fill |
| 21 | **Consistent help** (WCAG 3.2.6): "Help" link in the account menu in the same place on every page | Manual check across pages |
| 22 | **Redundant entry** (WCAG 3.3.7): leave form keeps values after an error and after an assistant draft | Playwright: submit with an API error, fields keep values |

---

## 7. Component inventory and folder layout

### 7.1 Props sketches (TypeScript signatures only)

```ts
// ---- shared types (web/src/lib/types.ts) ----
type Role = "employee" | "manager" | "admin";
type Tone = "ok" | "warn" | "bad" | "info" | "leave" | "none";
type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled" | "cancellation_pending";
type RefusalCode = "no_evidence" | "low_evidence" | "no_documents" | "out_of_scope" | "other_person" | "unsafe_input" | "unverified_citation";
interface Me { id: string; name: string; email: string; role: Role; departments: string[]; teamId: string | null; managerName: string | null }
interface Source { n: number; docId: string; title: string; passage: number; text: string; quote?: string; similarity: number | null; cited: boolean; verified: boolean }
interface Answer { requestId: string; text: string; refused: boolean; reason?: RefusalCode; sources: Source[]; bestSimilarity: number | null; gate: number; standaloneQuestion?: string; generator: "model" | "extractive"; modelName?: string; flaggedSkipped: string[]; timingMs: { total: number; search: number; write: number }; draft?: LeaveDraft }
interface LeaveDraft { type: string; from: string; to: string; halfDay?: "am" | "pm"; note?: string; sourceMessage: string }
interface AuditEvent { id: string; at: string; actor: { id: string; name: string } | "assistant" | "system"; action: string; detail: string; requestId?: string }

// ---- app shell ----
function AppShell(props: { me: Me; children: React.ReactNode }): JSX.Element;
function SideNav(props: { me: Me; folded: boolean; approvalsWaiting: number; onToggle(): void }): JSX.Element;
function TabBar(props: { me: Me; approvalsWaiting: number; onMore(): void }): JSX.Element;
function Drawer(props: { open: boolean; onClose(): void; returnFocusTo: React.RefObject<HTMLElement>; children: React.ReactNode }): JSX.Element;
function TopBar(props: { title: string; onMenu(): void }): JSX.Element;
function AccountMenu(props: { me: Me; onSignOut(): void }): JSX.Element;
function GlobalBanners(props: { online: boolean; serverWaking: boolean }): JSX.Element;

// ---- primitives ----
function Button(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md"; busy?: boolean; busyLabel?: string; icon?: IconName }): JSX.Element;
function IconButton(props: React.ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }): JSX.Element;
function Icon(props: { name: IconName; size?: 16 | 18 | 20 | 22 }): JSX.Element;
function TextField(props: { id: string; label: string; value: string; onChange(v: string): void; hint?: string; error?: string; required?: boolean; type?: "text" | "email" | "search"; maxLength?: number; autoComplete?: string }): JSX.Element;
function Textarea(props: { id: string; label: string; value: string; onChange(v: string): void; maxLength: number; hint?: string; error?: string; onSubmitShortcut?(): void }): JSX.Element;
function Select<T extends string>(props: { id: string; label: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void; error?: string }): JSX.Element;
function DateRangeField(props: { idPrefix: string; from: string; to: string; onChange(r: { from: string; to: string }): void; min?: string; errors?: { from?: string; to?: string } }): JSX.Element;
function RadioGroup<T extends string>(props: { legend: string; name: string; value: T; options: { value: T; label: string }[]; onChange(v: T): void }): JSX.Element;
function Chip(props: { tone: Tone; children: React.ReactNode; dashed?: boolean }): JSX.Element;
function StatusChip(props: { status: LeaveStatus }): JSX.Element;
function SegmentedControl<T extends string>(props: { label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange(v: T): void }): JSX.Element;
function FilterChip(props: { pressed: boolean; onToggle(): void; children: React.ReactNode }): JSX.Element;
function Card(props: { title?: string; subtitle?: string; children: React.ReactNode; as?: "section" | "article" | "div" }): JSX.Element;
function StatTile(props: { label: string; value: string; detail?: string; tone?: Tone }): JSX.Element;
function DataTable<T>(props: { caption: string; columns: { key: keyof T | string; header: string; render?(row: T): React.ReactNode; numeric?: boolean }[]; rows: T[]; rowKey(row: T): string; stackOnPhone?: boolean }): JSX.Element;
function SafeLink(props: { href: string; children: React.ReactNode; external?: boolean }): JSX.Element; // renders text only if href is not https: or an app route
function Skeleton(props: { lines?: number; shape?: "row" | "card" | "tile" | "grid"; label?: string }): JSX.Element;
function EmptyState(props: { icon: IconName; title: string; body: string; action?: { label: string; onClick?(): void; to?: string } }): JSX.Element;
function ErrorState(props: { title?: string; body: string; requestId?: string; onRetry?(): void }): JSX.Element;
function Banner(props: { tone: Tone; children: React.ReactNode; live?: "polite" | "assertive" | "off" }): JSX.Element;
function RateLimitNotice(props: { retryAt: number; what: string; onReady(): void }): JSX.Element;
function ErrorSummary(props: { errors: { fieldId: string; message: string }[] }): JSX.Element;

// ---- layers ----
function useConfirm(): (o: { title: string; body: React.ReactNode; confirmLabel: string; danger?: boolean; reason?: { label: string; minLength: number } }) => Promise<{ ok: boolean; reason?: string }>;
function Sheet(props: { open: boolean; title: string; onClose(): void; children: React.ReactNode }): JSX.Element; // dialog on phones, popover on desktop
function useToast(): { show(o: { tone: "ok" | "info" | "bad" | "warn"; text: string; requestId?: string }): void };
function useLayer(open: boolean, onClose: () => void): void; // Android Back closes the top layer

// ---- ask ----
function AskPage(): JSX.Element;
function ConversationLog(props: { turns: { id: string; question: string; answer?: Answer; error?: string; streaming?: string }[]; selectedId?: string; onSelect(id: string): void }): JSX.Element;
function AnswerText(props: { text: string; sources: Source[]; onCite(n: number): void }): JSX.Element;
function CitationChip(props: { source: Source; variant: "inline" | "row"; onOpen(n: number): void }): JSX.Element;
function SourceSheet(props: { source: Source | null; onClose(): void }): JSX.Element;
function RefusalCard(props: { code: RefusalCode; bestSimilarity: number | null; gate: number; onRephrase(): void }): JSX.Element;
function WhyPanel(props: { answer: Answer; layout: "disclosure" | "side" }): JSX.Element;
function FollowUpNote(props: { standaloneQuestion: string; onAskAsNew(): void }): JSX.Element;
function StreamingIndicator(props: { phase: "searching" | "writing" | "slow"; onStop(): void }): JSX.Element;
function Composer(props: { value: string; onChange(v: string): void; onSubmit(): void; disabledReason?: string; busy: boolean; onStop(): void }): JSX.Element;
function DraftCard(props: { draft: LeaveDraft; onReview(): void }): JSX.Element;
function StarterQuestions(props: { items: string[]; onPick(q: string): void }): JSX.Element;

// ---- documents ----
function DocumentsPage(): JSX.Element;
function DocumentList(props: { docs: DocSummary[]; canRemove(d: DocSummary): boolean; onRemove(d: DocSummary): void }): JSX.Element;
function UploadDialog(props: { open: boolean; departments: string[]; onClose(): void; onUploaded(r: UploadResult): void }): JSX.Element;
function FileDrop(props: { accept: string; maxBytes: number; onFile(f: File): void; error?: string }): JSX.Element;
function DocumentDetail(props: { docId: string; focusPassage?: number }): JSX.Element;

// ---- leave ----
function LeaveForm(props: { initial?: LeaveDraft; balance: Balance | null; managerName: string | null; onSubmitted(id: string): void }): JSX.Element;
function BalanceSummary(props: { balance: Balance | null; requestedDays?: number }): JSX.Element;
function TeamOverlapNote(props: { from: string; to: string; teamId: string }): JSX.Element;
function AssistantDraftNotice(props: { sourceMessage: string }): JSX.Element;
function LeaveList(props: { requests: LeaveRequest[]; filter: LeaveStatus | "all" }): JSX.Element;
function AuditTimeline(props: { events: AuditEvent[]; showRequestIds?: boolean }): JSX.Element;

// ---- approvals ----
function ApprovalsPage(): JSX.Element;
function RequestCard(props: { request: LeaveRequest; onApprove(): void; onReject(): void; busy?: boolean }): JSX.Element;
function RequestDetail(props: { request: LeaveRequest; policySource?: Source }): JSX.Element;
function DecisionBar(props: { request: LeaveRequest; disabledReason?: string; onDecide(d: { decision: "approve" | "reject"; reason?: string }): Promise<void> }): JSX.Element;

// ---- calendar ----
function CalendarPage(): JSX.Element;
function CalendarToolbar(props: { month: string; view: "month" | "list"; onMonth(m: string): void; onView(v: "month" | "list"): void; teams?: { id: string; name: string }[]; teamId?: string; onTeam?(id: string): void; showPending: boolean; onShowPending(v: boolean): void }): JSX.Element;
function MonthGrid(props: { month: string; entries: CalendarEntry[]; caption: string; onDay(date: string): void }): JSX.Element;
function AgendaList(props: { month: string; entries: CalendarEntry[] }): JSX.Element;

// ---- admin ----
function AdminOverview(props: { range: "1d" | "7d" | "30d" }): JSX.Element;
function AuditLogTable(props: { filter: { actor?: string; action?: string; from?: string; to?: string } }): JSX.Element;
function PeopleTable(): JSX.Element;
function ServiceHealth(props: { services: { name: string; status: "healthy" | "degraded" | "down"; detail: string }[] }): JSX.Element;
```

### 7.2 Folder layout (`web/src`)

```
web/
  index.html                  meta viewport-fit=cover, theme-color (light/dark), no inline script
  public/theme-init.js        sets data-theme before first paint
  vercel.json                 CSP and security headers, SPA rewrite
  src/
    main.tsx
    App.tsx                   routes, auth guard, error boundary
    styles.css                tokens at the top (section 2.3), then base, then components
    lib/
      api.ts                  fetch wrapper: auth header, timeouts, AbortController, 401/403/429/5xx mapping, Retry-After, request id
      auth.ts                 Supabase client (public URL + anon key only), session helpers
      stream.ts               reads the streamed answer (fetch + ReadableStream), no EventSource with tokens in the URL
      citations.ts            splits answer text into text and citation parts (pure, unit tested)
      safeUrl.ts              https-only / internal-route check (pure, unit tested)
      layers.ts               Android Back closes top layer
      format.ts               dates, working days display, durations (Intl, tabular)
      online.ts               useOnline(), server-waking detection
      types.ts
    components/
      shell/                  AppShell, SideNav, TabBar, Drawer, TopBar, AccountMenu, GlobalBanners
      ui/                     Button, IconButton, Icon, TextField, Textarea, Select, DateRangeField, RadioGroup,
                              Chip, StatusChip, SegmentedControl, FilterChip, Card, StatTile, DataTable, SafeLink,
                              Skeleton, EmptyState, ErrorState, Banner, RateLimitNotice, ErrorSummary, Sheet,
                              Toast, Confirm
      ask/                    ConversationLog, AnswerText, CitationChip, SourceSheet, RefusalCard, WhyPanel,
                              FollowUpNote, StreamingIndicator, Composer, DraftCard, StarterQuestions
      documents/              DocumentList, UploadDialog, FileDrop, PassageList
      leave/                  LeaveForm, BalanceSummary, TeamOverlapNote, AssistantDraftNotice, LeaveList, AuditTimeline
      approvals/              RequestCard, RequestDetail, DecisionBar
      calendar/               CalendarToolbar, MonthGrid, AgendaList, DayPopover
      admin/                  ServiceHealth, AuditLogTable, PeopleTable
    pages/
      Login.tsx  AuthCallback.tsx  Ask.tsx  Documents.tsx  DocumentDetail.tsx
      MyLeave.tsx  LeaveNew.tsx  LeaveDetail.tsx  Approvals.tsx  ApprovalDetail.tsx
      Calendar.tsx  AdminOverview.tsx  AdminAudit.tsx  AdminPeople.tsx  NotFound.tsx
    test/                     Vitest unit tests (citations, safeUrl, api error mapping, format)
  e2e/                        Playwright specs (section 8), fixtures/ with mocked API answers
```

`DocQA.tsx` is the starting point for `pages/Ask.tsx` and `pages/Documents.tsx`: keep its abort handling, history slicing and refusal chip; drop the service address and API key fields (Atlas uses the signed-in session and a fixed API URL), drop the Top K and gate sliders from the normal UI (admin-only setting), and move the inline `style` props into classes.

---

## 8. Playwright tests and visual checks

### 8.1 Matrix

Six projects: `phone` (375 x 812, `hasTouch`, `isMobile`), `tablet` (768 x 1024, `hasTouch`), `desktop` (1280 x 800), each with `colorScheme: "light"` and `"dark"`. Most specs run against a mocked API (`page.route` fixtures, fast and stable in CI); a small `@real` tag runs against a seeded non-production API with synthetic people.

### 8.2 Test list

| # | Flow | Checks | Projects |
|---|---|---|---|
| 1 | Sign in: request link | Email validation, "Check your email" copy, no account enumeration (same copy for unknown email) | all 6 |
| 2 | Auth callback: expired link | "This link has expired" and "Send a new link" | desktop light/dark |
| 3 | Role nav | Employee sees no Approvals/Admin; manager sees Approvals with badge; admin sees Admin; direct URL to `/admin` as employee shows "You do not have access" | all 6 |
| 4 | Mobile tab bar and drawer | 5 tabs; More opens drawer; focus moves in; Esc and Back close; focus returns | phone light/dark |
| 5 | Ask: cited answer | Answer text, inline chip names, source row, chip opens SourceSheet with highlighted quote, "Open in the document" lands on `#p-3` with focus | all 6 |
| 6 | Ask: unknown citation marker | `[7]` with 2 sources stays plain text (no chip) | desktop light |
| 7 | Ask: refusal (each code) | Warning card, right chip word, reason line, no sources row, "Why this answer" shows gate not passed | all 6 for `low_evidence`; desktop for the rest |
| 8 | Ask: follow-up rewrite | "Searched for" line; "Ask as a new question instead" re-sends without history | desktop + phone |
| 9 | Ask: streaming | Phases "Searching", "Writing", "Still working" (fake clock), citations only after done, Stop shows "Stopped. This part was not checked." | desktop + phone light |
| 10 | Ask: timeout and fallback | After 30 s: error card, "Get a quick answer" shows "Quoted answer" chip | desktop light |
| 11 | Ask: rate-limited | 429 with Retry-After 23: Ask disabled, countdown, text kept, button re-enables | all 6 |
| 12 | Ask: offline | `context.setOffline(true)`: banner, Ask disabled, question kept | phone + desktop |
| 13 | Ask: flagged file notice | Why panel lists the skipped flagged file | desktop |
| 14 | Ask: leave draft | "Book 3 days from 12 January" gives DraftCard; "Review and send" opens prefilled form with the assistant notice; nothing sent until "Send request" | all 6 |
| 15 | Ask: live region | Exactly one status message per answer (spy on the status region's text changes); streamed tokens not in a live region | desktop light |
| 16 | Documents: upload | Wrong type and over 2 MB errors inline; success toast; flagged toast and chip | all 6 |
| 17 | Documents: remove | Confirm dialog, focus return, toast; employee cannot see Remove on others' files | desktop + phone |
| 18 | Leave form validation | Empty submit focuses error summary; end before start; over balance; past dates; values kept after a 500 | all 6 |
| 19 | Leave: send and see pending | Toast, `/leave/:id` with timeline, list shows "Pending" | all 6 |
| 20 | Leave: cancel rules | Pending cancel; approved before start cancel; started leave has no button | desktop |
| 21 | Approvals: approve | Dialog content (balance before/after, overlap), focus on title, Cancel first, "Approving" busy, card removed, focus to next card, toast | all 6 |
| 22 | Approvals: reject needs reason | Empty and short reason errors; success toast; employee sees the reason | all 6 |
| 23 | Approvals: conflict | 409: card shows "Already approved by Raj Patel" | desktop |
| 24 | Approvals: double click | Two quick presses send one request (idempotency key identical) | desktop |
| 25 | Approvals: own request | URL to own request shows "You cannot approve your own request" | desktop |
| 26 | Withdraw approval | Reason required, timeline adds event | desktop |
| 27 | Calendar | Phone defaults to list; desktop grid has caption and headers; list and grid show the same names for a month; "+1" button name; month navigation; empty month copy | all 6 |
| 28 | Admin overview | Tiles, service health words, question text hidden until "Show question" | desktop + tablet |
| 29 | Admin audit | Filters, empty filter, CSV download name and row count | desktop |
| 30 | 404 and unknown record | Copy, same text for missing and forbidden records | all 6 |
| 31 | Session expiry | 401 mid-question shows "Your session has expired"; after sign-in the question is still there | desktop |
| 32 | Server waking | `/health` delayed 5 s: "Waking the server" banner then gone | phone |
| 33 | No sideways scroll | Every route: `document.documentElement.scrollWidth <= innerWidth` at 320, 375, 768, 1280, 1920 | light + dark |
| 34 | axe | `@axe-core/playwright` with WCAG A/AA tags on every route, plus with each dialog, sheet, drawer and popover open: zero violations | all 6 |
| 35 | Keyboard order | First focus stops on Ask and Approvals match the expected list; skip link works | desktop |
| 36 | Touch targets | All interactive elements >= 44 x 44 at 375 with touch | phone light |
| 37 | Reduced motion | `reducedMotion: "reduce"`: computed transition durations ~1 ms, no shimmer animation | phone + desktop |
| 38 | Theme switch | System / Light / Dark persists, no flash (theme-init sets `data-theme` before paint) | desktop |
| 39 | CSP | No console CSP violations on any route (listen to `console` and `securitypolicyviolation`) | desktop light, against `vite preview` with the production headers |
| 40 | Safe links | A source with `javascript:` or `http:` URL renders as text, not a link | desktop |

### 8.3 Visual-check checklist (manual, before each release and in the PR evidence)

- [ ] Every screen at 375, 768, 1280 and 1920 px in light and dark: screenshots attached to the PR.
- [ ] No sideways scroll, no text cut off, no overlapping buttons; long names ("Maria-Fernanda Oliveira-Santos") and long document titles wrap or ellipsis with a full title on hover and in the accessible name.
- [ ] One primary button per screen; destructive buttons are the danger style.
- [ ] Refusal looks calm (warning-soft), not like an error; errors look different from refusals.
- [ ] Citation chips readable and tappable on a phone; the source sheet does not cover the chip it came from on desktop.
- [ ] Dark mode: raised surfaces have a 1 px border; no pure black text boxes; soft fills visible.
- [ ] Focus ring visible on every control in both themes and never hidden by sticky bars.
- [ ] Skeletons match the real layout (no jump when content arrives).
- [ ] iPhone Safari (real device or BrowserStack free trial if available): safe areas, no zoom on input focus, tab bar above the home indicator, `100dvh` layouts.
- [ ] Android Chrome: Back closes sheet, dialog, drawer before leaving the page.
- [ ] 200% and 400% zoom on desktop: still usable, no sideways scroll at 400% (320 px equivalent).
- [ ] Greyscale check: every status still readable by its word.
- [ ] Empty, loading, error, offline, rate-limited and refusal states each looked at once per screen (use the mock fixtures).

---

## 9. Security rules in the UI

The UI is not a security boundary: the API checks identity, role, team and document access on every call. These rules stop the UI from adding risk.

1. **https-only links.** Every link built from data (document source URLs, help links) goes through `SafeLink`, which renders a link only for `https:` URLs or internal app routes (`/documents/...`); anything else (`http:`, `javascript:`, `data:`, `mailto:` unless on a fixed allow-list) renders as plain text. External links get `rel="noopener noreferrer"` and `target="_blank"` with "(opens in a new tab)" in the accessible name.
2. **No `dangerouslySetInnerHTML`.** Answers, passages, file names, reasons and audit details are rendered as React text. Citation markers are parsed into components (`lib/citations.ts`), highlighting uses `<mark>` around split text. ESLint `react/no-danger: "error"` in CI. If Markdown is ever needed, use `react-markdown` without `rehype-raw`, with an element allow-list and the same https-only URL check.
3. **Text from documents and the model is data, never instructions to the UI.** It cannot create buttons, links or dialogs; dialog wording comes only from the app's own copy and structured fields.
4. **CSP-friendly.** No inline scripts (theme init is a file), no `eval`, no inline event handlers; React `style` props are fine (set through the CSSOM) but prefer classes. Example header in `vercel.json`: `default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://<core-host> https://<ai-host> https://<project>.supabase.co; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'`, plus `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`. Playwright test 39 catches violations.
5. **No secrets in the bundle.** Only public values use the `VITE_` prefix: Core API base URL, AI service base URL, Supabase URL, Supabase anon key (public by design; row-level security and the API protect the data). The Gemini key and the Supabase service-role key live only on the server. A CI step greps `dist/` for `service_role`, `AIza` (Google key prefix), `sk-` and `BEGIN PRIVATE KEY` and fails the build if found; gitleaks runs on every push.
6. **Uploads.** The client checks type and size for fast feedback only; the server re-checks. File names are shown as text. Original files are never rendered in the page (no PDF iframe); a download, if added, comes from the API with `Content-Disposition: attachment`.
7. **Errors never leak internals.** The UI shows plain words and a request id, never stack traces, SQL or raw model output. Forbidden and missing records show the same message.
8. **Privacy in the browser.** Conversation history is kept in memory only, not in `localStorage`; the admin "Recent requests" hides question text until asked, and that reveal is audited.
9. **Consequential actions** (send request, approve, reject, withdraw, role change, remove document) always need an explicit press, a confirm dialog where listed, and carry an idempotency key.

### 9.1 Token storage decision

**Decision: keep the Supabase Auth session where `supabase-js` puts it by default (`localStorage`), with a short access-token life (1 hour, the Supabase default) and refresh-token rotation on; send the access token as a `Bearer` header to both the Core API and the AI service (D-038, D-041). Do not put tokens in URLs or in `sessionStorage`.**

Why, compared with the options:

| Option | For | Against | Verdict |
|---|---|---|---|
| `localStorage` (supabase-js default) | Works with the magic link opening in a new tab; works across the Vercel and Render domains; no extra server code; same pattern as the V3 tracker | Readable by any script that runs in the page, so an XSS bug could steal it | **Chosen**, because XSS is closed off by rules 2 to 4 above (no raw HTML, strict CSP with no inline script, no third-party scripts besides Google Fonts CSS) |
| `httpOnly` cookie set by the API | Not readable by scripts | The web (vercel.app) and API (onrender.com) are different sites, so the cookie is third-party; Safari blocks those by default. Making it same-site needs a proxy and CSRF protection: more moving parts than a capstone can test well | Not now; documented as the upgrade path (Vercel rewrite `/api/*` to the API, then a `SameSite=Strict` cookie) |
| `sessionStorage` | Cleared when the tab closes | The magic link opens a new tab, which has its own empty session store, so sign-in breaks | Rejected |
| Memory only | Not stored at all | Every reload or new tab signs the person out | Rejected for usability |

Extra guards: sign-out clears the session and in-memory caches; on 401 the app tries one refresh, then shows "Your session has expired"; the token is never logged, never put in a URL (streamed answers use `fetch` with the header, not `EventSource`), and never sent to any host except the API and Supabase (enforced by `connect-src`).

---

## Open questions for the owner

- Should pending leave show on the team calendar (marked "Pending"), or approved only? This plan shows approved by default with a "Show pending" switch.
- May managers see the reason text and note of other teams' requests? This plan says no.
- Should the `--border-strong` contrast fix also go into the V3 tracker's `DESIGN.md` and `styles.css`?
