# Pipeline self-test (2026-11-30)

What was run: `python scripts/pipeline/queue.py status|next|lock|unlock` against `TASKS.md`.

| Check | Result |
|---|---|
| Parse 13 tickets | 1 done, 12 open |
| Claude's next ticket | A-002a |
| OpenCode's next ticket while A-003b is open | none (exit code 3), because A-005 and A-006 need A-003b |
| Lock a ticket twice | first lock exit 0, second lock exit 4 (refused) |
| Next ticket after a lock | A-003b (A-002a skipped) |

Not run: `worker.sh` (needs a real agent run), `claude -p` unattended, `opencode run` (key expired). A bug found and fixed during the test: `needs: none` was treated as a ticket named "none", which blocked A-002a.
