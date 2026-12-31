# web/ (React + Vite + TypeScript). Read the root `CLAUDE.md` first.

Stack: React 18, react-router 6, Vite, Vitest + Testing Library, supabase-js for sign-in. Static host with the CSP in `web/vercel.json`.
Layout: `src/api/` (typed client: `real.ts`, `mock.ts`, `types.ts`, `errors.ts`), `src/auth/client.ts`, `src/components/`, `src/App.tsx` (sidebar shell; phones: `components/TabBar.tsx`), `src/lib/handoff.ts` (words given from one page to another), `src/chat.tsx` (chats kept for the tab), `src/styles.css`.
Design: `DESIGN.md` in this folder. Tokens live once at the top of `src/styles.css`.

## Run (from `web/`)
- `npm run dev:mock` (fake data, no backend), `npm run dev` (real).
- `npm run typecheck`, `npm test` (vitest), `npm run build` (typecheck + build). All must pass before a push; report exact counts.
- Browser pass done in mock mode with Chromium only (TASKS B-141, `docs/evidence/w5-browser/`). Not checked: real backend, Safari, Firefox, real devices, screen readers.

## Hard rules
- The UI only shows what the API returns. The API enforces every permission; hiding a button is not security. Do not trust a role you stored or typed in the browser.
- Call the backend only through `src/api/`. Show errors with `ErrorNotice` using the standard error body.
- Secrets never go in the web app. Only public `VITE_` settings come from env (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_CORE_URL`, `VITE_AI_URL`, `VITE_MOCK`, `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `VITE_SENTRY_RELEASE`, `VITE_CODE_URL` for the Atlas Code local server, loopback addresses only). Error tracking lives in `src/lib/monitoring.tsx` (off without `VITE_SENTRY_DSN`); report API failures only through `reportError`, never with a body.
- The session lives in `localStorage` (ADR-0028); never put a token in a URL or a log.
- Do not use `dangerouslySetInnerHTML` (none today). Render answers and document text as text.
- Keep the CSP working: no inline scripts or styles, no new external hosts without updating `vercel.json`.
- Mock mode uses seed names and `example.com` only. Synthetic data only.

## Do NOT
- Do not add an approve button that the AI could trigger. Approvals are a person acting.
- Do not add a UI route that skips the API client.
- Do not write "works on mobile" without a 375 px check.
