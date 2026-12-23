# `<atlas-assist>` widget

A floating assistant button for any web app. One file, no build, no dependencies. It asks Atlas, shows the answer with its sources (or "The documents do not say."), and never renders answer text as HTML.

## Install

```html
<script type="module" src="https://YOUR-ATLAS-AI/widget/atlas-assist.js"></script>
<atlas-assist api-url="https://YOUR-ATLAS-AI" token-url="/atlas/token" title="Ask Talent Pool"
              suggestions="How do I add a candidate?|What is a talent pool?"></atlas-assist>
```

The admin page gives you this snippet when you register the app.

| Attribute | Meaning |
|---|---|
| `api-url` | Address of the Atlas AI service (https). |
| `tokenProvider` (JS property) | An async function returning `{token, expiresAt}`. Use it when your app signs users in with a header (for example a bearer token) and a plain cookie request to `token-url` would not work. Wins over `token-url`. A fixed `token` attribute or property also works for short demos. |
| `open({question})` (method) and the `atlas-assist:open` event | Open the panel with a question already in the box (the person reads it and sends it). |
| `token-url` | An endpoint of **your** app that returns `{"token": "...", "expiresAt": <unix seconds>}` for the signed-in user. Your server signs the token with the private key from Atlas (`docs/ASSIST-PLATFORM.md`). Sent with cookies. |
| `title` | Panel title and button label. |
| `suggestions` | Optional. `a\|b\|c` or a JSON array. Up to 6 buttons. |

Your page's origin must be listed for the app in Atlas (admin page), or the browser is refused.

## Look and feel

Set CSS variables on the element: `--atlas-accent`, `--atlas-on-accent`, `--atlas-bg`, `--atlas-fg`, `--atlas-muted`, `--atlas-border`, `--atlas-soft`, `--atlas-radius`. Light and dark: the widget follows the host page (its `data-theme`, `data-bs-theme`, `data-mode` or `class="dark"`/`"light"`, or its CSS `color-scheme`), then the operating system, and changes live when either changes. A host can force one with `theme="light"` or `theme="dark"`. A sun/moon button in the header lets the person choose; the choice is kept in `localStorage` (key `atlas-assist.mode`) and wins over both; to go back to following the host, clear that key. It also follows `prefers-reduced-motion`. On a phone the panel is a full-screen sheet; there is no sideways scroll at 320 px. Escape closes the panel and focus goes back to the button.

## Behaviour

- A timeout (30 s), a network error or a 5xx shows "Assistant is waking up, try again in a minute." (the free server sleeps when idle).
- A 401 gets one retry with a new token.
- Answer text and source titles go in with `textContent`. A source link is shown only if it is https.
- The style is a constructed stylesheet, so a strict `style-src` Content-Security-Policy does not block it. Your CSP needs `script-src` for the Atlas address and `connect-src` for the Atlas address and your token endpoint.

## Test

`node --test widget/test/*.test.mjs` (fake fetch and a small DOM stub; needs Node 20 or newer).

The service serves a copy of the file from `ai/atlas_ai/service/static/atlas-assist.js` (the Docker build only sees `ai/`). After a change, copy it: `cp widget/atlas-assist.js ai/atlas_ai/service/static/`. A test fails when the two differ.
