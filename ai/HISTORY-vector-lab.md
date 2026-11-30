# History note: vector-lab in `ai/vector_lab/`

Imported on 2026-11-30 (ticket A-005) as one disclosed commit from earlier learning work: `D:/Downloads/FDE-Learning-Tracker-api/vector-lab` (training repository `fde-tracker-api`, Week 1 and 2 code, last source commit `148a238` "Week 2 Days 3-5"). It is not new Atlas work.

Changes made on import:
- Removed `langchain`, `langgraph` and `langchain-text-splitters`. `app/textsplit.py` holds small local replacements (Document, Embeddings, RecursiveCharacterTextSplitter); `app/graph.py` is now plain functions with the same `build` and `run` API. The splitter was compared with the original on 1,205 generated texts and gave identical chunks.
- Requirements pinned to the versions the 81 tests ran with.
- Not copied: `data/pg` (a 650 MB local Postgres data folder), `.venv`, `.install.log`, `results/`, run logs.

Check: `cd ai/vector_lab && python -m pytest -q` gave `94 passed` (81 original plus 13 new splitter and pipeline tests) on 2026-11-30 (local Postgres started by pgserver).
