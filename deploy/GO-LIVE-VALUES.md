# Go-live values: everything to type, in one place

Public values are filled in. `<TYPE>` means a secret you type yourself in the host (never in chat or in a file).
Your addresses: Supabase `https://bpixiuropzjotxhjdpqo.supabase.co`, API `https://atlas-d2ir.onrender.com`, web `https://atlas-wheat-eta.vercel.app`, AI `https://<AI-SERVICE>.onrender.com` (fill when it exists).

## Why two services
- **atlas-api (.NET)**: accounts, roles, invites, departments, access requests, chats, audit. Needed for sign-in and the admin pages.
- **atlas-ai (Python)**: reads uploaded documents, searches them, writes cited answers (Gemini). Needed only for "ask your documents".
They are two languages, so they are two Render services. You can go live with the API and web first and add the AI service later: sign-in and the admin pages work without it.

## Render: atlas-api  (Environment)
| Name | Value |
|---|---|
| `ConnectionStrings__Core` | `Host=<POOLER-HOST>;Port=5432;Database=postgres;Username=atlas_core.bpixiuropzjotxhjdpqo;Password=<TYPE>;SSL Mode=Require` |
| `SUPABASE_URL` | `https://bpixiuropzjotxhjdpqo.supabase.co` |
| `Cors__Origins__0` | `https://atlas-wheat-eta.vercel.app` |
| optional `SENTRY_DSN` | `<SENTRY-DSN-API>` (error tracking; leave out to keep it off) |

On an older build that does not know `SUPABASE_URL`, use `Auth__Issuer` = `https://bpixiuropzjotxhjdpqo.supabase.co/auth/v1` and `Proxy__ForwardedHeaders` = `true` instead.

## Render: atlas-ai  (Environment)
| Name | Value |
|---|---|
| `ATLAS_DB_URL` | `postgresql://atlas_ai_svc.bpixiuropzjotxhjdpqo:<TYPE>@<POOLER-HOST>:5432/postgres?sslmode=require` |
| `SUPABASE_URL` | `https://bpixiuropzjotxhjdpqo.supabase.co` |
| `ATLAS_CORE_URL` | `https://atlas-d2ir.onrender.com/api/v1` |
| `ATLAS_WEB_ORIGIN` | `https://atlas-wheat-eta.vercel.app` |
| optional `GEMINI_API_KEY` | `<TYPE>` (without it answers are plain extracts) |
| optional `SENTRY_DSN` | `<SENTRY-DSN-AI>` (error tracking; leave out to keep it off) |

## Vercel: web  (Settings, Environment Variables, Production; Root Directory `web`)
| Name | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://bpixiuropzjotxhjdpqo.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | Supabase, Settings, API: the anon / publishable key (public). Never the `service_role` key. |
| `VITE_CORE_URL` | `https://atlas-d2ir.onrender.com` (no `/api/v1`: the web app adds it) |
| `VITE_AI_URL` | `https://<AI-SERVICE>.onrender.com` (leave out until the AI service exists) |
| optional `VITE_SENTRY_DSN` | `<SENTRY-DSN-WEB>` (public; error tracking; leave out to keep it off) |
Redeploy after changing them: the values are read at build time.

## Supabase, once, in this order
1. Database, Extensions: switch on `vector`.
2. Laptop: `dotnet run --project api/Atlas.Api -- migrate` with the owner string in `ConnectionStrings__Core` (user `postgres.bpixiuropzjotxhjdpqo`, session pooler, port 5432).
3. SQL editor: `alter role atlas_core login password '<TYPE>';`
4. SQL editor: run `ai/atlas_ai/service/sql/001_ai_schema.sql`, then `002_ai_service_role.sql`, then `003_assist_tenants.sql`, then `004_tenant_ai_model.sql`, then `005_knowledge.sql`, then `006_security.sql`, then `007_audit.sql`, then `010_workflow_runs.sql`, then `alter role atlas_ai_svc password '<TYPE>';` (skip 4 until you add the AI service).
5. Authentication, Users: add yourself, copy your user id, then run `dotnet run --project api/Atlas.Api -- bootstrap-admin --email <YOU> --supabase-user-id <ID> --name "<NAME>"`.

## Supabase Auth, once (shared project: add, never replace)
Authentication, URL Configuration, Redirect URLs: Add URL `https://atlas-wheat-eta.vercel.app/**` and Save. Leave Site URL alone: other apps in the same project depend on it.
Without this entry, sign-in emails go to the Site URL instead of Atlas. Test without sending mail:
`curl -s -o /dev/null -D - "https://<ref>.supabase.co/auth/v1/verify?token=invalid&type=magiclink&redirect_to=https://atlas-wheat-eta.vercel.app/ask" | grep -i ^location` must show the Atlas address.
Free Supabase mail is rate limited (about one email per minute per address, a few per hour per project): after "Too many tries" wait, or use the Password tab.

## Known mistakes to avoid
- `VITE_CORE_URL` has NO `/api/v1` (the web app adds it). `ATLAS_CORE_URL` on the AI service DOES have `/api/v1`.
- A literal `<POOLER-HOST>` left in `ATLAS_DB_URL` crashes the AI service at start.

## Check
Open `https://atlas-d2ir.onrender.com/health/ready` (first call can take 60 s), then sign in at the web address.
