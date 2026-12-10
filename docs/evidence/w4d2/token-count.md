# Context size: characters and estimated tokens (W4 D2, A-040)

Written 2026-12-01. Produced by `python scripts/context_size.py` in this worktree (branch `ticket/x-docs`).

**Tokens here are an ESTIMATE: characters divided by 4, rounded up.** It is not a tokenizer count. A real tokenizer will give a different number (code, paths and punctuation usually cost more tokens per character than plain English).

## Result

| File | Lines | Chars | Est. tokens (chars/4) |
|---|---|---|---|
| `ai/CLAUDE.md` | 28 | 3509 | 878 |
| `api/CLAUDE.md` | 23 | 1892 | 473 |
| `CLAUDE.md` | 26 | 2592 | 648 |
| `docs/context/api-contract.md` | 25 | 1848 | 462 |
| `docs/context/conventions.md` | 12 | 1283 | 321 |
| `docs/context/do-not.md` | 14 | 967 | 242 |
| `docs/context/repo-map.md` | 15 | 1102 | 276 |
| `evals/CLAUDE.md` | 19 | 1466 | 367 |
| `web/CLAUDE.md` | 23 | 1783 | 446 |
| **Total (9 files)** | 185 | 16442 | 4113 |

## What this means

- A worker that reads only the root `CLAUDE.md` loads about 650 estimated tokens. A worker that also reads one folder file loads about 800 to 1500 (root plus `ai/`, `api/`, `web/` or `evals/`). All nine files together are about 4100 estimated tokens, so reading everything is cheap compared with a typical model context window.
- The largest file is `ai/CLAUDE.md` (878). It is the one most likely to grow; the check should be run again when any file changes.

## Limits

- Estimate only (chars / 4). No tokenizer was run, so no exact cost per session is claimed.
- This measures size, not value. The with and without comparison (A-039) is still reasoned, not measured: see [context-comparison.md](context-comparison.md).
- The count is a snapshot at the time of the run. Rerun `python scripts/context_size.py` after a context file changes.
