# Atlas serves many apps (assist platform)

Other apps (the first is Talent Pool, a .NET and Angular app; later many more) can use Atlas's AI service as a shared assistant. Each app is a **tenant**. The app keeps its own users and permissions. Atlas keeps the documents of every app apart and answers only from what the asking user may read.

Status: built on branch `wave/multi-app` (tickets P5-1 to P5-5). The SQL (`003_assist_tenants.sql`) has not been run on the live database yet (P5-6, owner). Not tried from a real browser or a real second app.

## The flow

1. An Atlas admin registers the app in the admin page (or by API). Atlas makes an RSA key pair, keeps only the **public** key, and shows the **private** key once.
2. The app stores the private key on its **server** (never in the browser) and signs a short token for each signed-in user.
3. The browser widget `<atlas-assist>` asks the app for that token (`token-url`) and sends it to Atlas with the question.
4. The app's server pushes its documents to Atlas (`PUT /v1/assist/documents/{external_id}`) when they change.
5. Atlas checks the token, filters the documents by the user's labels **inside the database query**, and answers with sources, or says the documents do not say.

```
user -> app (signed in) -> /atlas/token (app server signs RS256, 10 min)
user -> widget -> Atlas POST /v1/assist/ask  (Bearer app token)
app server -> Atlas PUT /v1/assist/documents/{id}  (Bearer app token, scope ingest)
```

## Add an app from the admin page (3 steps)

1. Open the admin page, "Apps", press "Add app". Type a name and the web address(es) where the widget will run (https; `http://localhost` is allowed for development).
2. Copy the private key into the app's server settings (the page shows it once; the env names are listed) and paste the `<atlas-assist>` snippet into the app's page.
3. In the app's server add an endpoint (for example `/atlas/token`) that signs the token below, and call the document upload when documents change.

If a key is lost, press "Rotate key": the old key stops working at once.

## Add an app by API (admin only, Supabase sign-in)

| Method | Path | What it does |
|---|---|---|
| GET | `/v1/admin/apps` | List: `id, name, origins, daily_questions, max_documents, max_bytes, enabled, created_at, key_fingerprint, documents, questions_today`. |
| GET | `/v1/admin/apps/{id}` | One app, same fields. |
| POST | `/v1/admin/apps` | Body `{name, id?, ai_model? (false), origins[], daily_questions? (200), max_documents? (500), max_bytes? (200000)}`. 201 `{app, private_key_pem, snippet:{widget_html, env_names}}`. The private key is in this one response only. 409 `duplicate_app`; 400 `reserved_id` (`single-org`, anything starting `atlas`, the service's own org id). |
| POST | `/v1/admin/apps/{id}/rotate-key` | `{private_key_pem, key_fingerprint}`. The old key stops at once. |
| PATCH | `/v1/admin/apps/{id}` | Any of `enabled, ai_model, origins, daily_questions, max_documents, max_bytes, name`. |
| DELETE | `/v1/admin/apps/{id}` | 204. Removes the app and all its documents and passages. |

Ranges: id 3 to 40 characters (`a-z0-9-`, derived from the name when not given), up to 10 origins (https, or http on localhost, no path, no wildcard), `daily_questions` 1 to 100000, `max_documents` 1 to 5000, `max_bytes` 1000 to 2000000 (the text of one document). Every admin action is written to the audit log (action and app id; never a key).

## The app token

An RS256 JWT signed with the app's private key.

| Claim | Rule |
|---|---|
| `iss` | the app id (tenant id) |
| `aud` | exactly `atlas-assist` |
| `sub` | the user id in the app, `[A-Za-z0-9_-]`, up to 64 characters |
| `iat`, `exp` | both required; `exp` at most 10 minutes ahead (a 30 s slack for clock drift) |
| `labels` | list of up to 50 labels, each `[a-z0-9_-]{1,40}`. Missing means no labels |
| `scope` | `ask` (the widget) or `ingest` (the app's server) |

Refused with 401: another algorithm (`none`, `HS256`, anything but `RS256`), unknown app, wrong audience, expired, `exp` too far ahead, bad labels, bad `sub`, a changed token, a token signed by another key, no scope. 403 `forbidden` for a valid token with the wrong scope, 403 `app_disabled` when the app is switched off, 403 `origin_not_allowed` when a browser sends an `Origin` the app did not list. The user inside Atlas is `"<app id>:<sub>"` with role employee and the labels as departments.

Example (C#, with `System.IdentityModel.Tokens.Jwt`; the key comes from the server's settings):

```csharp
using var rsa = RSA.Create(); rsa.ImportFromPem(Environment.GetEnvironmentVariable("ATLAS_ASSIST_PRIVATE_KEY"));
var now = DateTimeOffset.UtcNow;
var token = new JwtSecurityTokenHandler().WriteToken(new JwtSecurityToken(
    new JwtHeader(new SigningCredentials(new RsaSecurityKey(rsa), SecurityAlgorithms.RsaSha256)),
    new JwtPayload(appId, "atlas-assist", new[] { new Claim("sub", userId), new Claim("scope", "ask"),
        new Claim("iat", now.ToUnixTimeSeconds().ToString(), ClaimValueTypes.Integer64) }, null, now.AddMinutes(5).UtcDateTime)));
// labels: add them as a JSON array claim ("labels": ["hr","it"]); the widget gets {token, expiresAt}.
```

## Routes under `/v1/assist`

| Method | Path | Scope | What it does |
|---|---|---|---|
| GET | `/v1/assist/health` | none | `{ok: true}` |
| POST | `/v1/assist/ask` | ask | `{question (2 to 500), document_id?}`. The same reply as `/v1/ask`: answer with sources, or refused. Same evidence gate, citation check, injection screening and per-person rate limit. The question is never logged. |
| PUT | `/v1/assist/documents/{external_id}` | ingest | `{title, text, visibility: "tenant"\|"label", label?}`. An upsert on (app, external id): the passages are replaced. Reply `{id, external_id, status, chunks}`. Text that looks like instructions is stored as `flagged` and is never served. `tenant` = every user of the app; `label` = only users whose token carries that label. |
| DELETE | `/v1/assist/documents/{external_id}` | ingest | 204, also when it does not exist. |

Limits per app: questions per day (429 `quota_exceeded`), number of documents (413 `too_many_documents`), bytes of one text (413 `file_too_large`).

## Isolation

The tenant id is the `org_id` of every document the app owns. The access clause (same org, status ready, tenant-wide or label match) is in the SQL of both the vector and the keyword query, and is checked again when the answer is built. A document id from another app is a 404, the same as a missing one. The Atlas admin routes (`/v1/documents`, stats) see only the service's own organisation, never an app's documents. Tests: `ai/tests/test_assist_isolation.py`.

## CORS

`/v1/assist/*` answers a browser only for origins that an **enabled** app lists (never `*`). A preflight has no token, so it is answered from the union of those origins; the real request must then come from an origin of the token's own app. Disabling an app or changing its origins is seen at once on the instance that handled the change, and within 30 seconds on any other (the registry is cached for 30 s). Server to server calls send no `Origin` and are not affected.

## The widget

One script tag, from the AI service itself: `GET /widget/atlas-assist.js`. Install steps and attributes: `widget/README.md`.

## Honest limits

- Free tier: the AI service sleeps when idle. The first question after a sleep can take about a minute; the widget then says "Assistant is waking up, try again in a minute". The service has 512 MB of memory, so a very large batch of documents is slow and indexing is limited to 2 at a time (`429 busy`).
- AI-written answers are **off for every app** until an admin turns on the "AI-written answers" switch (`ai_model`, `PATCH /v1/admin/apps/{id}`). While it is off, answers quote the sources and the app's text never goes to a model provider. Today Google also refuses the Gemini key (P3-2).
- Personal data: if a real model is switched on later, passages go to that provider under its terms. Do not send personal data of real people to a free tier model. Only synthetic data was used here.
- The app is responsible for its labels. Atlas trusts a correctly signed token; a stolen private key lets a thief claim any label for that app (and only that app). Rotate the key if in doubt.
- Registry cache: 30 seconds on other instances. The per-day question counter is shared through the database, the per-minute limits are per instance.
- Not proven here: the Postgres variant (`ai/tests/test_assist_pg.py` is skipped where the scratch Postgres packages are missing), the live SQL run, a real browser, a real second app.
