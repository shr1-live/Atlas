---
description: Run the checks that exist today and report exact counts
---
Run every check that exists in this repo and report the exact command and result for each.

1. Python AI tests: `python -m pytest ai/tests -q` (if ai/tests has no tests yet, say "no tests yet").
2. Evals: `python evals/run_evals.py --model fake --compare evals/baseline.json` if present. If absent, say so.
3. API (`api/`) and web (`web/`): run their test and build commands if present (for example `dotnet test`, `npm test`, `npm run build`). If the folder is empty, say "not started".
4. Pipeline script syntax: `bash -n scripts/pipeline/worker.sh`.
5. `git status --short` to list what changed.

Do not claim a check passed if it did not run. If a check is absent, say what to add and in which ticket.
