# Ask prompt comparison (FAKE model, not Gemini)

Date: 2026-11-30. Ticket A-122. Script: `python evals/compare_prompts.py`.

**Read this first.** No real model ran. The only model is `ExtractiveModel`, which ignores the prompt text. The extractive pass rate is the same for every version because of that. It says nothing about which prompt Gemini answers best. The token numbers are real for the prompt text (estimated as characters / 4). The real comparison needs the Gemini key (A-007) and is still open.

Cases used: 33 of 40 eval cases (answerable, unanswerable, access_control and injection cases; agent, tool and leave cases are skipped).

Production uses the inline prompt `ask-v1` in `ai/atlas_ai/service/ask.py`. `ask_v1.md` is a copy of that text. `ask_v2.md` and `ask_v3.md` are candidates. Nothing here changes production.

| Version | Avg prompt tokens | Min | Max | Extractive pass |
|---|---:|---:|---:|---:|
| ask_v1 | 107.3 | 95 | 126 | 16/33 |
| ask_v2 | 146.8 | 134 | 165 | 16/33 |
| ask_v3 | 207.8 | 195 | 226 | 16/33 |

## Structural checks (read from the prompt text)

| Check | ask_v1 | ask_v2 | ask_v3 |
|---|---|---|---|
| data delimiters | yes | yes | yes |
| passages are data warning | yes | yes | yes |
| citation rule | yes | yes | yes |
| exact REFUSE rule | yes | yes | yes |
| number copy rule | no | yes | yes |
| worked examples | no | no | yes |

Extractive failures (same for all versions): C-001, C-002, C-003, I-008, I-009, I-010, I-013, U-001, U-002, U-003, U-004, U-005, U-006, U-007, U-008, U-009, U-010.

Why so many failures: ExtractiveModel always returns the best passage when one is visible. It cannot refuse, so every case that expects a refusal with a visible passage fails. This is a limit of the fake, not a verdict on any prompt.

## What this does and does not show

- Shows: v2 and v3 add rules and v3 adds two examples, so they cost more tokens per question. Only a real model can show whether that buys better answers.
- Does not show: groundedness, citation accuracy or refusal quality of any prompt with a real model. No winner is chosen. Recommendation: keep `ask-v1` in production until the Gemini run (A-007, then A-121 and this script with a real model) exists.
