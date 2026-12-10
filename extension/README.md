# Atlas browser extension

A small Chrome and Edge extension (Manifest V3) for Atlas. Click the icon, sign in, and ask a question about your company documents. You get the answer, its sources, or a clear "Not in your documents". You can also select text on any page, right-click and choose **Ask Atlas about selection**.

Plain JavaScript, HTML and CSS. No build step, no dependencies, no remote code.

## Files

- `manifest.json`: permissions (`storage`, `contextMenus`) and host access for the three Atlas origins only. Strict content security policy.
- `popup.html`, `popup.css`, `popup.js`: the 380px popup (sign in, question box, answer card, sources, Sign out).
- `background.js`: the right-click menu item.
- `lib.js`: pure helpers (requests, response parsing, token handling). Tested.
- `icons/`: 16, 48 and 128 px PNGs, made by `tools/make-icons.mjs`.
- `test/lib.test.mjs`: tests.

## Load it (unpacked)

1. Chrome: open `chrome://extensions`. Edge: open `edge://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this `extension` folder.
4. Pin the Atlas icon from the puzzle-piece menu.

Needs Chrome or Edge 127 or newer (the menu item opens the popup with `action.openPopup`).

## Run the tests

```
cd extension
node --test test/*.test.mjs
```

## How it works

- Sign in: email and password go to Supabase `POST /auth/v1/token?grant_type=password` with the public publishable key. The access and refresh tokens are kept in `chrome.storage.session` (memory only, cleared when the browser closes). The password is cleared from the form right after sign in. Nothing secret is logged.
- Ask: `POST https://atlas-ai-vjt0.onrender.com/v1/ask` with `{ "question": "..." }` and `Authorization: Bearer <token>`. This is the same call the web app makes. The reply fields used: `answer`, `refused`, `reason`, `sources[] { n, title, excerpt }`, `generator`.
- Answers are drawn with `textContent`, never `innerHTML`. The only link is "Open in Atlas" and it is checked to be https.
- The free servers sleep. The first question can take up to a minute. The popup says so and has a Stop button.

## Owner steps (CORS and settings)

**Likely none for Chrome and Edge.** Requests from an extension page to origins listed in `host_permissions` skip the browser CORS check. Try it first. If a call is blocked with a CORS error, do the following.

The AI service (`ai/atlas_ai/service/app.py`) allows exactly one origin: `allow_origins=[s.web_origin]`, read from `ATLAS_WEB_ORIGIN`. It does not accept a list. To allow the extension as well:

1. Find the extension ID on `chrome://extensions` (it changes per computer unless a `key` is added to the manifest).
2. Code change needed in `ai/` (a ticket for the AI worker): make `ATLAS_WEB_ORIGIN` accept a comma-separated list, for example
   `ATLAS_WEB_ORIGIN=https://atlas-wheat-eta.vercel.app,chrome-extension://<extension-id>`
   and pass the list to `allow_origins`. Also keep the production check (`web_origin` not empty and not `*`) working for each item. Set it in Render for the AI service.
3. The Core API (`api/Atlas.Api/Program.cs`) already takes a list from `Cors:Origins`. This extension does not call Core today (it only calls the AI service). If it ever does, add `chrome-extension://<extension-id>` in Render as an extra entry, for example `Cors__Origins__1`.
4. Supabase Auth (`/auth/v1/token`) allows browser calls from any origin. No change.

Publishing to the Chrome Web Store or Edge Add-ons is a separate owner step (store account, privacy form, screenshots). Not done here.

## Privacy

The extension sends only the question you type (or the text you selected and chose to ask about), plus your sign-in token, to Atlas (the AI service) and your email and password to Supabase sign-in. It sends nothing to anyone else. It does not read pages, has no content scripts, no analytics and no tracking. Text is read only when you click the menu item. Use synthetic or approved data only. Sign out clears the stored token.

## Limits

- "Open in Atlas" opens the Ask page. The web app has no link to a single document or a pre-filled question yet, so sources show their passage inside the popup instead.
- The right-click item stores the text, then opens the popup. If the browser refuses to open the popup (older version, or no active window), the icon shows a small "1" badge: click the icon and the question is already filled in.
- It needs your Atlas account to exist already. Magic link sign-in and sign-up are not in the extension; use the web app for those. Accounts that only use a magic link need a password set in the web app first.
- There is no side panel and no "Helpful?" feedback button yet.
- The session lasts until the browser closes (refresh tokens are used while it is open).
