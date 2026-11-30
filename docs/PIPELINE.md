# Pipeline: two workers, continuous

Owner: shr1-live. Last updated: 2026-11-30. Update when: the queue format, the worker script or the stop rules change.

## What it is
A ticket queue (`TASKS.md`, read by `scripts/pipeline/queue.py`) and a worker loop (`scripts/pipeline/worker.sh`). Two workers can run at the same time: `claude` and `opencode`. Each takes a different ticket, works in its own git worktree under `.worktrees/` on its own branch `ticket/<ID>`, runs the ticket's check, and moves to the next ready ticket.

## Start and stop
- Start: `bash scripts/pipeline/worker.sh claude` and, in another terminal, `bash scripts/pipeline/worker.sh opencode`.
- Status: `python scripts/pipeline/queue.py status`.
- Stop now: create the file `.pipeline-state/STOP`. Each worker stops after its current ticket.

## What it does not do (on purpose)
- It never pushes, merges, or touches secrets. A worker leaves a branch "ready for review".
- Before a push, the interactive session runs `code-reviewer`, `security-reviewer`, `qa-engineer`, fixes findings, and pushes. The owner merges.
- It stops at `[owner]` tickets, an empty queue, a blocked ticket, a STOP file, or after the maximum number of tickets.
- "Never stops" therefore means: it keeps taking tickets until it reaches one that needs a person. It cannot run when the computer is off, when a tool is out of quota or its key has expired, or when a session ends.

## Safety
Each worker's permissions come from `.claude/settings.json` and `opencode.json`. Unattended runs use `--permission-mode acceptEdits` (edits only, no free shell). Shell commands outside the allow list stop the worker. UNVERIFIED on this machine: run the first ticket by hand and read `.pipeline-state/<worker>.log` before leaving it alone.

## Checked on 2026-11-30
- `queue.py` parsing and the exclusive lock: see `docs/evidence/pipeline-selftest.md`.
- `worker.sh` and a real unattended agent run: NOT yet run. OpenCode needs a new key (old ticket; the real-key spikes are A-007).
