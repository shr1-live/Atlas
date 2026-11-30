"""Re-embedding tests: a changed document replaces its old chunks in one owner's store."""
import uuid

import pytest

from app.db import database_url
from app.engine import BgeEmbeddings, VectorLab


@pytest.fixture(scope="session")
def url():
    return database_url(allow_local=True)


@pytest.fixture(scope="session")
def emb():
    return BgeEmbeddings()


def fresh(url, emb, **kw):
    return VectorLab(url, emb, owner=f"t-{uuid.uuid4().hex[:10]}", chunk_size=120, overlap=20, **kw)


def _rows(lab, doc_id):
    with lab.pool.connection() as c:
        return c.execute(
            f"select id, part, content, embed_model from {lab.table} where owner = %s and doc_id = %s order by part",
            (lab.owner, doc_id),
        ).fetchall()


OLD_TEXT = (
    "Alpha paragraph about apples and pears and orchard planning. " * 3
    + "\n\n"
    + "Beta paragraph about buses and trains and timetables. " * 3
    + "\n\n"
    + "Gamma paragraph about orange juice and plum jam. " * 3
)
NEW_TEXT = (
    "Delta paragraph about distributed databases and query indexes. " * 3
    + "\n\n"
    + "Epsilon paragraph about query latency and planner costs. " * 3
)


def test_R01_changed_text_replaces_old_chunks(url, emb):
    lab = fresh(url, emb)
    doc_id = "reembed-change"
    try:
        n_old = lab.ingest(doc_id, "Doc", OLD_TEXT, region="All", year=2025)
        assert n_old > 1
        assert len(_rows(lab, doc_id)) == n_old

        calls_before = emb.calls
        n_new = lab.ingest(doc_id, "Doc", NEW_TEXT, region="All", year=2025)
        rows = _rows(lab, doc_id)
        ids = [r[0] for r in rows]

        assert n_new > 1
        assert emb.calls - calls_before == n_new
        assert len(ids) == len(set(ids)) == n_new
        assert lab.count() == n_new
        assert emb.model_name and isinstance(emb.model_name, str)
        assert all(r[3] == emb.model_name for r in rows)
        assert [r[1] for r in rows] == list(range(1, n_new + 1)), "parts are 1..n, no leftovers"
        assert all("apples" not in r[2] and "buses" not in r[2] and "orange" not in r[2] for r in rows)
        assert not lab.search("apples buses oranges", "keyword", 5)[0]
    finally:
        lab.delete(doc_id)
        lab.close()


def test_R02_identical_reingest_keeps_count_and_embeds_only_current_chunks(url, emb):
    lab = fresh(url, emb)
    doc_id = "reembed-identical"
    try:
        n = lab.ingest(doc_id, "Doc", NEW_TEXT, region="All", year=2025)
        first = [r[2] for r in _rows(lab, doc_id)]
        calls_before = emb.calls
        again = lab.ingest(doc_id, "Doc", NEW_TEXT, region="All", year=2025)
        calls = emb.calls - calls_before

        assert again == n == lab.count()
        assert calls == n, "ingest embeds exactly its current chunks; stored vectors are not reused"
        assert [r[2] for r in _rows(lab, doc_id)] == first
    finally:
        lab.delete(doc_id)
        lab.close()


def test_R03_delete_removes_every_chunk(url, emb):
    lab = fresh(url, emb)
    doc_id = "reembed-delete"
    try:
        n = lab.ingest(doc_id, "Doc", OLD_TEXT, region="All", year=2025)
        assert n > 1 and lab.count() == n
        assert lab.delete(doc_id) == n
        assert lab.count() == 0
        assert _rows(lab, doc_id) == []
        assert lab.delete(doc_id) == 0
    finally:
        lab.close()


def test_R04_reingest_leaves_other_documents_untouched(url, emb):
    lab = fresh(url, emb)
    try:
        n_other = lab.ingest("reembed-other", "Other", OLD_TEXT, region="All", year=2025)
        other_before = [(r[0], r[2], r[3]) for r in _rows(lab, "reembed-other")]
        lab.ingest("reembed-target", "Doc", OLD_TEXT, region="All", year=2025)
        n_new = lab.ingest("reembed-target", "Doc", NEW_TEXT, region="All", year=2025)

        assert [(r[0], r[2], r[3]) for r in _rows(lab, "reembed-other")] == other_before
        assert lab.count() == n_other + n_new
    finally:
        lab.delete("reembed-other")
        lab.delete("reembed-target")
        lab.close()
