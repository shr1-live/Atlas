Owner: shr1-live (repo owner)
Last updated: 2026-12-23
Update when: `ai/atlas_ai/service/security.py`, `sql/006_security.sql` or `web/src/pages/Security.tsx` changes.

# Security watch

Admins open **Security** in the menu, or say "are we safe" to Atlas. Atlas also speaks first when a new alert comes.

## What is counted

Per minute: refused sign-in tokens, "not allowed" answers, limits hit, wrong Slack or Teams signatures, files with hidden orders for the AI, and changes to documents, apps and blocks. Each row has the time, the kind, the internet address or the person's id, and a number. **Never** a question, a text, a token or a key. Rows are deleted after 30 days; refused sign-ins and other noise anyone can cause after 7. In a flood only the first 15 addresses of each minute are kept, the rest is counted as "many".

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

**I have seen it** hides what the page showed. If the same thing happens again after that, the alert comes back.

## Blocking

An admin blocks one address for 24 hours, on the page or by pressing **Yes** after "block it". A voice alone cannot do it.

- Everyone behind that address is blocked, for example a whole office.
- Atlas refuses to block the address you use yourself, and private addresses.
- An IPv6 address is blocked together with its /64 network, because one customer owns all of it.
- **Blocking is off on Render until you check the address once.** Several servers stand between people and Atlas, and the wrong one would block everybody. Do this:
  1. Search the web for "what is my IP".
  2. Open the Security page. It shows the address Atlas sees for you.
  3. In Render set `ATLAS_PROXY_HOPS` to `1`, and look again. If the address is not yours, try `2`, then `3`. Keep the number that shows your own address.
  4. Do not go higher than that number. The entries further left can be written by an attacker.

## What it cannot see

- **Password guesses.** Supabase handles sign-in. Look at its Auth logs. Turn on two-step sign-in for admins.
- **The Core API** (people, invites, chats). A block stops only the AI service.
- **Your computer and other systems.** It is not a firewall or a virus scanner.

Before `sql/006_security.sql` is run, events are kept in memory and a restart deletes them. The page says so. Blocks are lost too.

**Who changed what** (on the same page) lists the last 100 changes to documents, apps and addresses. `sql/007_audit.sql` keeps them for a year. The service may add rows, and cannot change or delete one that is younger than a year.
