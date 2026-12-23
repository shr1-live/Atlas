"""How good is Atlas's search on questions the way people type them? Real embedding model, real Postgres, no AI key, no network.

    python evals/search_quality.py                 the search as it runs now
    python evals/search_quality.py --rerank        with the optional reranker
    python evals/search_quality.py --old           the rules before 2026-12-23 (word matches at full weight, gate on the first hit)
    add --misses to list the questions that failed

18 synthetic documents (evals/search/docs and scripts/seed-docs) and 94 questions (evals/search/questions.jsonl): 70 with an
answer, written in other words than the document uses, and 24 that no document answers.
Needs pgserver and fastembed (requirements-service.txt) and the model in the fastembed cache.
"""
from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai"))


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--rerank", action="store_true")
    a.add_argument("--old", action="store_true")
    a.add_argument("--misses", action="store_true")
    a.add_argument("--json", type=Path)
    a = a.parse_args()

    import pgserver
    from atlas_ai.service import store_pg
    from atlas_ai.service.chunking import chunk_pages
    from atlas_ai.service.config import Settings
    from atlas_ai.service.seed import CORPUS, SEED_DIR
    from atlas_ai.service.store import AccessScope, new_record
    from atlas_ai.service.store_embed import CrossReranker

    if a.old:
        store_pg.KEYWORD_WEIGHT = 1.0
    server = pgserver.get_server(tempfile.mkdtemp(prefix="atlas_quality_"), cleanup_mode="stop")
    store_pg.apply_schema(server.get_uri())
    store = store_pg.PgStore(server.get_uri(), reranker=CrossReranker() if a.rerank else None)
    s = Settings()
    files = sorted((ROOT / "evals/search/docs").glob("*.md")) + [SEED_DIR / n for n in CORPUS]
    for f in files:
        text = f.read_text(encoding="utf-8")
        store.add(new_record(text.split("\n")[0].lstrip("# "), "hr", "org",
                             [c for c, _ in chunk_pages([(None, text)], s.max_chunk_chars, s.chunk_overlap)],
                             sha256=f.name, filename=f.name, mime="text/markdown", uploaded_by="eval"))
    rows = [json.loads(x) for x in (ROOT / "evals/search/questions.jsonl").read_text(encoding="utf-8").splitlines()]
    n = dict.fromkeys(("first", "in_top", "refused_wrongly", "shown_right", "passed_wrongly", "soft_right", "soft_passed"), 0)
    misses = []
    for q in rows:
        hits = store.search(q["question"], s.top_k, AccessScope(("hr",)))
        best = (hits[0].score if a.old else max(h.score for h in hits)) if hits else 0.0
        if q["expect"] is None:
            n["passed_wrongly"] += best >= s.min_score
            n["soft_passed"] += best >= s.soft_min_score
            continue
        good = [q["expect"] in h.text for h in hits]
        n["first"] += bool(good and good[0])
        n["in_top"] += any(good)
        n["refused_wrongly"] += best < s.min_score
        n["shown_right"] += best >= s.min_score and any(good)
        n["soft_right"] += best >= s.soft_min_score and any(good)
        if not any(good) or best < s.min_score:
            misses.append((q["id"], round(best, 2), any(good), q["question"]))
    total = sum(q["expect"] is not None for q in rows)
    none = len(rows) - total
    print(f"questions with an answer: {total}   without: {none}   documents: {len(files)}   passages in the answer: {s.top_k}")
    print(f"right passage first:                          {n['first']}/{total}")
    print(f"right passage in the top {s.top_k}:                   {n['in_top']}/{total}")
    print(f"gate {s.min_score:.2f}: right passage reaches the answer:  {n['shown_right']}/{total}   refused by mistake: {n['refused_wrongly']}/{total}"
          f"   let through with no answer: {n['passed_wrongly']}/{none}")
    print(f"gate {s.soft_min_score:.2f} (only for a checked model answer):  {n['soft_right']}/{total}   passages sent to the model with no answer in them: {n['soft_passed']}/{none}")
    if a.misses:
        for m in misses:
            print("  ", *m)
    if a.json:
        a.json.write_text(json.dumps({**n, "answerable": total, "unanswerable": none}, indent=1) + "\n", encoding="utf-8")
    store.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
