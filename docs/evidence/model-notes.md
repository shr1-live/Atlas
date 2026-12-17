# Model notes: tokens, context window, temperature, hallucination (A-121, notes part)

Owner: shr1-live. Update when: a model, a limit or a measured number changes. Notes only; no real-model numbers are claimed here.

- **Tokens.** A model reads and writes tokens, not characters; English text is about 4 characters per token (the estimate `scripts/context_size.py` uses). Cost and limits are counted in tokens, so Atlas logs input and output tokens for every call (`ai/atlas_ai/llm/`).
- **Context window.** The most a model can read in one call. Atlas stays far below it: a question plus the top matching chunks (about 400 characters each), not whole documents.
- **Temperature.** Higher means more varied output. Atlas answers from documents, so the Gemini client uses a low temperature (see `ai/atlas_ai/llm/gemini.py`), plus an output-token cap and a circuit breaker.
- **Hallucination.** A model can state things the documents do not say. Atlas's defences: it answers only from retrieved chunks, refuses with `no_evidence` below a score, requires a citation per claim, and the eval set has unanswerable cases.

## Model comparison on Atlas's own set (A-121): not run
| Model | Correct | Refused right | Latency | Cost | Status |
|---|---|---|---|---|---|
| Extractive (no AI) | not run | not run | not run | 0 | needs `python evals/run_evals.py` |
| Gemini 2.5 Flash | not run | not run | not run | not run | needs `GEMINI_API_KEY` in the runner's environment (owner) |
