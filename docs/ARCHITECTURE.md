# Atlas architecture notes

Owner: shr1-live. Date: 2026-11-30 (tickets A-123 and A-124); section 0 added 2026-12-04. Update when: the design changes.

These are short notes. The full architecture sections are written in Weeks 4 and 5 from `docs/plan/02-architecture-and-security.md` and the ADRs in `docs/decisions/`. Section 0 is the as-built diagram. The other sections record study and design choices. They do not claim new code.

## 0. System diagram (as built, checked against the code on 2026-12-04)

The first draft of this file said it holds no diagram. This section is the as-built picture. The longer design (data model, threat model, why two services) stays in `docs/plan/02-architecture-and-security.md`. Where the plan and the code differ, this section follows the code and says so.

```mermaid
flowchart LR
  user([Employee, manager or admin]) --> web
  dev([Developer with an MCP client, local only]) -. stdio .-> mcp
  subgraph Atlas
    web["Web app<br/>React + Vite (web/)<br/>mock mode or real mode"]
    core["Core API<br/>ASP.NET Core, .NET 10 (api/)<br/>leave, calendar, users, invites, audit"]
    ai["AI service<br/>FastAPI, Python (ai/atlas_ai/service)<br/>ask (also streamed), documents, leave draft, feedback"]
    mcp["MCP server<br/>ai/atlas_ai/mcp_server.py<br/>3 read-only tools, stdio only"]
  end
  web -- "HTTPS + Supabase JWT<br/>/api/v1/..." --> core
  web -- "HTTPS + Supabase JWT<br/>/v1/..." --> ai
  ai -- "caller's own token<br/>GET /me and 3 GET routes only" --> core
  mcp -- "caller's token<br/>GET leave balance, team calendar" --> core
  mcp -- "VECTOR_LAB_DB_URL<br/>document search" --> pg
  core --> pg[("Postgres<br/>schema core (EF Core migrations)")]
  ai -- "ATLAS_STORE=pg only<br/>schema ai + pgvector" --> pg
  ai -. "default: in-memory fake store" .- mem[(Memory)]
  web -. "sign-in token" .- auth[(Supabase Auth)]
```

What the diagram means, and what is not true yet:

- The web calls Core for leave, calendar, users, invites and saved chats, and the AI service for ask, documents, the leave draft and feedback (`web/src/api/real.ts`). It never calls the database.
- Each service checks the Supabase JWT itself (issuer, audience, signature from the JWKS address). Core reads the person from its own `users` table. The AI service asks Core `GET /api/v1/me` with the caller's own token (`ATLAS_ACCESS_SOURCE=core`, the default when `ATLAS_CORE_URL` is set). The plan's read-only view `core.v_user_access` is the older design; the code uses `/me`. A dev users file (`ATLAS_ACCESS_SOURCE=dev`) exists for local runs.
- The AI service has no write route for leave. Its Core client has three GET methods (balance, working days, team calendar). Approve, reject and create exist only in Core, and only for the roles in `docs/API-CONTRACT.md`.
- Postgres is one database. Core uses schema `core`. The AI service uses schema `ai` with pgvector only when started with `ATLAS_STORE=pg`; otherwise it keeps documents in memory with the seeded fake corpus. The MCP document search reads the older `vector_lab` database, not the service store.
- No LangGraph. The leave draft is a fixed 4-node Python graph (`docs/evidence/w3d3-graph.svg`).
- No real Gemini in any recorded run. `GeminiModel` exists in `ai/atlas_ai/llm/gemini.py`, but `create_app_from_env()` in `ai/atlas_ai/service/main.py` now builds a `GeminiModel` from the environment when `GEMINI_API_KEY` is set (temperature 0, output cap, retries, circuit breaker; tested with a fake transport only, never called for real). Without a key the service answers extractively. Every number in the docs is from a fake model.
- Nothing is deployed. `deploy/render.yaml` and `web/vercel.json` are drafts; the CSP in `web/vercel.json` still holds `YOUR-...` placeholders (W5-X8).

### Flow 1: a question

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant P as AI service
  participant C as Core API
  participant S as Store (memory or Postgres)
  B->>P: POST /v1/ask {question}, Bearer JWT
  P->>P: check JWT, rate limit 10 per minute per person
  P->>C: GET /api/v1/me with the same token (role, departments)
  P->>S: search with the department filter inside the query
  P->>P: evidence gate: no hit or low score means refused (no_evidence)
  P->>P: screen passages as data (instruction-like text is dropped)
  P->>P: answer: model if one is set and the daily share allows, else extractive passage
  P->>P: check citations, else refused
  P-->>B: answer, sources, request_id (no question text is logged)
```

### Flow 2: a leave request

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant P as AI service
  participant C as Core API
  B->>P: POST /v1/leave/draft {text, key?}
  P->>C: GET /me, then GET working-days, balance, team calendar (own token)
  P-->>B: proposal with saved = false, or one question, or a refusal
  B->>B: employee checks the pre-filled form and presses Send
  B->>C: POST /api/v1/leave/requests with Idempotency-Key
  C-->>B: 201 pending (pending days reserved, audit row); approved at once only if the leave type needs no approval
  Note over B,C: A manager of that person (or an admin when there is no manager) calls approve or reject in Core. Never the requester, never the AI service.
```

The second flow is the only path to a stored request: the AI service proposes and Core stores. The list of routes, roles and error codes is `docs/API-CONTRACT.md`.

## 1. RAG vs fine-tuning vs long context

RAG means retrieval augmented generation. Atlas finds passages that may answer the question. It gives those passages to the model. The answer must point to a passage, or Atlas refuses.

Fine-tuning means training a model on extra examples. It changes the model weights. It is useful for a stable task with fixed wording or style.

Long context means putting a lot of text in the prompt. It works when the needed text is small and fits in the window. It does not work well when the document set grows.

| Method | Cost | Freshness | Citations | Access control | Effort |
|---|---|---|---|---|---|
| RAG | Low. No training run. Local embeddings. | Good. Re-embed a changed document. | Good. The answer points to the passage used. | Good. SQL filters by department before the model sees text. | Medium. Needs ingest, search and checks. |
| Fine-tuning | High. Training runs cost time and money. | Poor. Each policy change needs new training data. | Weak. Trained weights do not name a source. | Weak. Private text would be part of the model. | High. Needs a clean set, training and review. |
| Long context | Medium to high. Every question sends more tokens. | Good while all allowed text fits. | Weak. Atlas still has to check the source. | Weak. The prompt must be built from allowed text each time. | Low to medium. It breaks as the set grows. |

Atlas picks RAG because:

- Company policies change. Re-embed the changed document. No training run is needed.
- Answers need citations. Atlas can show the passage that supports each fact.
- The department access filter is in SQL. The model sees only passages the user may read.
- No private text is used for training. Only selected passages go in a prompt.
- It is cheap. Local embeddings and a few passages keep cost low.

## 2. Reranking (studied only)

Reranking is a second pass over search results. A small model scores the top passages again against the question. It can move a good passage higher in the list.

Status: STUDIED ONLY. It is not built in Atlas. No reranker is part of the Atlas answer path.

Earlier training result, not Atlas code: a reranker found the last paraphrase but was about 20 times slower. See `docs/evidence/LEARNING-MAP.md`, Week 2 Day 3. Atlas keeps the simpler first-pass search for v1.

## 3. Multimodal models (studied only)

A text model reads and writes words. An image model can describe a picture or read text in it. An audio model can transcribe speech. A multimodal model can take more than one of these inputs.

- Text: document words and questions. This is the Atlas path.
- Images: screenshots, charts or scanned pages.
- Audio: voice notes or spoken questions.

Status: STUDIED ONLY. Not built in Atlas.

Atlas does not need it for v1. It answers from uploaded policy text. Scanned image files and audio are out of scope in `docs/plan/01-product-and-scoring.md`. Adding them would need new extraction, new privacy checks and new citation rules. It would not improve the main task.

## 4. Streaming (built)

Streaming sends answer words as the model writes them. The browser can show text before the full answer is ready.

Status: BUILT (ADR-0076, which supersedes ADR-0039).

- `POST /v1/ask/stream` sends server-sent events: `status`, `delta`, `reset`, `done` (the same body as `/v1/ask`) and `error`. Auth, validation, the rate limit and the document check run before the stream starts and fail as normal JSON.
- `/v1/ask` and the stream share one pipeline (`AskPipeline.events`); `/v1/ask` keeps only `done`.
- The web app shows streamed text grey under "Checking the sources…", with no citations or actions. Only `done` is shown as the answer. If the citation or number check fails, or the model fails mid-answer, `reset` drops the text and the extractive answer follows.
- Stop or a closed tab cancels the pipeline between steps and closes the model stream; the request log says `cancelled`.
- Tests: `ai/tests/test_service_ask_stream.py`, `ai/tests/test_llm_streaming.py`, `web/src/test/stream-sync.test.tsx`.
