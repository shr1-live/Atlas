"""Does Atlas understand a second question that leans on the first ("and in London?")? Real search model and Postgres, no AI key.

    python evals/followup_quality.py

Pairs in evals/search/followups.jsonl: follow-ups, new topics that start like one ("and the gym?"), and new questions.
"Alone" is what happened before: each question on its own. Exits 1 when the result gets worse than the limits below.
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
    from atlas_ai.service.ask import AskPipeline, follow_up
    from atlas_ai.service.auth import Caller
    from atlas_ai.service.chunking import chunk_pages
    from atlas_ai.service.config import Settings
    from atlas_ai.service.seed import CORPUS, SEED_DIR
    from atlas_ai.service.limits import InMemoryDailyCounter
    from atlas_ai.service.store import new_record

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
    pipe, me = AskPipeline(store, s, None, InMemoryDailyCounter()), Caller("eval", "employee", ("hr",))
    right = alone = joined = asked = 0
    for r in rows:
        whole = follow_up(r["question"], r["previous"])
        ok = (whole is not None) == r["joined"]
        right += ok

        def found(plan) -> bool:
            return plan.early is None and any(r["expect"] in t for _, t in plan.passages)
        a = b = None
        if r["joined"]:
            asked += 1
            a = found(pipe.prepare(r["question"], me))
            b = found(pipe.prepare(whole, me, multi=False, alone=r["question"]) if whole else pipe.prepare(r["question"], me))
            alone, joined = alone + a, joined + b
        if not ok or b is False:
            print("  look:", r["question"], "| read as:", whole, "| found:", b)
    print(f"told apart, follow-up or new question: {right}/{len(rows)}")
    print(f"right passage reaches the answer:      alone {alone}/{asked}   read together {joined}/{asked}")
    store.close()
    return 0 if right >= len(rows) - 1 and joined >= 0.8 * asked else 1


if __name__ == "__main__":
    raise SystemExit(main())
