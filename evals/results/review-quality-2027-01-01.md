# Review of merged changes: one run with the real Claude

Date: 2027-01-01. Script: `python evals/review_quality.py` (cases: `evals/review_cases.py`, app: `evals/review_app/`). Models: claude-opus-5-5 for the review, claude-sonnet-5-5 for the second look.

| | Result |
|---|---|
| Planted faults found | **20 of 20**, all marked sure |
| Clean changes with a finding | **0 of 10** |
| Reviews that failed | 0 |
| Time for a change with a fault | 133 to 218 seconds |
| Time for a clean change | 52 to 82 seconds (no second look is needed) |
| Use, by Claude's own count | 0.05 to 0.20 dollars each, 3.44 for all 30 |

Findings besides the planted fault: three (f07, f15, f19). Read by hand: all three are side effects of the planted fault and are true.

## What this does not say

- The app is small and made up, and each change is a few lines with one fault. In a large project, with large changes, the numbers will be lower. Not measured.
- One run. A model answers a little differently each time.
- The faults were written by an AI too, of kinds that are well known: a missing check of rights, one too few, a lost commit, an open door for SQL or HTML. Faults in the idea itself are not in the set.
- 18 faults were proven by running the code before and after. The two in JavaScript (f16, f19) were judged by reading.
- The prompts were changed once before this run, after the first two cases, because an answer could not be read (see `docs/AI-DEVELOPMENT.md`, 2027-01-01). The cases were not changed.
