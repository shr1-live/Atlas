---
description: Run the eval set and compare with the saved baseline
---
Run the AI evals and compare with the baseline.

1. If `evals/run_evals.py` exists, run `python evals/run_evals.py --model fake --compare evals/baseline.json` and report the exact scores and any drop.
2. If it is absent, say "eval runner not built yet" and list what is in `evals/cases` instead. Do not invent scores.
3. Never edit `evals/baseline.json` (owner unlock needed). If scores dropped, list the cases that got worse.
4. Use synthetic data only. Do not run a real model unless the owner asked for it in this session.
