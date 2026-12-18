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
    assert {"documents", "chunks", "daily_counters", "tenants"} <= {r[0] for r in rows} and all(r[1] for r in rows)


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


# ---- review findings 2, 7, 8, 9, 11, 12, 13 (Y-fix) ----

def _fresh_db(name: str) -> str:
    """An empty database on the scratch server (no schema, no extension). Returns its connection string."""
    import psycopg
    from psycopg.conninfo import conninfo_to_dict, make_conninfo
    base = pg_url()
    with psycopg.connect(base, autocommit=True) as c:
        c.execute(f'drop database if exists "{name}" with (force)')
        c.execute(f'create database "{name}"')
    return make_conninfo(**{**conninfo_to_dict(base), "dbname": name})


def test_iterative_scan_is_on_and_a_small_department_is_found_among_many_chunks(store):
    # finding 2: 300 chunks of another department are closer to the question than the one chunk of the caller's department
    import numpy as np
    from atlas_ai.service.store_pg import _version_tuple
    # pgvector 0.8+ has iterative scans; older versions (the scratch server has 0.6) use the exact-scan fallback. Both must find it.
    assert store.scan_mode == ("relaxed_order" if _version_tuple(store.pgvector_version) >= (0, 8) else "strict")
    hidden = doc("Hidden", "hr", "department", [f"Staff receive {20 + i} vacation days each year." for i in range(300)])
    mine = doc("Mine", "legal", "department", ["Contracts: see the legal handbook about annual rest days for employees."])
    store.add(hidden)
    store.add(mine)
    store._ef = 10          # a short candidate list makes the problem visible: the index returns 10 rows of the other department
    with store.pool.connection() as c, c.transaction():
        c.execute("set local enable_seqscan = off")      # make the planner use the hnsw index, as it does on a big table
        rows = store._vector(c, np.array(store.emb.embed_query(Q), dtype=np.float32), ["legal"], 5)
        assert [str(r[0]) for r in rows] == [mine.id]
        if store.scan_mode == "relaxed_order":
            assert c.execute("show hnsw.iterative_scan").fetchone()[0] == "relaxed_order"
    try:
        assert [h.document_id for h in store.search(Q, 1, AccessScope(("legal",)))] == [mine.id]
    finally:
        store._ef = 100


def test_two_chunks_with_the_same_text_stay_two_hits(store):
    # finding 8: the fusion key is (document_id, part), not (document_id, content)
    d = doc("Twins", "hr", "org", ["Staff receive 25 vacation days each year.", "Staff receive 25 vacation days each year."])
    store.add(d)
    assert len(store.search(Q, 5, HR)) == 2


def test_chunks_are_inserted_in_one_batch(store, monkeypatch):
    # finding 7: executemany, not one execute per chunk
    import psycopg
    calls = {"many": 0, "single_chunk_inserts": 0}
    orig_many, orig_exec = psycopg.Cursor.executemany, psycopg.Connection.execute

    def many(self, q, params, **kw):
        calls["many"] += 1
        return orig_many(self, q, params, **kw)

    def execute(self, q, *a, **kw):
        if "insert into ai.chunks" in str(q):
            calls["single_chunk_inserts"] += 1
        return orig_exec(self, q, *a, **kw)
    monkeypatch.setattr(psycopg.Cursor, "executemany", many)
    monkeypatch.setattr(psycopg.Connection, "execute", execute)
    store.add(doc("Many", "hr", "org", [f"Part {i} about vacation." for i in range(6)]))
    assert calls == {"many": 1, "single_chunk_inserts": 0}


def test_the_pool_checks_connections_has_no_prepared_statements_and_counters_close(store):
    # finding 9
    from psycopg_pool import ConnectionPool
    from atlas_ai.service.store_pg import PgDailyCounter, make_pool
    assert store.pool._check is not None and store.pool._check is ConnectionPool.check_connection
    assert store.pool.kwargs["prepare_threshold"] is None
    own = PgDailyCounter(pg_url())
    own.close()
    assert own.pool.closed
    shared = PgDailyCounter(pool=store.pool)
    shared.close()
    assert not store.pool.closed                 # a shared pool belongs to its creator
    p = make_pool(pg_url())
    p.close()
    assert p.closed


def test_a_changed_embedding_model_logs_one_warning(store, caplog):
    # finding 11
    store.add(doc("Policy", "hr", "org", ["Staff receive 25 vacation days each year."]))
    with store.pool.connection() as c:
        c.execute("update ai.chunks set embed_model = 'other-model'")
    store._warned_model = False
    with caplog.at_level("WARNING", logger="atlas.store"):
        assert store.search(Q, 3, HR) == []
        store.search(Q, 3, HR)
    assert len([r for r in caplog.records if "none with embed_model" in r.getMessage()]) == 1


def test_non_ascii_words_reach_the_keyword_search(store):
    # finding 11: a word with an umlaut was dropped before
    d = doc("City", "hr", "org", ["The office in Zürich opens at nine."])
    store.add(d)
    assert store.search("Zürich", 3, HR)[0].document_id == d.id


def test_the_service_runs_no_ddl_unless_asked(monkeypatch):
    # finding 12: an empty database is refused with the owner step, and nothing is created
    import psycopg
    from atlas_ai.service.store_pg import make_pool
    url = _fresh_db("atlas_empty")
    monkeypatch.delenv("ATLAS_APPLY_SCHEMA", raising=False)
    with pytest.raises(RuntimeError, match="owner"):
        make_pool(url)
    with psycopg.connect(url) as c:
        assert c.execute("select to_regnamespace('ai') is null").fetchone()[0] is True
    monkeypatch.setenv("ATLAS_APPLY_SCHEMA", "1")
    make_pool(url).close()
    with psycopg.connect(url) as c:
        assert c.execute("select to_regclass('ai.chunks') is not null").fetchone()[0] is True


def test_the_limited_service_role_has_no_right_on_core_tables():
    # finding 12: apply 002 and look at the privileges
    import psycopg
    from atlas_ai.service.store_pg import ROLE_SQL_FILE, apply_schema
    url = _fresh_db("atlas_roles")
    apply_schema(url)
    with psycopg.connect(url, autocommit=True) as c:
        c.execute("create schema if not exists core")
        c.execute("create table if not exists core.invites (id int primary key, token_hash text)")
        c.execute(ROLE_SQL_FILE.read_text(encoding="utf-8"))
        c.execute(ROLE_SQL_FILE.read_text(encoding="utf-8"))   # idempotent

        def priv(tbl, p):
            return c.execute("select has_table_privilege('atlas_ai_svc', %s, %s)", (tbl, p)).fetchone()[0]
        assert priv("core.invites", "select") is False
        assert priv("core.invites", "insert") is False
        for t in ("documents", "chunks", "daily_counters"):
            assert priv(f"ai.{t}", "select") and priv(f"ai.{t}", "insert")
        row = c.execute("select rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname = 'atlas_ai_svc'").fetchone()
        assert row == (False, False, True)


def test_a_document_of_another_organisation_is_never_found(store):
    # finding 13: same department slug and an org-wide document in another organisation
    a = doc("Org A", "hr", "org", ["Staff receive 25 vacation days each year."])
    b = doc("Org B", "hr", "org", ["Staff receive 30 vacation days each year."])
    b.org_id = "org-b"
    store.add(a)
    store.add(b)
    assert [h.document_id for h in store.search(Q, 5, AccessScope(("hr",), "single-org"))] == [a.id]
    assert [h.document_id for h in store.search(Q, 5, AccessScope(("hr",), "org-b"))] == [b.id]
    assert store.search(Q, 5, AccessScope(("hr",), "org-c")) == []
