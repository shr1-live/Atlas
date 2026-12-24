"""Orders from the phone: only an admin, only a fixed list, only to a connected computer, and nobody sees the answer of another."""
import pytest
from atlas_ai.service import remote
from atlas_ai.service.remote import Orders
from test_fix_jobs import KEY, e, nxt  # noqa: F401  (fixture)
from test_service_support import make_env


def order(e, op="sites", body=None, user="u-admin"):  # noqa: F811
    return e.client.post("/v1/remote/orders", json={"op": op, "body": body or {}}, headers=e.h(user))


def done(e, oid, answer, status=200, key=KEY):  # noqa: F811
    return e.client.post(f"/v1/fixer/orders/{oid}", json={"status": status, "answer": answer}, headers={"X-Atlas-Fixer-Key": key})


def test_there_and_back(e):  # noqa: F811
    assert e.client.get("/v1/remote", headers=e.h("u-admin")).json() == {"online": False}
    assert order(e).json()["error"]["code"] == "computer_offline"
    assert nxt(e).json() == {"job": None, "open_pr": []}
    oid = order(e, "computer", {"action": "lock"}).json()["id"]
    look = lambda user="u-admin": e.client.get(f"/v1/remote/orders/{oid}", headers=e.h(user))  # noqa: E731
    assert look().json() == {"done": False, "status": 0, "answer": None}
    got = nxt(e).json()
    assert got["soon"] is True and [(o["id"], o["op"], o["body"]) for o in got["orders"]] == [(oid, "computer", {"action": "lock"})] and got["orders"][0]["by"]
    assert nxt(e).json()["orders"] == []                                   # never given out twice
    assert done(e, oid, {}, key="wrong").status_code == 401
    assert done(e, oid, {"say": "Locked."}).status_code == 204 and done(e, oid, {"say": "x"}).status_code == 404
    assert look().json() == {"done": True, "status": 200, "answer": {"say": "Locked."}}
    assert look().status_code == 404                                       # read once
    assert [r["action"] for r in e.svc.audit.rows if r["action"].startswith("remote")] == ["remote.computer"]


def test_only_admins_and_only_the_list(e):  # noqa: F811
    nxt(e)
    assert order(e, user="u-it").status_code == 403
    assert e.client.post("/v1/remote/orders", json={"op": "sites"}).status_code == 401
    for op in ("shutdown", "file", "", "job/../x"):
        assert order(e, op).status_code == 422
    assert order(e, "build", {"what": "x" * 7000}).status_code == 413


def test_another_admin_does_not_see_the_answer():
    o = Orders()
    a = o.add("one", "sites", {})
    o.fetch()
    o.answer(a.id, 200, "secret")
    assert o.look(a.id, "two") is None and o.look(a.id, "one").answer == "secret"


def test_old_orders_are_not_done_later(monkeypatch):
    now = [0.0]
    o = Orders(clock=lambda: now[0])
    o.add("one", "computer", {"action": "lock"})
    now[0] = remote.WAIT_S + 1
    assert o.fetch()[0] == []
    for _ in range(remote.MAX_OPEN):
        assert o.add("one", "sites", {})
    assert o.add("one", "sites", {}) is None


def test_off_without_the_key():
    e = make_env()
    assert e.client.get("/v1/remote", headers=e.h("u-admin")).status_code == 404


@pytest.mark.parametrize("op", remote.OPS)
def test_the_names_are_the_same_in_the_model(op):
    remote.OrderBody(op=op)
