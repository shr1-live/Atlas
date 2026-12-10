# deploy/

DRAFT, NOT DEPLOYED, NOT RUN ON A HOST.

Owner: shr1-live. Update when: a deploy file changes or a step is run for real.

Draft files to put Atlas on free hosting (ADR-0065: Supabase, two Render services, Vercel). Nothing here has run on a host. No image was built (no Docker on the laptop, ADR-0052).

| File | What it is | State |
|---|---|---|
| `render.yaml` | Render Blueprint for the API and AI services (free plan, `/health/ready`, secrets are `sync: false`) | Parsed as YAML only. Not checked by Render. |
| `ENVIRONMENT.md` | Every environment variable per service: placeholder, secret or not, where to set | Names read from the code. |
| `FIRST-DEPLOY.md` | Step by step for the owner | Not run. |
| `smoke.py` | Health, 401 and (with `ATLAS_SMOKE_TOKEN`) `/me` and ask checks | Unit tested against a stub server only. |
| `../api/Dockerfile`, `../ai/Dockerfile` | Container images (non-root, healthcheck), with `.dockerignore` next to each | Never built. `dotnet publish` of the API project was run on the laptop. |

Test the smoke script: `python -m pytest scripts/tests/test_deploy_smoke.py -q`.
