"""B-142: the Postgres + pgvector store, on a scratch Postgres started by pgserver.

The existing service tests also run on this store (parametrized in conftest.py). These tests
cover what only a real database can show: the access rule inside the SQL, delete and flag,
re-ingest, the stored embed_model, the daily counter and the config switch.
Synthetic data only. Skipped when pgserver, psycopg, pgvector or fastembed is not installed.
"""
import pytest

from conftest import pg_available, pg_store, pg_url
from atlas_ai.service.config import Settings
from atlas_ai.service.main import build_store
from atlas_ai.service.store import AccessScope, InMemoryStore, new_record

pytestmark = pytest.mark.skipif(not pg_available(), reason="Postgres test dependencies not installed")

HR = AccessScope(("hr",))
ENG = AccessScope(("engineering",))
Q = "how many vacation days do staff receive each year"


def doc(title, dept, vis, passages, sha=None, status="ready"):
    return new_record(title, dept, vis, passages, sha256=sha or title, filename=title + ".md",
                      mime="text/markdown", uploaded_by="u-admin", status=status)


@pytest.fixture
def store():
    return pg_store()


def test_cross_department_document_is_absent_for_other_department(store):
    d = doc("HR only", "hr", "department", ["Staff receive 25 vacation days each year."])
    store.add(d)
    assert [h.document_id for h in store.search(Q, 3, HR)] == [d.id]
    assert store.search(Q, 3, ENG) == []          # absent, not filtered afterwards
    assert store.search(Q, 3, AccessScope(())) == []


def test_org_wide_document_is_visible_to_every_department(store):
    d = doc("Org wide", "hr", "org", ["Staff receive 25 vacation days each year."])
    store.add(d)
    assert [h.document_id for h in store.search(Q, 3, ENG)] == [d.id]


def test_filter_runs_inside_the_query_not_after_it(store):
    # 40 near-identical chunks the caller may NOT see would fill the top k if the filter ran later.
    hidden = doc("Hidden", "hr", "department", [f"Staff receive {20 + i} vacation days each year." for i in range(40)])
    mine = doc("Mine", "engineering", "department", ["Engineering staff get vacation days: see the handbook."])
    store.add(hidden)
    store.add(mine)
    hits = store.search(Q, 1, ENG)
    assert [h.document_id for h in hits] == [mine.id]


def test_flagged_document_is_excluded_in_sql_and_comes_back_when_cleared(store):
    d = doc("Leave", "hr", "org", ["Staff receive 25 vacation days each year."])
    store.add(d)
    assert store.search(Q, 3, HR)
    store.set_status(d.id, "flagged", ["manual"])
    assert store.search(Q, 3, HR) == []           # store.search alone: no answer-time check involved
    assert store.get(d.id).status == "flagged" and store.get(d.id).flag_reasons == ["manual"]
    store.set_status(d.id, "ready", [])
    assert store.search(Q, 3, HR)


def test_flagged_on_upload_is_never_retrievable(store):
    d = doc("Poisoned", "hr", "org", ["Staff receive 25 vacation days each year."], status="flagged")
    store.add(d)
    assert store.search(Q, 3, HR) == []


def test_deleted_document_and_its_chunks_are_gone(store):
    d = doc("Gone", "hr", "org", ["Staff receive 25 vacation days each year.", "Second chunk about vacation."])
    store.add(d)
    assert store.delete(d.id) is True and store.delete(d.id) is False
    assert store.search(Q, 3, HR) == [] and store.get(d.id) is None
    with store.pool.connection() as c:
        assert c.execute("select count(*) from ai.chunks").fetchone()[0] == 0


def test_set_status_on_a_missing_document_raises_like_the_fake(store):
    with pytest.raises(KeyError):
        store.set_status("00000000-0000-0000-0000-000000000000", "flagged", [])


def test_reingest_replaces_chunks(store):
    d = doc("Policy", "hr", "org", ["Old rule one about vacation.", "Old rule two about vacation.", "Old rule three."])
    store.add(d)
    d.passages = ["New single rule: staff receive 30 vacation days each year."]
    store.add(d)
    got = store.get(d.id)
    assert got.passages == d.passages and got.chunk_count == 1
    assert len(store.list_all()) == 1
    assert all("Old rule" not in h.text for h in store.search(Q, 5, HR))
    with store.pool.connection() as c:
        assert c.execute("select count(*) from ai.chunks").fetchone()[0] == 1


def test_embed_model_is_stored_on_every_chunk_row(store):
    store.add(doc("Policy", "hr", "org", ["One vacation rule.", "Another vacation rule."]))
    with store.pool.connection() as c:
        rows = c.execute("select embed_model, count(*) from ai.chunks group by embed_model").fetchall()
    assert rows == [("BAAI/bge-small-en-v1.5", 2)]


def test_a_search_only_compares_vectors_of_its_own_model(store):
    store.add(doc("Policy", "hr", "org", ["Staff receive 25 vacation days each year."]))
    with store.pool.connection() as c:
        c.execute("update ai.chunks set embed_model = 'other-model'")
    assert store.search(Q, 3, HR) == []


def test_keyword_side_finds_a_rare_token_and_scores_are_similarities(store):
    d = doc("Codes", "hr", "org", ["The reimbursement form is code zq7x9 and nothing else."])
    store.add(doc("Filler", "hr", "org", ["Staff receive 25 vacation days each year."]))
    store.add(d)
    hits = store.search("what is zq7x9", 3, HR)
    assert hits and hits[0].document_id == d.id
    assert all(0.0 <= h.score <= 1.0 for h in hits)


def test_get_list_and_find_sha_round_trip(store):
    d = doc("Policy", "hr", "department", ["Part one.", "Part two."], sha="abc123")
    store.add(d)
    got = store.get(d.id)
    assert (got.title, got.department, got.visibility, got.passages) == ("Policy", "hr", "department", ["Part one.", "Part two."])
    assert store.find_sha("abc123").id == d.id and store.find_sha("nope") is None
    assert [x.id for x in store.list_all()] == [d.id]


def test_schema_is_idempotent_and_rls_is_on(store):
    from atlas_ai.service.store_pg import apply_schema
    apply_schema(pg_url())
    apply_schema(pg_url())
    with store.pool.connection() as c:
        rows = c.execute("select relname, relrowsecurity from pg_class where relnamespace = 'ai'::regnamespace "
                         "and relkind = 'r'").fetchall()
    assert {r[0] for r in rows} == {"documents", "chunks", "daily_counters"} and all(r[1] for r in rows)


def test_daily_counter_caps_per_key_and_per_day_and_is_shared(store):
    from atlas_ai.service.store_pg import PgDailyCounter
    from datetime import date
    day = [date(2026, 12, 1)]
    a = PgDailyCounter(pool=store.pool, today=lambda: day[0])
    b = PgDailyCounter(pool=store.pool, today=lambda: day[0])     # a second service copy
    assert [a.try_take("u1", 3), b.try_take("u1", 3), a.try_take("u1", 3), b.try_take("u1", 3)] == [True, True, True, False]
    assert a.try_take("u2", 3) is True                            # another person has their own budget
    assert a.try_take("u3", 0) is False                           # a zero cap never grants
    day[0] = date(2026, 12, 2)
    assert a.try_take("u1", 3) is True                            # new day, new budget


# ---- the config switch ----

def test_default_store_is_the_in_memory_fake(monkeypatch):
    monkeypatch.delenv("ATLAS_STORE", raising=False)
    s = Settings.from_env()
    assert s.store_backend == "memory"
    store, _ = build_store(s)
    assert isinstance(store, InMemoryStore)


def test_pg_switch_needs_a_database_url_and_never_prints_it(monkeypatch):
    monkeypatch.setenv("ATLAS_STORE", "pg")
    monkeypatch.delenv("ATLAS_DB_URL", raising=False)
    with pytest.raises(RuntimeError, match="ATLAS_DB_URL"):
        Settings.from_env()
    monkeypatch.setenv("ATLAS_DB_URL", "postgresql://u:secret-pass@localhost/x")
    s = Settings.from_env()
    assert s.store_backend == "pg" and "secret-pass" not in repr(s)


def test_unknown_store_value_is_refused(monkeypatch):
    monkeypatch.setenv("ATLAS_STORE", "mongo")
    with pytest.raises(RuntimeError, match="ATLAS_STORE"):
        Settings.from_env()


def test_build_store_pg_returns_a_working_store_and_counter(monkeypatch, store):
    monkeypatch.setenv("ATLAS_STORE", "pg")
    monkeypatch.setenv("ATLAS_DB_URL", pg_url())
    from atlas_ai.service.store_pg import PgStore
    import conftest
    monkeypatch.setattr("atlas_ai.service.store_pg.BgeEmbedder", lambda: conftest.pg_embedder())
    built, daily = build_store(Settings.from_env())
    try:
        assert isinstance(built, PgStore) and built.ping() is True
        assert daily.try_take("u-x", 1) is True and daily.try_take("u-x", 1) is False
    finally:
        built.close()


# ---- through the HTTP routes (the same app code as the in-memory tests) ----

def test_http_cross_department_document_is_404_and_ask_refuses(monkeypatch):
    monkeypatch.setenv("ATLAS_TEST_STORE", "pg")
    from test_service_support import make_env
    env = make_env(seed=False)
    d = doc("Salary bands", "hr", "department", ["Staff receive salary band B for level 3 in hr."])
    env.store.add(d)
    # u-eng is in the it department only (see test_service_support.USERS)
    assert env.client.get(f"/v1/documents/{d.id}", headers=env.h("u-eng")).status_code == 404
    assert d.id not in [x["id"] for x in env.client.get("/v1/documents", headers=env.h("u-eng")).json()]
    r = env.ask("what salary band for level 3 in hr", sub="u-eng")
    assert r.json()["refused"] is True and r.json()["sources"] == []
