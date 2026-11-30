---
description: Run code-reviewer, security-reviewer and qa-engineer on this branch in parallel, then summarise
---
Run the three reviewers on the current branch diff (`git diff main...HEAD` plus uncommitted changes).

1. Start `code-reviewer`, `security-reviewer` and `qa-engineer` in parallel (one message, three agent calls). Tell each to start from the diff only and not to edit files.
2. When all three finish, write one summary: blockers first, then major, then minor. Keep each finding's `path:line`, scenario and fix.
3. Note which reviewer said "nothing important". Note any check a reviewer did not run.
4. Do not fix anything in this command. Ask which findings to fix, or record each in the ticket.
