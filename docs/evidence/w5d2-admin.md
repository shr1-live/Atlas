# W5 D2 evidence: admin API (invites and user status)

Written 2026-12-01 on branch `ticket/w7-adminapi`; status lines refreshed 2026-12-03 on `ticket/n-w45` (`dotnet test api/Atlas.sln` with Postgres: 214 passed, 0 failed, 0 skipped). All emails are synthetic (`example.com`). No secret is used or stored.

## What was built

Routes (all under `/api/v1`, code in `api/Atlas.Api/Endpoints/AdminEndpoints.cs`):

| Route | Who | Result |
| --- | --- | --- |
| `POST /admin/invites` | admin | 201, body has the one-time `token` (the only time it is ever shown) |
| `GET /admin/invites` | admin | list with status pending, accepted, revoked or expired; never a token or hash |
| `DELETE /admin/invites/{id}` | admin | 204; the row is kept and marked revoked (audit stays); repeat is 204; accepted invite is 409 |
| `GET /admin/users` | admin | people of the caller's org with role, departments, status |
| `PATCH /admin/users/{id}` | admin | body `{"status":"active"|"disabled"}` only |
| `POST /invites/accept` | any signed-in token | creates the person from the invite (see below) |

## Decisions (and why)

- ADR-0007 only defines invite creation. ADR-0001 and ADR-0005 are the role and 403/404 rules. No ADR lets an admin change the role or departments of an existing person, so `PATCH` accepts `status` only; any other field is 400. If the owner wants role or department changes, that needs a new ADR.
- ADR-0070 says real users sign in with a magic link and public sign-up is off. The API side of that is `POST /invites/accept`: the caller is signed in (Supabase JWT) but has no Atlas account yet. The route needs the token from the invite AND the `email` claim of the JWT equal to the invited email. The new person gets the role, departments and manager stored in the invite, never from the request body. The person id is the JWT `sub`.
- The token is 32 random bytes (base64url). Only its SHA-256 hash is stored (`core.invites.token_hash`, unique). Audit rows never hold the token or the hash.
- Unknown, used, revoked, expired and wrong-email tokens all give the same 404, so the reply tells an attacker nothing.
- Errors use the standard body. 400 bad input, 403 non-admin, 404 other org or unknown id, 409 conflicts (`invite_exists`, `user_exists`, `cannot_disable_self`, `last_admin`, `not_accepted`, `invite_accepted`).
- Refused admin attempts (self disable, revoke of an accepted invite) are audited as `<action>_refused`, like the leave routes.
- New tables `core.invites` and `core.invite_departments` (migration `AdminInvites`). RLS on, public rights revoked, only `atlas_core` has rights, `atlas_ai` has none (ADR-0016). The view `core.v_user_access` is unchanged.

## Test proof

See the TASKS.md line for exact counts. Threat tests (`Category=Threat`): non-admin 403 on all five routes (employee and manager), no token gives 401, token never returned again (list, audit route, users list), other-org invite and user give 404 and stay unchanged, self disable refused and audited, only `status` can be patched, accept refuses a wrong token, wrong email, missing email and an expired invite with the same 404, accept never overwrites an existing account. Postgres tests: the AI role has no privilege of any kind on both tables (`has_table_privilege`), RLS is on, only the hash is stored, and four parallel accepts of one token create exactly one person.

## Not proven (open gaps)

- Real Supabase: the accept route was tested with locally minted JWTs that carry an `email` claim. A real Supabase magic link token has not been used, and whether Supabase puts the same lower-cased email in the claim is assumed from its documentation, not observed.
- The "last active admin cannot be disabled" guard cannot be reached over HTTP one request at a time (the caller is always another active admin). It protects a race of two admins disabling each other at the same instant. Since the hardening below, that race is serialized with an advisory lock per organisation and has a test (`AdminHardeningTests.Finding6_two_admins_disabling_each_other_never_leave_the_organisation_without_an_active_admin`, runs on Postgres).
- No e-mail is sent (v1). The invite link must be built by the web from the token; the web page that calls these routes (`web/src/pages/AdminUsers.tsx`) was added later; it runs in mock mode only and has no browser or axe run.
- No rate limit on `POST /invites/accept` (ADR-0027 is not applied to the API yet); the token has 256 bits so guessing is not realistic, but there is no throttle.
- Pagination: this first version returned all rows with `next_cursor` null; the hardening below added `limit` and `cursor`.

## Hardening after review (2026-12-01, branch ticket/y-fix)

- Migration `AdminInvitesHardening`: partial unique index on `invites (org_id, email)` where not accepted and not revoked (old duplicates are revoked first), and `fk_invites_created_by` is `Restrict`. A second pending invite is 409 `invite_exists`, also under concurrent calls; an expired pending invite is closed (audited) when a new one is created.
- Accept: the conditional update also needs `expires_at > now`; a clash on the person id or e-mail is 409 `user_exists`. The token must say the e-mail is verified: `email_verified` must be true (top level or inside `user_metadata`). Setting `Admin__RequireEmailVerified=false` allows an absent claim (an explicit false is always refused); use it only when the identity provider confirms every address and does not send the claim.
- Lists take `limit` (default 100, max 200) and `cursor` (created_at, id; opaque); a bad cursor is 400.
- Disable: one transaction with an advisory lock per organisation and a conditional UPDATE that does not match the last active admin; pending invites created by a disabled admin are revoked and audited. Revoke is a conditional UPDATE: 409 `invite_accepted` when the invite was accepted. A failed audit write of a refusal is logged, not swallowed.
