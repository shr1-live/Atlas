#!/usr/bin/env bash
# One worker loop. Usage: scripts/pipeline/worker.sh claude|opencode [max_tickets]
# Takes the next ready ticket for this worker, works in its own git worktree and branch, runs the ticket's check,
# leaves the branch for review and moves on. It NEVER pushes, merges, or touches secrets: push and merge stay with the reviewed
# interactive session and the owner. It stops when: the queue is empty, the next ticket waits for the owner, a check fails twice,
# the file .pipeline-state/STOP exists, or max_tickets is reached.
set -u
WORKER="${1:?worker: claude or opencode}"
MAX="${2:-50}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1
mkdir -p .pipeline-state .worktrees
LOG=".pipeline-state/$WORKER.log"
Q="python scripts/pipeline/queue.py"
count=0
while [ "$count" -lt "$MAX" ]; do
  [ -f .pipeline-state/STOP ] && { echo "STOP file found" | tee -a "$LOG"; break; }
  ID="$($Q next --worker "$WORKER")" || { echo "no ready ticket for $WORKER: stopping" | tee -a "$LOG"; break; }
  $Q lock "$ID" "$WORKER" || { echo "$ID taken by another worker" >>"$LOG"; sleep 5; continue; }
  BR="ticket/$ID"
  git worktree add -q ".worktrees/$ID" -b "$BR" develop 2>>"$LOG" || git worktree add -q ".worktrees/$ID" "$BR" 2>>"$LOG"
  LINE="$(grep -m1 "^- \[ \] $ID " TASKS.md)"
  PROMPT="You are the $WORKER worker. Do ONLY ticket $ID in this folder. Rules: read CLAUDE.md. Ticket line: $LINE . Details: docs/plan/05-delivery-and-qa.md. Commit on branch $BR (never push). Run the ticket's check and report exact output. If you cannot finish, write why in .pipeline-state/$ID.blocked and stop."
  echo "$(date -Is) start $ID ($WORKER)" | tee -a "$LOG"
  ( cd ".worktrees/$ID" && if [ "$WORKER" = "claude" ]; then claude -p "$PROMPT" --permission-mode acceptEdits; else opencode run --pure "$PROMPT"; fi ) >>"$LOG" 2>&1
  echo "$(date -Is) end $ID rc=$?" | tee -a "$LOG"
  if [ -f ".pipeline-state/$ID.blocked" ]; then echo "$ID blocked: see .pipeline-state/$ID.blocked" | tee -a "$LOG"; $Q unlock "$ID"; break; fi
  echo "$ID ready for review on branch $BR (not pushed)" | tee -a "$LOG"
  count=$((count+1))
done
echo "worker $WORKER finished after $count ticket(s)" | tee -a "$LOG"
