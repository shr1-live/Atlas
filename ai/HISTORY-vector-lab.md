# History note: vector-lab in `ai/vector_lab/`

Imported on 2026-11-30 (ticket A-005) as one disclosed commit from earlier learning work: `D:/Downloads/FDE-Learning-Tracker-api/vector-lab` (training repository `fde-tracker-api`, Week 1 and 2 code, last source commit `148a238` "Week 2 Days 3-5"). It is not new Atlas work.

Changes made on import:
- Removed `langchain`, `langgraph` and `langchain-text-splitters`. `app/textsplit.py` holds small local replacements (Document, Embeddings, RecursiveCharacterTextSplitter); `app/graph.py` is now plain functions with the same `build` and `run` API. The splitter was compared with the original on 1,205 generated texts and gave identical chunks.
- Requirements pinned to the versions the 81 tests ran with.
- Not copied: `data/pg` (a 650 MB local Postgres data folder), `.venv`, `.install.log`, `results/`, run logs.

Check: `cd ai/vector_lab && python -m pytest -q` gave `94 passed` (81 original plus 13 new splitter and pipeline tests) on 2026-11-30 (local Postgres started by pgserver).

A-125 (2026-11-30): added `ai/vector_lab/tests/test_reembedding.py` with three tests for changed-text re-ingest, identical re-ingest and delete. They check old chunks are gone, chunk ids are unique, counts match, `embed_model` is on every row, and `BgeEmbeddings.calls` grows by one per embedded chunk (the current code does not reuse stored vectors).

Check: `cd ai/vector_lab && D:/Temp/atlas-venv/Scripts/python.exe -m pytest -q` run against the A-005 import in a temporary worktree gave `97 passed in 52.98s` (94 existing plus 3 new).
