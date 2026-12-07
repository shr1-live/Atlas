# ADR-0075: Request access (public sign-up stays off)

- Status: Proposed (owner to confirm)
- Master plan decision: refines D-096 (ADR-0070); no new D number yet
- Sources: owner request 2026-12-04 (the sign-in page had no way for a new person to ask for access)
- Date: 2026-12-04

## Decision
Public sign-up stays **off**. `shouldCreateUser: false` on the magic link is unchanged, and an uninvited email still creates no user. A person without an account can instead **request access**:

- The sign-in page says "Atlas is invite-only." and links "New here? Request access" to a public page `/request-access`.
- The page posts to `POST /api/v1/access-requests` (anonymous). The API stores a note in `core.access_requests` and nothing else: no user, no invite, no role. The reply is always 202 with the same body, whether the address is new, already requested, already a user or already invited, so the form cannot be used to find out who has an account.
- Abuse limits: per-address throttle (5 a minute by default), 8 KB body cap, strict field validation (email shape and 254 characters, name 80, department 80, reason 500, no control characters), one pending request per address, text stored as data and shown as plain text.
- An admin lists pending requests on the Users page and **approves** (choosing role and department; this runs the normal create-invite code of ADR-0007 and marks the request approved in one transaction) or **rejects**. Both are audited. Only an admin can do this (401 without a token, 403 for others), and only inside the admin's own organisation.
- The anonymous request goes to one default organisation: `AccessRequests__OrgId` if set, else the only organisation. With several organisations and no setting nothing is stored (the reply stays 202).

## Why
D-096 closed public sign-up to stop strangers getting an account (TM24) but gave a new person no path and no explanation. This keeps the rule that matters (nobody gets an account without an admin) and adds a visible, safe way to ask. Access is requested, then granted by an admin through the existing invite path.

## Consequences
- New table `core.access_requests` (migration `AccessRequests`): row level security on, only `atlas_core` may use it, the AI service role has no rights.
- The invite still shows its token once to the admin. Update 2026-12-07: the API now has a pluggable invite e-mail sender (`IInviteEmailSender`). It is off by default (NoOp) and sends through SMTP only when `Email__Smtp__Host/Port/User/From` and `Email__AppBaseUrl` are set (password from `Email__Smtp__Password`). It runs after the invite is saved, never fails the request, and the response carries `email_sent`. The link has the token in the fragment. The success message on the form ("you will get an invite by email") is true only after the admin sends the token or custom SMTP exists (ADR-0070, owner to confirm). Until then the admin passes the token on by hand.
- An unauthenticated write route now exists. Its limits are in-memory per instance (like the existing rate limit); behind a proxy the address is the proxy's until forwarded headers are enabled.
- If the owner rejects this, remove the route, the page and the migration; D-096 stays as written.
