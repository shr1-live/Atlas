# Atlas design

An atlas is a book you check things in. The app looks like one: a navy cover down the side, pale paper to read on, and a blue marker for the line that proves the answer. Rewritten 2026-12-23; it replaces the black and white, ChatGPT-like design.

The values live once, as tokens, at the top of `src/styles.css`. Pages use tokens and shared classes; they never pick their own colours. Change the token, not the page.

## Principles

1. **One pale blue marks evidence.** Citation numbers and the marked sentence in a source have it; the marked sentence also has a blue line under it. On navy the same pale blue marks the current page. Agents that work right now are bright blue.
2. **No green and no yellow** (owner's decisions, 2026-12-23 and 2026-12-24). "Good" is blue, "waiting" is burnt orange, "wrong" is red, and the word is always there too.
3. **The source lies beside the answer.** On screens from 1200 px the first source is open next to the answer; below that the sources follow the answer, closed.
4. **Your question is the heading** of its answer, not a chat bubble.
5. **Content before forms.** Home lists the documents you can ask about; Documents shows the library first and the upload form beside it.
6. **Corners follow the job:** paper 3 px, controls 7 px, floating things 10 to 12 px, round only for dots and avatars.

## Colour tokens

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Canvas | `--bg` | #F0F2F8 | #0D1221 |
| Paper (cards, sources, composer) | `--surface` | #FFFFFF | #151C31 |
| Quiet fill, hover | `--surface-2` | #E4E8F3 | #1F2842 |
| Sidebar | `--sidebar-bg` | #14224A | #080C18 |
| Hairline | `--border` | #CDD3E3 | #2C3654 |
| Input edge | `--border-strong` | #69718A | #7B86A6 |
| Text | `--text` | #121B38 | #E8ECF8 |
| Secondary text | `--text-2` | #434C68 | #B0B9D2 |
| Quiet text | `--text-3` | #565F7B | #98A2BF |
| Links | `--accent` | #1F3FA8 | #A9BEFF |
| Primary button | `--accent-bg` | #2347B8 | #8FA9FF |
| Evidence: citation numbers | `--evidence` | #CBDAFF | #A9BEFF |
| Evidence: marked sentence | `--mark-bg` | #D3E0FF | #2F4792 |
| Good (ready, active, added line) | `--success` | #1F47AE | #9DB6FF |
| Waiting or flagged | `--warning` | #96400A | #F5B27A |
| Error, remove | `--danger` | #AF1F1F | #FFA9A1 |
| Focus ring | `--focus-color` | #0B62C4 | #8CC4FF |

The sidebar carries its own small token set (`.sidebar` in `styles.css`), so everything inside it follows. Checked with the WCAG formula on 2026-12-23: every text pair in use is at least 5.1:1 (light) and 5.7:1 (dark); input edges and focus rings are at least 4.3:1. `--text-3` must not sit on `--surface-3` (4.48:1).

## Type

One family: Atkinson Hyperlegible Next, bundled through `@fontsource-variable/atkinson-hyperlegible-next` (no remote fonts, the Content Security Policy keeps `font-src 'self'`). It was drawn for people with low vision, so 0 and O, or 1, l and I, never look alike; that matters when you check numbers and names. Sizes: display 46, page title 34, question 24, section 19, answer 18, body 16, label 15, caption 14. Weights 400, 550, 680 and 700 for the display line.

## Pages

- **Shell:** a 256 px navy sidebar: mark, New chat, Quick actions (Ctrl+K), Talk, Documents, Team tasks, Quality, Code, Manage, Recent chats, account, and a bell with the number of new messages. Team tasks and Quality were added on the owner's word (2026-12-31, ADR-0081). **No other new entries** (owner, 2026-12-24): a new feature goes onto the home screen or becomes a sentence for the box, and an admin page becomes a row of Manage. Tasks, Compare and "Ask about a picture" (2026-12-31) are three tiles under the question box, for every role; the pages are in `navFor` with the group `home`, so Quick actions and the voice find them.
- **Phones (up to 760 px, 2026-12-31):** the places stand in a bar at the bottom: Home, Documents, Code, Manage (admins), More. More opens the sidebar as a drawer, for chats and the account. The question box has two lines; what to search in, the model and the mode open with one button that names what is searched.
- **Messages** (alert, reminder, finished app) are a strip in the page, at most one of each kind. Nothing lies over what a person reads. The Security page shows its alerts itself.
- **Manage** opens on an overview: every admin page with one line and what waits there. Wide screens have tabs, phones a way back.
- **Lists first, the form second:** Documents and Users show what is there; the form stands beside it (from 1180 px) or below it, with a button that jumps to it.
- **Home, for every role (2026-12-31, replaces the night chart over the whole page):** a navy chart at the top, the question box across its edge, then sheets on the page. Admins: the talk button, three quick buttons, Needs you (most urgent first; alerts and sites that are down are never folded away), Your day, What you run. Then the documents. A "+" writes the start of the sentence into the box.
- **Scrollbars** are thin and take the colour of what they stand on.
- **Answer:** the question as a heading; for a question with several parts, one line that says what was searched and what was not found; the answer; the action row; and the sources. `src/lib/evidence.ts` marks the sentences that share the most words with the cited part of the answer. It points at text, it does not prove the answer.
- **Streaming:** text is grey under "Checking the sources" until the server has checked it, then replaced by the checked answer.
- **Refusal:** a white card with the reason in words and what to try next.
- **Documents:** library first (rows on the page, not cards), upload form in a side card; "Remove" is a quiet red text button.
- **Apps:** each app has an "AI-written answers" switch that says in words where its text goes.
- **Public pages:** contour lines on navy with one real example of a cited answer on the left (hidden below 960 px and from screen readers), the form on the right.

## Accessibility checklist

- Every control has a visible or programmatic label; icon buttons carry an `aria-label` that matches their tooltip.
- Focus is always visible (2 px ring, 2 px offset).
- Targets are 44 px. The only exception is the inline citation number (24 px), which WCAG 2.5.8 allows; the same source is also a full-size row.
- Status is never colour alone.
- No sideways scrolling at 390 and 1366 px (checked 2026-12-23 in Chrome, demo mode).
- Motion is reduced when the system asks for it.

## Code mode, model picker and speed line

- Mode switch: a `.seg` pair "Documents | Code" in the composer row (after the text box, so the box stays the first tab stop). The choice is kept per tab (`sessionStorage`).
- Code job card: steps with a word for each state (never only an icon), live model text in graphite, diff lines tinted with `--success-soft` / `--danger-soft` and always keeping the `+` / `-` characters. The approve panel says in one sentence what each button does.
- Speed: the live line ("42 tokens/s · qwen2.5 · Laptop") is `aria-hidden` and uses `--text-3`; the finished caption uses `--text-2`. No new colours; spinners stop under `prefers-reduced-motion`.
- Atlas Fixer: address limited to `http://127.0.0.1:PORT` / `http://localhost:PORT`; the token lives in `sessionStorage` only.

## Model menu: laptop model

The "Laptop model (Ollama)" entry comes from the local agent's health, not the hosted status. A disabled entry names what is missing in plain words (local agent, Ollama not installed, not running, no model). When Ollama is installed but not running, a "Start Ollama" link button sits beside the menu and shows "Starting Ollama…" in a polite status line. Streamed laptop text stays grey until it passes the server's checks in the browser; if it fails, the quoted answer is shown with a quiet note.

## Atlas Code page

- Layout: a header (workspace, branch, model, mode picker), one 860 px transcript column, a floating composer, and a 320 px side panel (Tasks, Files, Changes). On screens narrower than 1100 px the panel is an overlay that starts closed, with its own close button. On phones the composer sticks to the bottom.
- One extra accent, `--agent` (burnt orange, #A3421F light / #F09A75 dark), is used only for the agent: the ✻ mark, the dot before each reply, the "working" line, the task in progress. Terminal and diff colours are tokens too (`--term-*`, `--diff-*`). Diff lines always keep their `+` / `-` and carry a hidden "Added:" / "Removed:" word for screen readers.
- Tool calls are one line each (a status dot, a verb such as Read, Update or Run, and the argument), with the result below them, like Claude Code's ⏺ and ⎿ lines. A status is always said in words as well (hidden text "Status: Done", "Waiting for you", "Not allowed").
- Permission prompts sit in place, on a `--warning-soft` card. Focus moves to "Allow once". The buttons say what they do: "Allow once", "Always allow <rule>", "No, tell Atlas what to do".
- Modes are coloured only as a hint (the composer edge is amber in Auto and blue in Plan); the mode name is always written in the pill and in the help line.
- Voice: the microphone button pulses while it listens. The speaker menu is a `<details>` popover: read aloud, hands-free, voice (natural voices first, marked "natural"), speed, test.
- Agent replies go through `components/Markdown.tsx`, which builds React elements only and never HTML strings.

## Do anything (the command palette)

- One dialog, opened with `Ctrl+K` or the sidebar's "Do anything" button: a single input, a list of actions, and a footer naming the keys. It is a `role="dialog"` with a `combobox` input and a `listbox` of options; `aria-activedescendant` follows the arrow keys, so a screen reader reads the highlighted action.
- The first two actions are what to do with the sentence you typed (ask your documents, or code it). The rest are pages and everyday actions. Typing filters the pages but never hides those first two.
- Clicking the scrim or pressing Escape closes it and gives focus back to whatever had it.
- Movement is a 120 ms slide, skipped under `prefers-reduced-motion`.

## Colour and depth (2026-12-23, owner: "not stylish, just plain borders")

- Sheets are lifted by a soft shadow (`--sheet`), not drawn with a line. Only controls you can type in or choose keep a visible outline (3:1 contrast).
- Home: a navy chart with contour lines fills the top; the question box lies across its edge.
- Documents have covers. Each department keeps one of five colours (`lib/cover.ts`): blue, violet, raspberry, rust, slate. No green. White text on them is at least 4.5:1.
- The question is one small bold line without a bar, so the answer gets the space. The voice panel has its own column (from 960 px) or a low strip at the top, never over an answer. The answer follows, the open source has a pale blue top edge. The same blue is the pin in the logo and the voice panel.
- Talk: always a night chart. Contour rings around the pale pin move while Atlas listens, thinks or speaks, and stand still when paused or when the person prefers less motion.
