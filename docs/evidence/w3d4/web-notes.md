# A-026 web shell: notes and commands

Run from `web/`. Node 24.

    npm install
    npx tsc --noEmit
    npm run build
    npm test
    npm run dev:mock      # fake data, no backend, any @example.com email and any password
                          # start the email with "priya" to sign in as the manager

Real mode needs `web/.env.local` (git-ignored; copy `web/.env.example`): `VITE_SUPABASE_URL`,
`VITE_SUPABASE_ANON_KEY`, `VITE_CORE_URL`, `VITE_AI_URL`.

## Decisions
- Both services get the Supabase access token as `Bearer` (D-038, D-041). Session is in localStorage (supabase-js default).
- Ask has no streaming (D-049): timer-based phases and a Stop button that aborts the fetch.
- Chat to leave (D-044, D-046): the draft only pre-fills the form. Nothing is saved until the employee presses Send request (`source = agent`).
- `vercel.json` CSP uses placeholder hosts (`YOUR-PROJECT.supabase.co`, `YOUR-CORE-HOST`, `YOUR-AI-HOST`). The owner replaces them at deploy.
- Font: Inter from `@fontsource/inter`, bundled as files (assets are not inlined, so `font-src 'self'` holds).

## Not done here
- Screenshots at phone and laptop width (A-026 evidence): needs a browser run of `npm run dev:mock`.
- Playwright and axe checks (doc 03 section 8), calendar and admin pages, documents page, magic-link `/auth/callback` page (supabase-js reads the session from the URL on load).
- The `LeaveRequest` and `LeaveProposal` field names come from doc 02; confirm against the real API when A-025 lands.
