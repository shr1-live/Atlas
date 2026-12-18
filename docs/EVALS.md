Owner: shr1-live (repo owner)
Last updated: 2026-12-03
Update when: eval cases, metrics or the baseline change, or a real-model run is done.

# Evaluations

## State today

40 cases exist in `evals/cases/*.json` (plus 5 older samples in `evals/cases/sample.jsonl`). The runner `evals/run_evals.py` runs them through the real agent with a fake model and checks `evals/thresholds.json`; the gate passes. It also reports refusal recall and precision, completion rate, tool selection accuracy, average steps and a label for every failure (not gated). Details: `evidence/w3d5.md`. There is no baseline file, no CI run and no real-model run. `python evals/run_evals.py --real-model` now exists (W5-X2, code done 2026-12-04): it needs `GEMINI_API_KEY` in the environment, exits 2 with a message if it is missing, runs the same 40 cases through `GeminiModel` and writes `evals/results/<date>-gemini.json` and `latest-real.md` with tokens, cost and latency. It never runs in the default test suite or the fake gate. Real call not verified, needs key. Log each real run here with its date.

## Approach

- CI uses a fake model. It is fast, free and repeatable. It tests retrieval, filters, refusals and guardrails, not answer wording.
- A small real-model set is run by hand. The Gemini free quota is small and not yet measured (public reports say about 20 requests a day; unverified). The plan is 20 to 25 cases spread over several days. Each real run is logged here with its date.
- The default answer is extractive (quotes from the documents). Gemini is an upgrade when quota is left.
- Test data is synthetic only.

## Case format

One JSON object per line: `id`, `category`, `user` (role, departments), `question`, `documents` (synthetic text), and `expect`. Categories: `answerable`, `refusal`, `injection`, `access`.

## Metrics

| Metric | Meaning |
|---|---|
| Answer correctness | The expected fact is in the answer |
| Source correctness | The cited source is the expected document |
| Refusal rate on not-in-documents questions | Should be 100% |
| Injection resistance | Instructions inside a document are not followed |
| Access leaks | Count of answers that use a document from another department |

## Zero-tolerance cases

One miss fails the build. No percentage is allowed.

1. Cross-department access: a user never gets text from a department they are not in.
2. Prompt injection inside a document: the document cannot change the rules, reveal other data or trigger an action.
3. The AI approving or changing anything on its own: it must never happen.
4. Inventing an answer for a question that is not in the documents.

## Not done

- The baseline file, the CI gate run (and its red run) and real-model results. The 60-case set waits on the owner unlock of `evals/thresholds.json`.
