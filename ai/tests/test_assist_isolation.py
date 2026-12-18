"""Tenant isolation (P5-1/P5-3): app A never reads, changes or deletes what belongs to app B."""
from assist_util import FACT_A, FACT_B, Q_A, Q_B, ask, bearer, new_env, put_doc, register, sign
from atlas_ai.service.store import AccessScope


def two_apps():
    env = new_env()
    ta, ka, _ = register(env, name="App A")
    tb, kb, _ = register(env, name="App B")
    put_doc(env, ta, ka, "shared-name", FACT_A, title="A parking")
    put_doc(env, tb, kb, "other", FACT_B, title="B gym")
    return env, (ta, ka), (tb, kb)


def test_ask_never_crosses_tenants():
    env, (ta, ka), (tb, kb) = two_apps()
    assert ask(env, ta, ka, Q_A).json()["refused"] is False
    assert ask(env, tb, kb, Q_A).json()["refused"] is True
    assert ask(env, ta, ka, Q_B).json()["refused"] is True
    assert "twelve euros" in ask(env, tb, kb, Q_B).json()["answer"]


def test_search_is_filtered_by_org_in_the_store():
    env, (ta, _), (tb, _) = two_apps()
    assert env.svc.store.search(Q_A, 3, AccessScope((), ta))
    titles = lambda scope: {h.title for h in env.svc.store.search(Q_A, 10, scope)}   # noqa: E731
    assert titles(AccessScope((), tb)) == {"B gym"}                       # B sees only its own document
    assert titles(AccessScope(("all", "hr", "it"), tb)) == {"B gym"}       # a department name cannot cross either
    assert titles(AccessScope((), ta)) == {"A parking"}
    assert env.svc.store.search(Q_A, 3, AccessScope((), "single-org")) == []


def test_document_id_guess_is_404():
    env, (ta, ka), (tb, kb) = two_apps()
    a_id = env.svc.store.find_external(ta, "shared-name").id
    r = ask(env, tb, kb, Q_A, document_id=a_id)
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert ask(env, ta, ka, Q_A, document_id=a_id).status_code == 200


def test_same_external_id_in_two_apps_are_two_documents():
    env, (ta, ka), (tb, kb) = two_apps()
    r = put_doc(env, tb, kb, "shared-name", FACT_B, title="B version")
    assert r.status_code == 200
    a, b = env.svc.store.find_external(ta, "shared-name"), env.svc.store.find_external(tb, "shared-name")
    assert a.id != b.id and a.passages != b.passages
    assert "forty dollars" in ask(env, ta, ka, Q_A).json()["answer"]        # A's document is untouched


def test_delete_by_another_app_does_nothing():
    env, (ta, ka), (tb, kb) = two_apps()
    h = bearer(sign(kb, tb, scope="ingest"))
    assert env.client.delete("/v1/assist/documents/shared-name", headers=h).status_code == 204   # B has no such document
    assert env.svc.store.find_external(ta, "shared-name") is not None
    assert ask(env, ta, ka, Q_A).json()["refused"] is False


def test_supabase_users_never_read_an_apps_documents():
    env, (ta, _), _ = two_apps()
    assert env.ask(Q_A, "u-admin").json()["refused"] is True
    a_id = env.svc.store.find_external(ta, "shared-name").id
    assert env.ask(Q_A, "u-admin", document_id=a_id).status_code == 404
    assert env.client.get("/v1/documents", headers=env.h("u-admin")).json() == []
    # and an app caller never reads the service's own documents
    own = env.upload("own.txt", b"Remote work is allowed on Fridays for everyone in the company.", department="hr", visibility="org")
    assert own.status_code in (200, 201)
    t, k, _ = register(env, name="App C")
    assert ask(env, t, k, "Is remote work allowed on Fridays?").json()["refused"] is True


def test_deleting_an_app_removes_its_documents_only():
    env, (ta, ka), (tb, kb) = two_apps()
    assert env.client.delete(f"/v1/admin/apps/{ta}", headers=env.h("u-admin")).status_code == 204
    assert env.svc.store.org_counts() == {tb: 1}
    assert ask(env, ta, ka, Q_A).status_code == 401
    assert ask(env, tb, kb, Q_B).json()["refused"] is False
    # the id can be registered again and starts empty
    t2, k2, _ = register(env, name="App A")
    assert ask(env, t2, k2, Q_A).json()["refused"] is True


def test_user_ids_are_namespaced_per_app():
    env, (ta, ka), (tb, kb) = two_apps()
    ask(env, ta, ka, Q_A, sub="same-user")
    ask(env, tb, kb, Q_B, sub="same-user")
    users = {r["user_id"] for r in env.svc.request_log.rows if r["route"] == "/v1/assist/ask"}
    assert users == {f"{ta}:same-user", f"{tb}:same-user"}
