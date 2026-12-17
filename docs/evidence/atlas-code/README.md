# Atlas Code: screenshots (2026-12-16)

Taken with Playwright (Chromium) in demo mode (`npm run dev:mock`). The Code page runs a scripted session in the browser, with no server and no model. There were 0 console errors in all three runs.

| File | What it shows |
|---|---|
| 01-welcome.png | Empty session: workspace, branch, model, mode picker, example tasks |
| 02-permission-command.png | "Ask first" mode: Atlas asks before it runs `npm test`; the task list in the side panel |
| 03-permission-edit-diff.png | The test failed. Atlas found the cause and asks before the edit, showing the diff |
| 04-done-verified.png | Edit applied, tests run again (exit 0), the verify check passed, a short report |
| 05-done-full.png | The whole session on one page |
| 06-changes-panel.png | Uncommitted changes (git status and diff stat) |
| 07-slash-commands.png | Typing `/c` suggests commands |
| 08-voice-settings.png | Voice menu: read aloud, hands-free, voice (natural first), speed, test. Headless Chromium has no voices, so the list shows "Browser default" |
| 09-plan-mode.png | Plan only: reads, then gives a numbered plan, and changes nothing |
| dark-*.png | The same steps in dark mode |
| mobile-*.png | The same steps at 390 px (the side panel starts closed, the composer stays at the bottom) |
| 14-home-do-anything.png | The home screen: the ask box, what Atlas can do, and "Do anything" (Ctrl+K) in the sidebar |
| 15-palette.png | The command palette: one typed sentence, offered as a question or as a coding task |
| 16-code-welcome-cards.png | Atlas Code's welcome: fix, build, understand, review, with an example in each |
| dark-14-home.png | The home screen in the dark theme |
| mobile-14-palette.png | The command palette at 390 px |

Not covered by these: a real model, a real server (that is the `code.live.test.ts` check), Safari, Firefox, a screen reader.
