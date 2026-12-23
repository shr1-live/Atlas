"""Does Atlas understand a second question that leans on the first ("and in London?")? Real search model and Postgres, no AI key.

    python evals/followup_quality.py

22 pairs in evals/search/followups.jsonl: 15 follow-ups and 7 new questions. "Alone" is what happened before: each question on its own.
"""
from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai"))


def main() -> int:
    import pgserver
    from atlas_ai.service import store_pg
    from atlas_ai.service.ask import follow_up
    from atlas_ai.service.chunking import chunk_pages
    from atlas_ai.service.config import Settings
    from atlas_ai.service.seed import CORPUS, SEED_DIR
    from atlas_ai.service.store import AccessScope, new_record

    server = pgserver.get_server(tempfile.mkdtemp(prefix="atlas_followup_"), cleanup_mode="stop")
    store_pg.apply_schema(server.get_uri())
    store = store_pg.PgStore(server.get_uri())
    s = Settings()
    for f in sorted((ROOT / "evals/search/docs").glob("*.md")) + [SEED_DIR / n for n in CORPUS]:
        text = f.read_text(encoding="utf-8")
        store.add(new_record(text.split("\n")[0].lstrip("# "), "hr", "org",
                             [c for c, _ in chunk_pages([(None, text)], s.max_chunk_chars, s.chunk_overlap)],
                             sha256=f.name, filename=f.name, mime="text/markdown", uploaded_by="eval"))
    rows = [json.loads(x) for x in (ROOT / "evals/search/followups.jsonl").read_text(encoding="utf-8").splitlines()]
    right = alone = joined = asked = 0
    for r in rows:
        whole = follow_up(r["question"], r["previous"])
        ok = (whole is not None) == r["joined"]
        right += ok

        def found(q: str) -> bool:
            hits = store.search(q, s.top_k, AccessScope(("hr",)))
            return any(r["expect"] in h.text for h in hits) and max(h.score for h in hits) >= s.min_score
        a = b = None
        if r["joined"]:
            asked += 1
            a, b = found(r["question"]), found(whole or r["question"])
            alone, joined = alone + a, joined + b
        if not ok or b is False:
            print("  look:", r["question"], "| read as:", whole, "| found:", b)
    print(f"told apart, follow-up or new question: {right}/{len(rows)}")
    print(f"right passage reaches the answer:      alone {alone}/{asked}   read together {joined}/{asked}")
    store.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
