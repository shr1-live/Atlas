# Dependency audit (review finding 17)

Date: 2026-12-03. Branch `ticket/n-audit`. Network was available (advisory databases and the NuGet and npm registries were reached). Every command was wrapped in `timeout 300` (or `timeout 200`).

## Result in one table

| Stack | Tool | Findings | Fixed | Not fixed |
|---|---|---|---|---|
| Python `ai/` | pip-audit 2.10.1 | 0 | n/a | n/a |
| Web `web/` | `npm audit --omit=dev` | 2 packages (1 high, 1 moderate), 4 advisories, all one root cause: `react-router` 6.30.6 | 4 | 0 (fixed on branch `ticket/n-rr7` by upgrading to react-router-dom 7.18.7) |
| API `api/` | `dotnet list package --vulnerable --include-transitive` | 0 | n/a | n/a |

No dependency file was changed, so no test suite had to be re-run.

## Python (`ai/`)

pip-audit was installed into a venv outside the repo (`D:/Temp/pipaudit/venv`).

- `pip-audit -r requirements-service.txt` (full dependency resolution, transitive packages included): `No known vulnerabilities found`.
- `pip-audit -r requirements-agent.txt` (full resolution): the run did not finish (it hung for over 25 minutes while resolving `mcp` and its tree, and was stopped). Honest gap: transitive packages of this file were NOT audited.
- `pip-audit -r requirements-agent.txt --no-deps --disable-pip`, `-r requirements.txt --no-deps --disable-pip`, and a one-line file `pgserver==0.1.4` (the only pinned entry of `requirements-test.txt`; `pytest` there is unpinned so pip-audit refuses it) with the same flags: `No known vulnerabilities found` for the pinned packages themselves.

Covers the packages new in finding 17's scope (`psycopg`, `psycopg_pool`, `pgvector`, `numpy`, `fastembed`, `pgserver`): none have a known advisory.

## Web (`web/`)

Command: `npm audit --omit=dev` (also `--json`). Findings, all in `react-router` / `react-router-dom` (installed 6.30.6, range in `package.json` `^6.28.0`):

- GHSA-wrjc-x8rr-h8h6: open redirect via backslash in `<Link>` and `useNavigate` (affects >=6.0.0 <7.18.0).
- GHSA-337j-9hxr-rhxg: arbitrary constructor injection via `deserializeErrors()` in SSR hydration (>=6.4.0 <7.18.0). Not reachable here: the app is a client-side SPA with no SSR.
- GHSA-7m2v-44vx-v55w: open redirect via tab character in `redirect()` paths (>=6.4.0 <7.18.3).
- GHSA-x8j4-g9rr-8j87: ReDoS in `matchPath` / `matchRoutes` trailing-slash handling.

Not fixed, on purpose: 6.30.6 is already the newest 6.x release, and npm's only suggested fix is `react-router-dom@7.18.7`, a breaking major upgrade. The task forbids major upgrades. Recommendation for the owner: a separate ticket to move to React Router 7 (check the router setup in `web/src/App.tsx`, `main.tsx` and `src/test/utils.tsx`), and until then make sure no user-controlled string is passed to `<Link to>` or `navigate()`.

## API (`api/`)

Command: `dotnet list Atlas.sln package --vulnerable --include-transitive` (source: api.nuget.org). Both projects, `Atlas.Api` and `Atlas.Tests`: `has no vulnerable packages given the current sources`.

## What was fixed

Nothing. There was no safe patch-level bump to make.

## Not covered

- Transitive packages of `ai/requirements-agent.txt` (see above) and of `requirements-test.txt` (only pinned entries checked).
- Docker base images in `ai/Dockerfile`, `api/Dockerfile` and `deploy/` (never built, not scanned).

## Update: react-router 7 upgrade (branch `ticket/n-rr7`)

`web/` was upgraded from react-router-dom 6.30.6 to 7.18.7 (`npm install react-router-dom@^7`; `react-router` 7.18.7 comes with it). React 18.3 stays: react-router 7 declares peer `react >=18`, and needs Node >=20 (Node 24.18 used here). The app stays a plain SPA (`BrowserRouter`, `Routes`, `Route`, `NavLink`, `Navigate`, still imported from `react-router-dom`); no source change was needed.

Results after the upgrade: `npx tsc --noEmit` clean, `npx vitest run` 12 files and 122 tests passed, `npm run build` passed, `npm audit --omit=dev` found 0 vulnerabilities. All four react-router advisories above are closed.

Remaining (dev-only, not shipped, not in `--omit=dev`): full `npm audit` still lists 6 dev-tool advisories in `vitest`, `vite` and `esbuild` (dev server and test runner); fixing them needs breaking major bumps (vitest 5, vite 8) and is left for a separate ticket.

## Update: Python lock files (branch `ticket/fin-ai`, 2026-12-07)

Problem: `ai/requirements.lock` did not exist, so the CI `pip-audit` step (`hashFiles('ai/requirements.lock') != ''`) was skipped and the CI test jobs installed no pinned set. Fixed: `scripts/make_lock.py` writes three pinned closures from the working venv (see `docs/CI.md`).

| Lock file | Pins | `pip-audit -r <file> --no-deps --disable-pip` (pip-audit 2.10.1, `timeout 300`) |
|---|---|---|
| `ai/requirements.lock` | 62 | `No known vulnerabilities found`, exit 0 |
| `ai/requirements-service.lock` | 48 | `No known vulnerabilities found`, exit 0 |
| `ai/requirements-agent.lock` | 5 | `No known vulnerabilities found`, exit 0 |

`--no-deps` is valid here because every file is the full closure. This closes the earlier gap: the transitive packages of the agent and `mcp` tree are now pinned and audited (the earlier full-resolution run hung for 25 minutes; resolving is no longer needed). Also checked: `pip install --dry-run --ignore-installed -r ai/requirements.lock` resolves with no conflict (exit 0). Not run: the exact CI command `pip-audit -r ai/requirements.lock` in full-resolution mode on Linux (first CI run will do it). No hashes (`--require-hashes` not used); pip pin integrity relies on PyPI.
