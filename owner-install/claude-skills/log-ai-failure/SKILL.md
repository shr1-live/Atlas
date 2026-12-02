---
name: log-ai-failure
description: Use the same day an AI (Claude, a worker agent or the Atlas Ask agent) got something wrong. Adds one row to the failure log in docs/AI-DEVELOPMENT.md.
---

# Log an AI failure (same day)

Root `CLAUDE.md` rule 7 and the `docs-check` job need this: `python scripts/docs_check.py` fails when the failure log has no row dated within 7 days.

## Steps

1. Open `docs/AI-DEVELOPMENT.md`, section "5. Failure log". The table columns are: Date, What the AI got wrong, How it was found, Fix, Ticket.
2. Add ONE row at the bottom of the table, in plain simple English:
   - Date: today, `YYYY-MM-DD`.
   - What the AI got wrong: a concrete fact, not "bug". Name the file or behaviour.
   - How it was found: the test, review finding or run that showed it (a command or a link).
   - Fix: the exact change (file, test added). If not fixed yet, write "OPEN" and the ticket.
   - Ticket: the id from `TASKS.md`.
3. Update the `Last updated` line at the top of the file.
4. Never put a secret, real name or customer data in the row. Synthetic examples only.
5. Run `python scripts/docs_check.py` and `python scripts/check-context.py`. Report the output.
6. Add a proof line under the ticket in `TASKS.md` and recount the task line.
