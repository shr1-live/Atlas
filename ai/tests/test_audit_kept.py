"""U-204: admin actions and votes are kept over a restart, and a broken database never breaks the action."""
import pytest
from atlas_ai.service.logs import AuditLog, FeedbackStore, PgAuditLog, PgFeedbackStore
from test_service_support import env, make_env  # noqa: F401


def put(a, n, action="document.delete"):
    a.write(actor="u-admin", action=action, document_id=f"d{n}", request_id=f"r{n}")


def test_memory_and_postgres_give_the_same_and_postgres_survives_a_restart():
    from conftest import pg_store
    pool = pg_store().pool
    assert PgAuditLog.ready(pool)
    with pool.connection() as c:
        c.execute("delete from ai.audit_log")
        c.execute("delete from ai.feedback")
    out = []
    for a, f, again in ((AuditLog(), FeedbackStore(), None), (PgAuditLog(pool), PgFeedbackStore(pool), pool)):
        for n in range(5):
            put(a, n)
        f.put("u1", "r1", True)
        f.put("u1", "r1", False)      # changed the mind: one vote
        f.put("u2", "r1", True)
        if again:
            a, f = PgAuditLog(pool), PgFeedbackStore(pool)      # the service started again
        out.append(([{k: v for k, v in r.items() if k != "at"} for r in a.latest(3)], f.votes(7)))
    assert out[0] == out[1]
    assert [r["target"] for r in out[1][0]] == ["d4", "d3", "d2"] and out[1][1] == {"helpful": 1, "not_helpful": 1}
    with pool.connection() as c:
        assert "u1" not in str(c.execute("select * from ai.feedback").fetchall())


def test_the_limited_role_may_add_but_not_change_or_delete_a_new_row():
    import psycopg
    from atlas_ai.service.store_pg import LATER_SQL_FILES, ROLE_SQL_FILE
    from conftest import pg_store
    pool = pg_store().pool
    with pool.connection() as c:
        c.execute(ROLE_SQL_FILE.read_text(encoding="utf-8"))
        c.execute(LATER_SQL_FILES[3].read_text(encoding="utf-8"))
    put(PgAuditLog(pool), 1)
    with pool.connection() as c, c.transaction():
        c.execute("set local role atlas_ai")
        assert c.execute("select current_user").fetchone()[0] == "atlas_ai"
        c.execute("insert into ai.audit_log (actor, action, target) values ('a', 'b', 'c')")
        assert c.execute("delete from ai.audit_log").rowcount == 0
        with pytest.raises(psycopg.errors.InsufficientPrivilege), c.transaction():
            c.execute("update ai.audit_log set actor = 'x'")


def test_a_broken_database_does_not_break_the_action(caplog):
    class Broken:
        def connection(self, timeout=None):
            raise OSError("secret host name")
    a = PgAuditLog(Broken())
    put(a, 1)
    assert a.rows[0]["document_id"] == "d1"
    f = PgFeedbackStore(Broken())
    f.put("u", "r", True)
    assert f.votes(7) is None
    assert "OSError" in caplog.text and "secret" not in caplog.text


def test_only_admins_read_it_and_votes_are_in_the_numbers():
    e = make_env()
    for sub in ("u-eng", "u-mgr"):
        assert e.client.get("/v1/admin/actions", headers=e.h(sub)).status_code == 403
    assert e.client.get("/v1/admin/actions").status_code == 401
    assert e.client.get("/v1/admin/actions?limit=0", headers=e.h("u-admin")).status_code == 422
    put(e.svc.audit, 7)
    got = e.client.get("/v1/admin/actions", headers=e.h("u-admin")).json()
    assert got["source"] == "memory" and got["items"][0]["target"] == "d7" and set(got["items"][0]) == {"at", "actor", "action", "target"}
    e.svc.feedback.put("u1", "r1", True)
    assert e.client.get("/v1/admin/stats", headers=e.h("u-admin")).json()["votes"] == {"helpful": 1, "not_helpful": 0}


def test_an_address_is_not_kept_whole():
    from atlas_ai.service.logs import short_address
    assert short_address("8.8.4.4") == "8.8.4.x" and short_address("2001:4860:4860::8888") == "2001:4860:4860:x"


def test_votes_in_memory_do_not_grow_for_ever():
    f = FeedbackStore()
    for n in range(10_050):
        f.put("u", f"r{n}", True)
    assert len(f.rows) == len(f._at) == 10_000 and ("u", "r10049") in f.rows
