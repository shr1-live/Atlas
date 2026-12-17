# Atlas design

Atlas should feel like a calm chat app: one place where you ask about your documents and attach new ones. This file is our own design guide. It is inspired by the OpenAI DESIGN.md analysis at https://getdesign.md/openai/design-md, adapted to Atlas and to WCAG 2.2 AA.

The values live once, as tokens, at the top of `src/styles.css`. Pages use tokens and shared classes; they never pick their own colours. Change the token, not the page.

## Principles

1. Ink on white. Black is the only "brand" colour. Colour is kept for meaning (ready, waiting, refused, error), and the meaning is always also said in words.
2. Hairlines, not shadows. Cards have a 1 px hairline border. Only things that float (the composer, menus, the phone drawer) get a soft shadow.
3. Pills for anything you press or type in. Buttons, inputs and chips are fully round. Cards are 12 px. The composer is 28 px.
4. One reading column. The chat is a centred column of about 768 px. Other pages use up to 960 px.
5. Everyone can use it. 44 px targets, a visible blue focus ring, no sideways scrolling at 360, 390, 768, 1280 and 1366 px, light and dark.

## Colour tokens

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Canvas (page) | `--bg` | #FFFFFF | #0D0D0D |
| Surface (cards, composer) | `--surface` | #FFFFFF | #171717 |
| Soft cloud (user bubble, secondary button, hover) | `--surface-2` | #F1F1F1 | #212121 (raised) |
| Chips, skeleton | `--surface-3` | #E5E7EB | #2F2F2F |
| Sidebar | `--sidebar-bg` | #F9F9F9 | #171717 |
| Sidebar current page | `--sidebar-active` | #ECECEC | #2F2F2F |
| Hairline | `--border` | #E5E7EB | #2F2F2F |
| Input edge (needs 3:1) | `--border-strong` | #767881 (steel) | #737373 |
| Text (ink) | `--text` | #000000 | #ECECEC |
| Secondary text (graphite) | `--text-2` | #47484F | #A3A3A3 |
| Quiet text (ash) | `--text-3` | #707070 | #8F8F8F |
| Primary button | `--accent-bg` / `--accent-on` | #000000 on #FFFFFF text | #FFFFFF with #000000 text |
| Primary hover (charcoal) | `--accent-bg-hover` | #333333 | #D4D4D4 |
| Links | `--accent` | #000000, underlined | #ECECEC, underlined |
| Focus ring | `--focus-color` | #3B82F6 | #60A5FA |
| Danger button | `--danger-bg` | #B91C1C, white text | #B91C1C, white text |

Meaning colours (`--success`, `--warning`, `--danger`, `--info`, `--leave` and their `-soft` backgrounds) are unchanged from before; each one always comes with a word ("Status: Ready", "Needs attention").

The old token names (`--accent`, `--surface-2`, `--fs-lg` and so on) are kept so every page follows the new values without edits.

### Contrast (checked with the WCAG formula)

| Pair | Ratio | Rule |
| --- | --- | --- |
| Ink on canvas | 21:1 | text 4.5:1 |
| Graphite on canvas / on soft cloud | 9.1:1 / 8.1:1 | text |
| Ash on canvas / on sidebar | 4.95:1 / 4.7:1 | text; ash is NOT used on soft cloud (4.38:1) |
| Steel input edge on canvas | 4.4:1 | UI parts 3:1 |
| Focus ring on canvas / on sidebar | 3.7:1 / 3.5:1 | UI parts 3:1 |
| White on danger red | 6.5:1 | text |
| Dark: text on canvas / surface / raised | 16.5 / 15.2 / 13.6:1 | text |
| Dark: muted on raised | 6.4:1 | text |
| Dark: quiet on raised | 4.98:1 | text; not used on #2F2F2F |
| Dark: input edge on surface | 3.8:1 | UI parts 3:1 |
| Dark: focus ring on canvas | 7.6:1 | UI parts 3:1 |

Rule of thumb: `--text-3` only sits on `--bg`, `--surface` or `--sidebar-bg`.

## Type

Inter, bundled with the app through `@fontsource/inter` (400, 500, 600). No remote fonts, so the Content Security Policy keeps `font-src 'self'`.

| Style | Token | Size / weight | Used for |
| --- | --- | --- | --- |
| Display | `--fs-display` | 48 / 500 | "What do you want to know?" (shrinks to 30 on phones) |
| Heading L | `--fs-h-l` | 28 / 600 | Page titles (`h1`) |
| Heading M | `--fs-h-m` | 22 / 500 | Large numbers, rare section titles |
| Heading S | `--fs-h-s` | 18 / 500 | Card and section titles (`h2`) |
| Body L | `--fs-body-lg` | 17 / 400, line height 1.65 | Atlas answers |
| Body M | `--fs-body` | 16 / 400, line height 1.5 | Everything else |
| Label | `--fs-label` | 14 / 500 | Buttons, field labels, sidebar |
| Caption | `--fs-caption` | 13 / 500 | Chips, hints, timestamps |

## Space, radius, elevation

- Spacing on an 8 px base: 8, 12, 16, 20, 24, 32, 48 (`--s-2` to `--s-12`; `--s-1` is 4 px for tight gaps).
- Radius: cards 12 px (`--r-md`), inputs, buttons and chips 9999 px (`--r-full`), textareas and bubbles 16 px (`--r-lg`), composer 28 px (`--r-composer`).
- Elevation: none on cards. `--shadow-float` (0 4px 6px rgba(0,0,0,0.02), 0 0 2px rgba(0,0,0,0.05)) only for the composer, the attach panel and the phone drawer.

## Components

- Buttons (`.btn`): outline hairline pill by default. `.btn-primary` black pill with white text (white with black in dark). `.btn-secondary` soft-cloud pill. `.btn-danger` red pill. All at least 44 px tall.
- Inputs and selects: 44 px pills with a steel edge. On the sign-in page they are 56 px.
- Chips (`.chip`): small pills with a word. Source chips under an answer read "[1] Title" and open the passage in place.
- Cards (`.card`): surface, hairline, 12 px, 24 px padding (16 px on phones).
- Notices (`.notice`): a heading in words plus a coloured left edge.
- Segmented control (`.seg`): a quiet soft-cloud track; the chosen option is a white pill.

## Layout

- App shell: a 260 px left sidebar. Brand, New chat and Search chats stay at the top (there is no separate Ask link: New chat is the way into the chat, as in ChatGPT); each Recent chat shows Rename and Delete on hover, keyboard focus, when open and always on touch screens; the middle (Documents, Leave, Admin, then Recent chats of this tab) scrolls on its own; the account row stays at the bottom: your avatar, name and role as one button that opens Settings, then a Sign out icon. It can be hidden on wide screens. At 760 px and below it becomes a drawer opened by the Menu button in a slim top bar; Escape closes it and focus returns to Menu.
- Chat: an empty chat shows the big question, one line about sources, the composer and three examples. In a conversation, your questions are soft-cloud bubbles on the right; Atlas answers sit on the left with no bubble. The composer is pinned to the bottom: a growing text box, then one row with the paperclip (Attach a document), the "Search in" pill (All documents or one document; labelled for screen readers) and a round black send button (Stop while Atlas works). Focus shows as a 1 px blue ring on the composer border (the focus colour), not a wide halo.
- Answer actions: under each answer, a row of small icon buttons: Copy (answer plus its sources), Yes, helpful, No, not helpful, Read aloud, and Regenerate on the latest answer only (it replaces that answer). Under your question, Copy and Edit (puts the question back in the composer) show on hover, keyboard focus and always on touch screens. A microphone in the composer dictates a question where the browser supports speech.
- Settings: a dialog (680 px, 16 px radius, the only strong shadow) with sections on the left (General, Notifications, Data and privacy, Account, Usage; tabs on phones). Rows are label plus hint on the left, the control on the right, with hairlines between. Only real settings: theme, word-by-word answers, answer-ready notifications, save chats to your account, delete all chats, account facts, set password, usage and limits. Notes about an answer (for example "Quoted word for word from the source") are one quiet caption line under it, never a box above it. A character counter appears from 400 of 500 characters.
- Attach: one step, as in ChatGPT. The paperclip opens the file picker (or drop a file on the composer); the file uploads at once to your own department, titled after the file name. Progress and results appear as lines in the chat; a wrong file type shows under the composer. Company-wide sharing and other departments are on the Documents page.
- Answers: no name or avatar above them. Text is formatted (paragraphs, bullet and numbered lists, short headings, bold, code) from plain text, never from injected HTML. A new answer appears word by word in about 1.5 s with a pulsing dot; sources and actions follow when it is complete. With reduced motion, and for reopened chats, it shows at once.
- Streaming: while an answer is written, its text appears in `--text-2` (grey) under a quiet "Checking the sources…" line with a spinner, citation marks hidden and no action row. When the checked answer arrives it replaces that block in normal text with sources and actions. Screen readers hear only the phase, not each word.
- Chat history: Recent lists chats saved to the account as well as this tab's; opening a saved chat loads it. Settings > Data and privacy has the "Save chats to your account" switch; Settings > Account has Set password (two fields, at least 8 characters).
- Public pages (sign in, request access, accept invite): one centred column of 440 px with the Atlas mark on top.

## Accessibility checklist

- Every control has a visible or programmatic label; icon buttons carry an `aria-label` that matches their tooltip.
- Focus is always visible (2 px ring, 2 px offset). The composer shows the ring around the whole pill.
- Targets are 44 px. The only exception is the inline citation number inside an answer sentence (24 px), which WCAG 2.5.8 allows for inline targets; the same source is also a full-size chip below the answer.
- Status is never colour alone: chips and notices always say the word.
- No sideways scrolling at 360, 390, 768, 1280 and 1366 px (checked in a browser for sign-in, chat, attach, Documents, My requests and Setup).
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
- One new accent, `--agent` (warm terracotta, #A84C2A light / #E8916B dark), is used only for the agent: the ✻ mark, the dot before each reply, the "working" line, the task in progress. Terminal and diff colours are tokens too (`--term-*`, `--diff-*`). Diff lines always keep their `+` / `-` and carry a hidden "Added:" / "Removed:" word for screen readers.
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

## Home screen: what Atlas can do

- Under the ask box, four plain cards (documents, code, leave, team calendar) say what Atlas can do, in words a new person understands. Only the pages that person's role allows are shown.
- Atlas Code's welcome uses the same shape: four cards (fix, build, understand, review), each with two example tasks as chips. With nothing said yet the page stays at the top, so the heading is in view.
