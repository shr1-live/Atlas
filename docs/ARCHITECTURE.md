# Atlas architecture notes

Owner: shr1-live. Date: 2026-11-30 (tickets A-123 and A-124). Update when: the design changes.

These are short notes. The full architecture sections are written in Weeks 4 and 5 from `docs/plan/02-architecture-and-security.md` and the ADRs in `docs/decisions/`. This file records study and design choices. It does not claim new code.

## 1. RAG vs fine-tuning vs long context

RAG means retrieval augmented generation. Atlas finds passages that may answer the question. It gives those passages to the model. The answer must point to a passage, or Atlas refuses.

Fine-tuning means training a model on extra examples. It changes the model weights. It is useful for a stable task with fixed wording or style.

Long context means putting a lot of text in the prompt. It works when the needed text is small and fits in the window. It does not work well when the document set grows.

| Method | Cost | Freshness | Citations | Access control | Effort |
|---|---|---|---|---|---|
| RAG | Low. No training run. Local embeddings. | Good. Re-embed a changed document. | Good. The answer points to the passage used. | Good. SQL filters by department before the model sees text. | Medium. Needs ingest, search and checks. |
| Fine-tuning | High. Training runs cost time and money. | Poor. Each policy change needs new training data. | Weak. Trained weights do not name a source. | Weak. Private text would be part of the model. | High. Needs a clean set, training and review. |
| Long context | Medium to high. Every question sends more tokens. | Good while all allowed text fits. | Weak. Atlas still has to check the source. | Weak. The prompt must be built from allowed text each time. | Low to medium. It breaks as the set grows. |

Atlas picks RAG because:

- Company policies change. Re-embed the changed document. No training run is needed.
- Answers need citations. Atlas can show the passage that supports each fact.
- The department access filter is in SQL. The model sees only passages the user may read.
- No private text is used for training. Only selected passages go in a prompt.
- It is cheap. Local embeddings and a few passages keep cost low.

## 2. Reranking (studied only)

Reranking is a second pass over search results. A small model scores the top passages again against the question. It can move a good passage higher in the list.

Status: STUDIED ONLY. It is not built in Atlas. No reranker is part of the Atlas answer path.

Earlier training result, not Atlas code: a reranker found the last paraphrase but was about 20 times slower. See `docs/evidence/LEARNING-MAP.md`, Week 2 Day 3. Atlas keeps the simpler first-pass search for v1.

## 3. Multimodal models (studied only)

A text model reads and writes words. An image model can describe a picture or read text in it. An audio model can transcribe speech. A multimodal model can take more than one of these inputs.

- Text: document words and questions. This is the Atlas path.
- Images: screenshots, charts or scanned pages.
- Audio: voice notes or spoken questions.

Status: STUDIED ONLY. Not built in Atlas.

Atlas does not need it for v1. It answers from uploaded policy text. Scanned image files and audio are out of scope in `docs/plan/01-product-and-scoring.md`. Adding them would need new extraction, new privacy checks and new citation rules. It would not improve the main task.

## 4. Streaming (studied only)

Streaming sends answer words as the model writes them. The browser can show text before the full answer is ready.

Status: STUDIED ONLY. Not built in Atlas.

Decision D-049 in `docs/plan/00-master-plan.md` and ADR-0039 in `docs/decisions/ADR-0039-streaming.md` say no streaming in v1. The design shows phases and Stop (abort) instead. Citations are shown only after the check. Text shown before the check would be unverified.

Streaming would need:

- Server-sent events from the AI service to the web, with the request id on each event.
- Partial citation checks. Early text must be marked as unchecked, or sources must wait for the full check.
- Abort handling. Stop must close the model call, the HTTP stream and any timers. It must not write a source or a leave action.
- Tests for the stream, the Stop path and the citation rule. A new ADR would replace ADR-0039.
