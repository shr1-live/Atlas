"""Checked documents (owner, review day) and the list of missing topics."""
from datetime import datetime, timedelta, timezone

import pytest
from atlas_ai.service.errors import ApiError
from atlas_ai.service.gaps import KEEP_DAYS, MemoryGapStore, PgGapStore, gap_key
from test_service_support import LEAVE_Q, env, make_env  # noqa: F401

TODAY = datetime.now(timezone.utc).date()


def review(env, doc, sub="u-admin", **body):
    return env.client.put(f"/v1/documents/{env.ids[doc]}/review", json=body, headers=env.h(sub))


def test_admin_marks_a_document_as_checked(env):
    r = review(env, "leave-policy.md", owner=" HR  team ", review_by=(TODAY + timedelta(days=90)).isoformat(), confirm=True)
    assert r.status_code == 200 and r.json()["review"] == "verified" and r.json()["owner"] == "HR team"
    src = env.ask(LEAVE_Q).json()["sources"][0]
    assert src["review"] == "verified"
    row = next(d for d in env.client.get("/v1/documents", headers=env.h("u-eng")).json() if d["title"] == "Leave policy")
    assert row["review"] == "verified" and row["owner"] == "HR team"


def test_a_passed_review_day_is_shown_and_the_answer_still_comes(env):
    review(env, "leave-policy.md", owner="HR", review_by=(TODAY - timedelta(days=1)).isoformat())
    b = env.ask(LEAVE_Q).json()
    assert b["refused"] is False and b["sources"][0]["review"] == "overdue"
    s = env.ask("Summarise the leave policy").json()["sources"]
    assert s and all(x["review"] == "overdue" for x in s)


def test_the_review_day_itself_is_not_overdue(env):
    assert review(env, "leave-policy.md", review_by=TODAY.isoformat(), confirm=True).json()["review"] == "verified"


def test_changing_the_owner_does_not_count_as_a_check(env):
    assert review(env, "leave-policy.md", owner="HR").json()["review"] == "none"
    assert "review" not in env.ask(LEAVE_Q).json()["sources"][0]


@pytest.mark.parametrize("sub,code", [("u-eng", 403), ("u-mgr", 403), ("u-hr", 403)])
def test_only_an_admin_reviews(env, sub, code):
    assert review(env, "leave-policy.md", sub=sub, confirm=True).status_code == code


def test_bad_review_bodies(env):
    assert review(env, "leave-policy.md", confirm=True, review_by=(TODAY - timedelta(days=2)).isoformat()).status_code == 422
    assert review(env, "leave-policy.md", owner="x" * 81).status_code == 422
    assert review(env, "leave-policy.md", status="ready").status_code == 422
    assert env.client.put("/v1/documents/00000000-0000-0000-0000-000000000000/review", json={}, headers=env.h("u-admin")).status_code == 404


# ---- missing topics ----
def gaps(env):
    return env.client.get("/v1/admin/gaps", headers=env.h("u-admin")).json()


def add(env, q, sub="u-eng"):
    return env.client.post("/v1/gaps", json={"question": q}, headers=env.h(sub)).status_code


def test_a_refused_question_is_not_stored_by_itself(env):
    assert env.ask("What is the dress code for penguins?").json()["refused"] is True
    assert gaps(env) == []


def test_the_same_topic_from_two_people_is_one_gap(env):
    assert add(env, "What is the dress code?") == add(env, "what is the DRESS code") == 204
    assert add(env, "Is there a dress code", "u-hr") == 204
    g = gaps(env)
    assert len(g) == 1 and g[0]["people"] == 2 and g[0]["done"] is False
    assert not any("u-eng" in str(x) or "u-hr" in str(x) for x in g)      # who asked is never shown


def test_done_delete_and_asked_again(env):
    add(env, "What is the dress code?")
    key = gaps(env)[0]["key"]
    h = env.h("u-admin")
    assert env.client.patch(f"/v1/admin/gaps/{key}", json={"done": True}, headers=h).status_code == 204
    assert gaps(env)[0]["done"] is True
    add(env, "dress code?", "u-hr")
    assert gaps(env)[0]["done"] is False                                  # somebody still misses it
    assert env.client.delete(f"/v1/admin/gaps/{key}", headers=h).status_code == 204 and gaps(env) == []
    assert env.client.delete(f"/v1/admin/gaps/{key}", headers=h).status_code == 404
    assert env.client.delete("/v1/admin/gaps/..%2Fx", headers=h).status_code == 404


def test_only_admins_see_the_list_and_people_must_sign_in(env):
    for sub in ("u-eng", "u-mgr"):
        assert env.client.get("/v1/admin/gaps", headers=env.h(sub)).status_code == 403
        assert env.client.delete("/v1/admin/gaps/" + "a" * 24, headers=env.h(sub)).status_code == 403
    assert env.client.post("/v1/gaps", json={"question": "dress code"}).status_code == 401


def test_adding_is_rate_limited(env):
    assert [add(env, f"topic number {i}") for i in range(11)][-1] == 429


def test_old_rows_go_away():
    now = [datetime(2026, 1, 1, tzinfo=timezone.utc)]
    st = MemoryGapStore(now=lambda: now[0])
    st.add("o", "What is the dress code?", "a")
    now[0] += timedelta(days=KEEP_DAYS + 1)
    assert st.list("o") == [] and not st._rows


def test_one_person_cannot_fill_the_list():
    st = MemoryGapStore()
    for i in range(50):
        st.add("o", f"topic {i}", "a")
    st.add("o", "topic 0", "a")
    with pytest.raises(ApiError):
        st.add("o", "one more", "a")
    st.add("o", "one more", "b")


def test_topics_in_other_scripts_stay_apart():
    assert gap_key("休暇は何日ですか 2026") != gap_key("駐車場はどこですか 2026")


def test_service_gaps_nul_characters_are_dropped(env):
    assert add(env, "dress\x00code") == 204 and gaps(env)[0]["question"] == "dress code"
    assert review(env, "leave-policy.md", owner="H\x00R").json()["owner"] == "H R"


def test_gap_key_ignores_order_and_small_words():
    assert gap_key("What is the dress code?") == gap_key("the code for dress") != gap_key("parking")


# ---- Postgres ----
@pytest.fixture
def pg():
    from conftest import pg_store
    st = pg_store()
    with st.pool.connection() as c:
        c.execute("delete from ai.knowledge_gaps")
    return st


def test_pg_gaps_behave_like_the_fake(pg):
    st = PgGapStore(pg.pool)
    st.add("o1", "What is the dress code?", "a")
    st.add("o1", "dress code please", "a")
    st.add("o1", "Is there a dress code?", "b")
    st.add("o1", "Where can I park?", "a")
    st.add("o2", "Where can I park?", "a")
    got = st.list("o1")
    by = {g.key: g for g in got}
    assert {k: g.people for k, g in by.items()} == {gap_key("dress code"): 2, gap_key("Where can I park?"): 1}
    for i in range(49):
        st.add("o9", f"topic {i}", "z")
    st.add("o9", "topic 0", "z")
    st.add("o9", "topic fifty", "z")
    with pytest.raises(ApiError) as e:
        st.add("o9", "one more", "z")
    assert e.value.status == 429
    st.add("o9", "one more", "y")
    assert len(st.list("o2")) == 1 and st.list("nobody") == []
    k = gap_key("Where can I park?")
    assert st.set_done("o1", k, True) and st.list("o1")[-1].key == k and st.list("o2")[0].done is False
    st.add("o1", "Where can I park?", "c")
    assert next(g for g in st.list("o1") if g.key == k).done is False
    assert st.delete("o1", k) and not st.delete("o1", k) and len(st.list("o2")) == 1


def test_pg_reviews_and_a_database_without_005(pg):
    from atlas_ai.service.store import new_record
    from atlas_ai.service.store_pg import LATER_SQL_FILES
    rec = new_record("T", "it", "org", ["some text"], sha256="s", filename="a", mime="m", uploaded_by="u")
    pg.add(rec)
    pg.set_review(rec.id, "HR", "2030-01-31", "2026-12-23T10:00:00+00:00")
    d = pg.get(rec.id)
    assert (d.owner, d.review_by, d.review_state()) == ("HR", "2030-01-31", "verified")
    with pg.pool.connection() as c:
        c.execute("alter table ai.documents drop column owner, drop column review_by, drop column verified_at")
        c.execute("drop table ai.knowledge_gaps")
    try:
        pg.has_review = False
        assert pg.get(rec.id).review_state() == "none" and pg.list_all()
        for bad in (lambda: pg.set_review(rec.id, None, None, None), lambda: PgGapStore(pg.pool).list("o")):
            with pytest.raises(ApiError) as e:
                bad()
            assert e.value.status == 503 and "005_knowledge.sql" in e.value.message
    finally:
        with pg.pool.connection() as c:
            for _ in range(2):                                  # safe to run twice
                c.execute(LATER_SQL_FILES[1].read_text(encoding="utf-8"))
        pg.has_review = True


def test_the_reranker_changes_the_order_but_not_who_may_read(pg):
    from atlas_ai.service.store import AccessScope, new_record
    for t, dep, vis, text in (("A", "it", "org", "parking costs 4 euros"), ("B", "it", "org", "parking garage rules"),
                              ("C", "hr", "department", "parking for the board")):
        pg.add(new_record(t, dep, vis, [text], sha256=t, filename=t, mime="m", uploaded_by="u"))
    seen = []

    class R:
        def scores(self, q, passages):
            seen.extend(passages)
            return [1.0 if "rules" in p else 0.0 for p in passages]
    pg.reranker = R()
    try:
        assert [h.title for h in pg.search("parking", 3, AccessScope(("it",)))] == ["B", "A"]
        assert not any("board" in p for p in seen)
    finally:
        pg.reranker = None
