# Search quality, measured (2026-12-23)

Run it yourself: `python evals/search_quality.py` (add `--rerank` or `--old`).

- **Documents:** 18 synthetic ones (10 in `evals/search/docs`, 8 from `scripts/seed-docs`).
- **Questions:** 94 in `evals/search/questions.jsonl`. 70 have an answer and are written the way people type ("my kid has a fever, can I stay home with pay?"). 24 have no answer in any document.
- **Real parts:** Postgres with pgvector 0.6.2 and the real search model (bge-small-en-v1.5, full-precision ONNX file). No AI answer model.

| | Before | Now | Now with the reranker |
|---|---|---|---|
| Right passage is first | 40 of 70 | 45 | 56 |
| Right passage in the top 3 | 58 | 60 | 67 |
| Right passage reaches the answer (gate 0.60) | 40 | 46 | 52 |
| Refused although the answer exists | 24 | 18 | 16 |
| Let through although no document answers | 7 of 24 | 7 | 7 |
| Right passage reaches a model (gate 0.50) | 57 | 60 | 67 |

## What we learned

- **The gate is the weakest point.** The score cannot separate "no answer" from "an answer in other words". Lowering it for everyone would let 20 of 24 unanswerable questions through. So scores from 0.50 to 0.60 are used only when a model is set, reads the passages and passes the checks. It may still refuse.
- **The reranker is the biggest gain.** It needs 104 MB more memory (service with full-precision search model: 448 MB, with the reranker: 552 MB). Render's free plan has 512 MB. So it is off by default.
- **Adding the title and heading to each passage did not help** (59 against 58 in the top 3), and smaller passages did not help either (56 at 350 characters, 59 at 500). Both ideas were tried and removed.

## Limits of this test

- The same assistant wrote the documents and the questions. Real people will ask other things. The settings were chosen on these same questions, so the live gain can be smaller.
- 7 of 24 questions without an answer still get a quote that does not answer them when no AI model is set. That was so before too.
- The live service uses a smaller file of the same search model; its scores can differ a little.
- No real AI model was called. The gain of the second search in other words is not measured.

## Scanned pages (`service/ocr.py`)

One full A4 page made as a picture (slightly turned and blurred): `pdftoppm` 26 MB and 0.1 s, `tesseract` 51 MB and 1.0 s on one full CPU. Render's free plan gives a tenth of a CPU, so expect about 10 seconds per page. Text came back right on the lines that were checked. Handwriting, photos of paper and other languages were not tested.
