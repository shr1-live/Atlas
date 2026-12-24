# Third-party notices

Atlas is released under the Apache License 2.0 in [LICENSE](LICENSE). It uses the open-source packages below. Each stays under its own licence, and Atlas does not change their code.

Checked 2026-12-14. The licence names come from the packages' public listings (PyPI, npm, NuGet) and from `ai/requirements-service.txt`, `web/package.json` and `api/Atlas.Api/Atlas.Api.csproj`. They were **not** produced by a licence scanner, so run one before a commercial release. Exact versions are in those three files and in the lock files.

## AI service (Python)

| Package | Licence | Used for |
|---|---|---|
| FastAPI | MIT | HTTP routes |
| Starlette | BSD-3-Clause | web framework under FastAPI |
| Uvicorn | BSD-3-Clause | server |
| HTTPX | BSD-3-Clause | calls to the Core API and to Gemini |
| python-multipart | Apache-2.0 | file uploads |
| PyJWT | MIT | check the sign-in token |
| cryptography | Apache-2.0 or BSD-3-Clause | token signature check |
| pypdf | BSD-3-Clause | read PDF text |
| Pydantic | MIT | request and response models |
| defusedxml | PSF-2.0 | read DOCX safely |
| psycopg and psycopg_pool | LGPL-3.0 | Postgres access. Atlas uses them as unmodified libraries. |
| pgvector (Python) | MIT | vector type for Postgres |
| NumPy | BSD-3-Clause | vector arrays |
| fastembed | Apache-2.0 | run the embedding model on the CPU |

## Model

| Item | Licence | Note |
|---|---|---|
| BAAI/bge-small-en-v1.5 | MIT | the embedding model, downloaded and run inside the AI service |
| Gemini (Google) | service terms | optional; only synthetic text is ever sent. The free tier may be used by Google to improve its products. |

## Web app (TypeScript)

| Package | Licence | Used for |
|---|---|---|
| React and React DOM | MIT | user interface |
| React Router | MIT | page routes |
| @supabase/supabase-js | MIT | sign-in |
| onnxruntime-web 1.31.1 | MIT | runs the Jarvis voice in the browser |
| misaki-js 0.2.0 | Apache-2.0 (its tokenizer rules: MIT, spaCy) | turns text into sounds for the voice |
| Kokoro-82M, 4 British voices | Apache-2.0 | the Jarvis voice. The 92 MB model is not in the repo: the browser downloads it once from the npm package `kokoro-q8-shards` and checks its SHA-256 |
| Vite | MIT | build |
| Vitest | MIT | tests |
| TypeScript | Apache-2.0 | language |

## Core API (.NET)

| Package | Licence | Used for |
|---|---|---|
| .NET and ASP.NET Core (including JwtBearer and OpenAPI) | MIT | the API |
| Entity Framework Core | MIT | database access |
| Npgsql and Npgsql.EntityFrameworkCore.PostgreSQL | PostgreSQL licence | Postgres driver |
| Microsoft.Bcl.Cryptography | MIT | cryptography |

## Database and hosting

PostgreSQL (PostgreSQL licence) and the pgvector extension (PostgreSQL licence) run on Supabase. The web app runs on Vercel and the two services on Render, all on free plans.

## Fonts and icons

The web app ships Atkinson Hyperlegible Next (Braille Institute, SIL Open Font Licence 1.1) through the npm package `@fontsource-variable/atkinson-hyperlegible-next`; no font is loaded from another site. The older Figma design file uses Inter (SIL Open Font Licence 1.1). The icons are drawn inline in the app's own code.

## Reused code

`ai/vector_lab/` was written by the owner for an earlier training week and imported into this repository as one disclosed commit (see `docs/DISCLOSURE.md`).
