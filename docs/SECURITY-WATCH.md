Owner: shr1-live (repo owner)
Last updated: 2026-12-23
Update when: `ai/atlas_ai/service/security.py`, `sql/006_security.sql` or `web/src/pages/Security.tsx` changes.

# Security watch

Admins open **Security** in the menu, or say "are we safe" to Atlas. Atlas also speaks first when a new alert comes.

## What is counted

Per minute: refused sign-in tokens, "not allowed" answers, limits hit, wrong Slack or Teams signatures, files with hidden orders for the AI, and changes to documents, apps and blocks. Each row has the time, the kind, the internet address or the person's id, and a number. **Never** a question, a text, a token or a key. Rows are deleted after 30 days.

## When it warns

| Rule | Limit in 10 minutes |
|---|---|
| Refused sign-ins from one address | 20 |
| Refused sign-ins from all addresses together | 150 |
| One person deletes documents | 5 |
| One person is refused on pages they may not open | 10 |
| One person or address goes over limits | 30 or 60 |
| Wrong Slack or Teams signature from one address | 5 |
| A file with hidden orders, or a new app key | 1 |

These are fixed numbers in `RULES`. No AI decides what an attack is.

## Blocking

An admin blocks one address for 24 hours, on the page or by pressing **Yes** after "block it". A voice alone cannot do it.

- Everyone behind that address is blocked, for example a whole office.
- Atlas refuses to block the address you use yourself, and private addresses.
- **Check this once on Render:** open the Security page and look at the addresses. If all people show the same address, Render hides the real one. Then blocking is refused, because it is also your address. Tell Claude.

## What it cannot see

- **Password guesses.** Supabase handles sign-in. Look at its Auth logs. Turn on two-step sign-in for admins.
- **The Core API** (people, invites, chats). A block stops only the AI service.
- **Your computer and other systems.** It is not a firewall or a virus scanner.

Before `sql/006_security.sql` is run, events are kept in memory and a restart deletes them. The page says so. Blocks are lost too.
