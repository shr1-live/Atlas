# Atlas environment variables

DRAFT, NOT DEPLOYED, NOT RUN ON A HOST.

Owner: shr1-live. Update when: a setting is added to `api/Atlas.Api` or `ai/atlas_ai/service/config.py`.

Every value below is a placeholder. Real secrets are typed by the owner into the host settings only. Never paste one in chat, in a file or in git. The names were read from `api/Atlas.Api/Program.cs`, `Auth/Auth.cs`, `Endpoints/Endpoints.cs`, `ai/atlas_ai/service/config.py`, `main.py`, `llm/gemini.py` and `llm/claude.py`.

## API service (Render service `atlas-api`)

| Name | Placeholder example | Secret | Where to set |
|---|---|---|---|
| `ConnectionStrings__Core` | `Host=<pooler-host>;Port=5432;Database=postgres;Username=atlas_core.<project-ref>;Password=<password>;SSL Mode=Require` | **yes** | Render dashboard, atlas-api, Environment. Also in your shell for the one-time migrate (see FIRST-DEPLOY). |
| `Auth__Issuer` | `https://<project-ref>.supabase.co/auth/v1` | no | Render. Empty means every token is refused and `/health/ready` is 503. |
| `Auth__Audience` | `authenticated` | no | Render (default is already `authenticated`). |
| `Auth__JwksUrl` | `https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json` | no | Render, optional. Default is Issuer plus `/.well-known/jwks.json`. |
| `Cors__Origins__0` | `https://<your-web>.vercel.app` | no | Render. One entry per index (`__0`, `__1`). Without it the browser is blocked. |
| `Ai__HealthUrl` | `https://<your-ai>.onrender.com/health/live` | no | Render, optional. Only adds `ai: up/down/asleep` to `/health/ready`. |
| `Proxy__ForwardedHeaders` | `true` | no | render.yaml (draft, not deployed). Default off. On: the API reads only `X-Forwarded-For` and `X-Forwarded-Proto` (one hop, last entry) so the rate limiter counts each caller by their own address instead of the proxy's. Known proxies are cleared because Render's proxy addresses are not stable, so set it `true` only when the host is reachable through the host's trusted proxy alone (Render web services are). Never on a host a caller can reach directly. |
| `Email__AppBaseUrl` | `https://<your-web>.vercel.app` | no | Render, atlas-api. Public https address of the web app. The invite e-mail link is `<this>/accept-invite#token=...` (the token is in the fragment, never in the query). Needed for e-mail. |
| `Email__Smtp__Host` | `<smtp-host>` | no | Render, atlas-api. Invite e-mail is sent only when Host, Port, User, From and `Email__AppBaseUrl` are all set; otherwise nothing is sent and the admin copies the link (response `email_sent: false`). Uses STARTTLS/TLS. |
| `Email__Smtp__Port` | `587` | no | Render, atlas-api. |
| `Email__Smtp__User` | `<smtp-user>` | no | Render, atlas-api. |
| `Email__Smtp__From` | `Atlas <no-reply@your-domain>` | no | Render, atlas-api. Sender address. |
| `Email__Smtp__Password` | `<password>` | **yes** (for e-mail) | Render (`sync: false`). Only from the environment; never logged. |
| `ASPNETCORE_ENVIRONMENT` | `Production` | no | Set in the Dockerfile and render.yaml. |
| `PORT` | `10000` | no | Render sets it. The Dockerfile starts Kestrel on `${PORT:-8080}`. |
| `ATLAS_SEED_AUTH_IDS` | path to a JSON file of real Supabase user ids | no | Only for the one-time `seed` run on your laptop. Not a service setting. |
| `ATLAS_SEED_DIR` | `data/synthetic` | no | Only for the one-time `seed` run on your laptop. |
| `SENTRY_DSN` (or `Sentry__Dsn`) | `https://<key>@<org>.ingest.<region>.sentry.io/<project>` | no (the DSN only lets a caller send events) | Render, atlas-api, optional. Empty or unset: error tracking is off and Sentry is never started. Use the DSN of the Sentry project made for the API. |
| `SENTRY_ENVIRONMENT` | `production` | no | Render, optional. Default `production` on Render (`RENDER=true`), else `development`. |
| `SENTRY_RELEASE` | `<git-sha>` | no | Optional. Default is `RENDER_GIT_COMMIT`, which Render sets itself. |

## AI service (Render service `atlas-ai`)

| Name | Placeholder example | Secret | Where to set |
|---|---|---|---|
| `ATLAS_ENV` | `production` | no | render.yaml. `production` makes a missing `ATLAS_WEB_ORIGIN` a start-up error. |
| `ATLAS_STORE` | `pg` | no | render.yaml. `memory` (default) is a fake store: do not use it hosted. |
| `ATLAS_DB_URL` | `postgresql://atlas_ai_svc.<project-ref>:<password>@<pooler-host>:5432/postgres?sslmode=require` | **yes** | Render. Use the limited `atlas_ai_svc` login (created by `ai/atlas_ai/service/sql/002_ai_service_role.sql`), never the owner login. |
| `ATLAS_PUBLIC_URL` | `https://<your-ai>.onrender.com` | no | Render. The AI service's own public address, shown in the widget snippet for a newly registered app. https only (http on localhost). Empty: the request address is used. |
| `ATLAS_WEB_ORIGIN` | `https://<your-web>.vercel.app` | no | Render. Must not be empty or `*` in production. |
| `ATLAS_CORE_URL` | `https://<your-api>.onrender.com/api/v1` | no | Render. https only (http is allowed on localhost). Setting it makes `ATLAS_ACCESS_SOURCE` default to `core`. |
| `ATLAS_ACCESS_SOURCE` | `core` | no | render.yaml. `dev` reads a local test-user file: never hosted. |
| `SUPABASE_JWKS_URL` | `https://<project-ref>.supabase.co/auth/v1/.well-known/jwks.json` | no | Render. The service refuses to start without it. |
| `SUPABASE_JWT_ISSUER` | `https://<project-ref>.supabase.co/auth/v1` | no | Render. The default is a placeholder host, so set it. |
| `SUPABASE_JWT_AUDIENCE` | `authenticated` | no | Render (default). |
| `ATLAS_TRUSTED_PROXY` | `1` | no | render.yaml. Take the client IP from `X-Forwarded-For` (Render is the proxy). |
| `ATLAS_PROXY_HOPS` | `3` | no | Render, optional. Which entry of `X-Forwarded-For`, counted from the end, is the person. Until it is set, blocking an address is off. How to find it: `docs/SECURITY-WATCH.md`. |
| `ATLAS_DAILY_MODEL_ANSWERS` | `3` | no | Render, optional. |
| `ATLAS_MIN_SCORE` | `0.60` | no | Render, optional. The evidence gate (D-053). |
| `ATLAS_DEEPER_SEARCH` | `1` | no | Render, optional. On by default when a model is set: if the first search finds too little, the model words the question again and Atlas searches once more. It has its own daily count per person, the same size as `ATLAS_DAILY_MODEL_ANSWERS`; one such question makes 2 model calls. **It sends the text of a question that would be refused to the AI provider**; before, such a question stayed in Atlas. `0` turns it off. |
| `ATLAS_SOFT_MIN_SCORE` | `0.50` | no | Render, optional. Between this score and `ATLAS_MIN_SCORE` only a checked model answer may be shown. |
| `ATLAS_RERANK` | `1` | no | Optional, **off by default**. A second small model puts the best passage first (`docs/evidence/search-quality.md`). It needs about 105 MB more memory: too much for Render's free 512 MB. The model is not in the image: the first start downloads about 90 MB. |
| `ATLAS_OCR` | `1` | no | Optional, off by default. Reads scanned PDF pages (tesseract, English). About 50 MB more memory while a scan is read, and about 1 second of full CPU per page, so about 10 seconds per page on a free plan. |
| `ATLAS_OCR_MAX_PAGES` | `10` | no | Optional. Scanned pages read in one file. |
| `ATLAS_MCP` | `1` | no | Optional, off by default. `POST /mcp` for AI tools (`docs/mcp.md`). |
| `ATLAS_SLACK_SIGNING_SECRET` | `<secret>` | **yes** | Render (`sync: false`), optional. Turns on the Slack command (`docs/CHAT-APPS.md`). |
| `ATLAS_TEAMS_TOKEN` | `<token>` | **yes** | Render (`sync: false`), optional. Turns on the Teams webhook (`docs/CHAT-APPS.md`). |
| `ATLAS_FIXER_KEY` | `<32 or more characters>` | **yes** | Render (`sync: false`), optional. Turns on "@Atlas fix this" (`docs/CHAT-FIX.md`). The value is made on the owner's computer. |
| `ATLAS_FIX_USERS` | `teams-<id>,slack-<id>` | no | Render, optional. Who can start a fix from a chat. Empty: nobody. |
| `ATLAS_TEAMS_POST_URL` | `<Workflows address>` | **yes** | Render (`sync: false`), optional. Where "the fix is ready" is posted. |
| `ATLAS_CHAT_DAILY_QUESTIONS` | `200` | no | Optional. Slack and Teams questions per day, together. |
| `LLAMACPP_MODEL` | `bonsai-27b` | no | Local only, optional. Turns on a model served by `llama-server` on this machine (`docs/LOCAL-MODEL.md`). With `ATLAS_LLM=llamacpp` it is the default. |
| `LLAMACPP_URL` | `http://127.0.0.1:8080` | no | Local only. Must be this machine. Other knobs: `LLAMACPP_TIMEOUT_S` (120), `LLAMACPP_MAX_OUTPUT_TOKENS` (512). |
| `ATLAS_SEED` | `1` | no | Optional, first start only: loads the synthetic documents when the store is empty. Remove after. |
| `FASTEMBED_CACHE_PATH` | `/opt/models` | no | Set in the Dockerfile (model is baked into the image). |
| `ATLAS_LLM` | `claude` | no | Render, optional. Which answer model: `claude`, `gemini` or `none` (extractive only, no model call). Unset: Claude when `ANTHROPIC_API_KEY` is set, else Gemini when `GEMINI_API_KEY` is set, else none (`build_model` in `service/main.py`). Naming a provider whose key is missing stops start-up. |
| `ATLAS_BACKUP` | `1` | no | Render, optional. Off when unset. With `1` and keys of both Gemini and Claude, the second one answers when the first fails or hangs (not when it declines). The same text then goes to a second company. |
| `ANTHROPIC_API_KEY` | `<key>` | **yes** (for Claude answers) | Render (`sync: false`), optional. Turns on `ClaudeModel` (`llm/claude.py`, official `anthropic` SDK). Passed to the SDK only; never logged, never in an error message or repr. |
| `ANTHROPIC_MODEL` | `claude-haiku-5-5` | no | Render, optional. Default `claude-haiku-5-5` (cheap, fast). Only letters, digits, `.`, `-`, `_` are accepted. |
| `OLLAMA_MODEL` | `qwen2.5:7b-instruct` | no | AI service, optional. Turns on the laptop model (Ollama) as an option per question; with `ATLAS_LLM=ollama` it is also the default. Letters, digits, `.`, `-`, `_`, `:`, `/` only. |
| `OLLAMA_URL` | `http://127.0.0.1:11434` | no | AI service, optional. Must be this machine (loopback) unless `OLLAMA_ALLOW_REMOTE=1`. Never taken from a request. Other knobs: `OLLAMA_TIMEOUT_S` (60), `OLLAMA_MAX_OUTPUT_TOKENS` (512), `OLLAMA_RETRIES` (1). |
| `ATLAS_MODEL_TIMEOUT_S` | `8` | no | AI service, optional. Whole-answer deadline for any model, 1 to 600 s. Set 60 to 120 for a laptop model, which cannot finish in 8 s. |
| `ANTHROPIC_MAX_OUTPUT_TOKENS` | `1024` | no | Optional. Cap on the answer length (default 1024). |
| `ANTHROPIC_EFFORT` | `low` | no | Optional. `low` (default), `medium`, `high`, `xhigh`, `max`, or empty to send no effort setting. |
| `ANTHROPIC_TIMEOUT_S` | `15` | no | Optional. Seconds per model call (the ask route also has its own 8 s answer budget). |
| `ANTHROPIC_RETRIES` | `2` | no | Optional. Retries after a 429, a 5xx or a connection error (before any text was streamed). The SDK's own retries are off. |
| `ANTHROPIC_BREAKER_FAILURES` | `5` | no | Optional. Consecutive failures that open the circuit breaker. |
| `ANTHROPIC_BREAKER_COOLDOWN_S` | `30` | no | Optional. Seconds the breaker stays open before one trial call. A non-numeric value stops start-up with a clear error (the value is not echoed). |
| `GEMINI_API_KEY` | `<key>` | **yes** (for model answers) | Render (`sync: false` in `deploy/render.yaml`). Used when `ATLAS_LLM` is `gemini`, or unset with no `ANTHROPIC_API_KEY`: `service/main.py` then builds `GeminiModel.from_env()`. Without any key the service answers extractively (no model call). Never logged. |
| `GEMINI_MODEL` | `<model-id>` | no | Render. The model id; the code has a default (`DEFAULT_MODEL` in `llm/gemini.py`). Only letters, digits, `.`, `-`, `_` are accepted. |
| `GEMINI_MAX_OUTPUT_TOKENS` | `512` | no | Cap on the answer length. |
| `GEMINI_TIMEOUT_S` | `15` | no | Seconds per model call. |
| `GEMINI_RETRIES` | `2` | no | Retries after a failed call. |
| `GEMINI_BREAKER_FAILURES` | `5` | no | Consecutive failures that open the circuit breaker. |
| `GEMINI_BREAKER_COOLDOWN_S` | `30` | no | Seconds the breaker stays open before one trial call. A non-numeric value makes the call fail with a clear error (the value is not echoed). |
| `PORT` | `10000` | no | Render sets it. The Dockerfile starts uvicorn on `${PORT:-8000}`. |
| `SENTRY_DSN` | `https://<key>@<org>.ingest.<region>.sentry.io/<project>` | no (the DSN only lets a caller send events) | Render, atlas-ai, optional. Empty or unset: error tracking is off, `sentry_sdk` is not even imported. Use the DSN of the Sentry project made for the AI service. The extraction worker never gets it (it runs with `PATH` and `SYSTEMROOT` only). |
| `SENTRY_ENVIRONMENT` | `production` | no | Render, optional. Default `production` on Render, else `development`. |
| `SENTRY_RELEASE` | `<git-sha>` | no | Optional. Default is `RENDER_GIT_COMMIT`, which Render sets itself. |

## Web (Vercel, for reference)

`web/vercel.json` holds a Content-Security-Policy whose `connect-src` allows this site, the exact Supabase project, Core and AI service hosts, and the Sentry ingest hosts (`https://*.ingest.sentry.io`, `https://*.ingest.us.sentry.io`, `https://*.ingest.de.sentry.io`), `https://cdn.jsdelivr.net` (only as a download, never as a script: the voice model, checked by its SHA-256). `wasm-unsafe-eval` and the two `Cross-Origin` headers let the voice run in the browser on several processor cores. If you move a service to a new host name, change it there too, or the browser blocks the calls.

| Name | Placeholder example | Secret | Where to set |
|---|---|---|---|
| `VITE_SENTRY_DSN` | `https://<key>@<org>.ingest.<region>.sentry.io/<project>` | no (public: it is in the browser bundle) | Vercel, optional. Empty or unset: error tracking is off and the Sentry code is never downloaded. Use the DSN of the Sentry project made for the web app. Read at build time: redeploy after changing it. |
| `VITE_SENTRY_ENVIRONMENT` | `production` | no | Vercel, optional. Default is Vercel's own `VITE_VERCEL_ENV` (`production` or `preview`), else `development`. |
| `VITE_SENTRY_RELEASE` | `<git-sha>` | no | Optional. Default is `VITE_VERCEL_GIT_COMMIT_SHA`, which Vercel sets when "Automatically expose System Environment Variables" is on (the default). |

## Rules

- Secrets: `ConnectionStrings__Core`, `Email__Smtp__Password`, `ATLAS_DB_URL`, `GEMINI_API_KEY`, and the smoke-test token `ATLAS_SMOKE_TOKEN` (your laptop only).
- Never use the Supabase `service_role` key in either service. Neither needs it (the JWT check uses the public JWKS).
- Use a different login per service: `atlas_core` for the API, `atlas_ai_svc` for the AI service.
