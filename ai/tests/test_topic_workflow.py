"""The topic workflow: two branches, a failure that passes, going on from a checkpoint, and nothing closed without an admin."""
import threading
from types import SimpleNamespace

import pytest
from atlas_ai.service.errors import ApiError
from atlas_ai.service.gaps import MemoryGapStore, gap_key
from atlas_ai.service.workflow import MAX_NODES, MemoryRunStore, Node, Run, TopicCheck, body, drive
from test_service_support import LEAVE_Q, env, make_env  # noqa: F401

Q = "Can I bring my dog to the office?"
YES = SimpleNamespace(refused=False, answer="Yes, on Fridays. [1]", sources=[{"title": "Office handbook"}])
NO = SimpleNamespace(refused=True, answer=None, sources=[])


class Gaps(MemoryGapStore):
    closed = 0

    def set_done(self, *a):
        self.closed += 1
        return super().set_done(*a)


def flow(ask, gaps=None, runs=None):
    gaps = gaps or Gaps()
    if not gaps.list("o"):
        gaps.add("o", Q, "u1")
    return TopicCheck(gaps, runs or MemoryRunStore(), ask, "o", sleep=lambda _s: None), gaps


def done(gaps):
    return gaps.list("o")[0].done


def test_answered_waits_for_an_admin_and_closes_nothing_by_itself():
    f, gaps = flow(lambda q: YES)
    run = f.check(gap_key(Q))
    assert (run.status, run.node) == ("waiting", "approve") and not done(gaps) and gaps.closed == 0
    assert body(run)["answer"].startswith("Yes") and body(run)["titles"] == ["Office handbook"]
    end = f.decide(run.id, True, "admin-1")
    assert end.status == "done" and end.state["result"] == "covered" and done(gaps) and gaps.closed == 1
    assert {"node": "approve", "outcome": "approved", "by": "admin-1"} in end.trace


def test_the_other_branch_not_answered():
    f, gaps = flow(lambda q: NO)
    run = f.check(gap_key(Q))
    assert run.status == "done" and run.state["result"] == "still_missing" and not done(gaps)
    assert [s["node"] for s in run.trace] == ["find", "ask"]


def test_an_answer_without_a_source_does_not_count():
    f, _ = flow(lambda q: SimpleNamespace(refused=False, answer="Dogs are nice.", sources=[]))
    assert f.check(gap_key(Q)).state["result"] == "still_missing"


def test_no_is_recorded_and_changes_nothing():
    f, gaps = flow(lambda q: YES)
    end = f.decide(f.check(gap_key(Q)).id, False, "admin-1")
    assert end.state["result"] == "rejected" and not done(gaps) and gaps.closed == 0
    assert any(s.get("outcome") == "rejected" and s["by"] == "admin-1" for s in end.trace)


def test_a_failure_that_passes_is_tried_again():
    calls = []

    def ask(q):
        calls.append(q)
        if len(calls) == 1:
            raise ConnectionError("gone")
        return YES
    f, _ = flow(ask)
    run = f.check(gap_key(Q))
    assert run.status == "waiting" and [(s["node"], s["outcome"]) for s in run.trace] == [("find", "ok"), ("ask", "error"), ("ask", "ok")]
    assert "gone" not in str(run.trace)          # the text of an error can hold anything


def test_goes_on_from_the_checkpoint_not_from_the_start():
    runs, broken = MemoryRunStore(), [True]

    def ask(q):
        if broken[0]:
            raise ValueError("a bug")
        return YES
    f, gaps = flow(ask, runs=runs)
    first = f.check(gap_key(Q))
    assert (first.status, first.node) == ("failed", "ask") and len(first.trace) == 2      # not transient: one try only
    broken[0] = False
    again = TopicCheck(gaps, runs, ask, "o").check(gap_key(Q))                            # like a new process
    assert again.id == first.id and again.status == "waiting"
    assert [s["node"] for s in again.trace].count("find") == 1                            # the finished step did not run again


def test_a_crash_between_doing_and_saving_does_it_only_once_in_effect():
    class Dies(MemoryRunStore):
        die = False

        def save(self, run):
            if self.die and run.status == "done":
                self.die = False
                raise KeyboardInterrupt      # the process is gone after set_done, before the checkpoint
            return super().save(run)
    runs = Dies()
    f, gaps = flow(lambda q: YES, runs=runs)
    run = f.check(gap_key(Q))
    runs.die = True
    with pytest.raises(KeyboardInterrupt):
        f.decide(run.id, True, "a")
    left = runs.get("o", run.id)
    assert (left.status, left.node) == ("running", "cover") and done(gaps)
    runs._rows[run.id].updated -= 1000       # nobody touched it for a while
    end = f.check(gap_key(Q))
    assert end.id == run.id and end.state["result"] == "covered" and done(gaps)


def test_a_second_click_does_nothing():
    f, gaps = flow(lambda q: YES)
    run = f.check(gap_key(Q))
    f.decide(run.id, True, "a")
    with pytest.raises(ApiError) as e:
        f.decide(run.id, True, "b")
    assert e.value.status == 409 and gaps.closed == 1


def test_two_admins_at_the_same_moment():
    f, gaps = flow(lambda q: YES)
    run, got, gate = f.check(gap_key(Q)), [], threading.Barrier(2)

    def go(yes):
        gate.wait()
        try:
            got.append(f.decide(run.id, yes, str(yes)).state["result"])
        except ApiError as e:
            got.append(e.status)
    ts = [threading.Thread(target=go, args=(y,)) for y in (True, False)]
    [t.start() for t in ts], [t.join() for t in ts]
    assert got.count(409) == 1 and gaps.closed <= 1


def test_checking_again_makes_the_old_answer_worthless():
    f, gaps = flow(lambda q: YES)
    old, new = f.check(gap_key(Q)), f.check(gap_key(Q))
    assert old.id != new.id
    with pytest.raises(ApiError):
        f.decide(old.id, True, "a")
    assert not done(gaps)


def test_no_text_stays_when_it_is_over():
    f, _ = flow(lambda q: YES)
    end = f.decide(f.check(gap_key(Q)).id, True, "a")
    assert "Fridays" not in str(end) and Q not in str(end)


def test_a_loop_in_the_graph_ends():
    runs, run = MemoryRunStore(), Run("o", "k", "a")
    runs.add(run)
    end = drive(run, {"a": Node(lambda s: {}, lambda s: "a")}, runs)
    assert end.status == "failed" and end.trace[-1]["error"] == "too_many_steps" and len(end.trace) == MAX_NODES + 1


# ---- through the API ----
def post(env, path, sub="u-admin", **json):
    return env.client.post(path, json=json or None, headers=env.h(sub))


def add(env, q):
    assert env.client.post("/v1/gaps", json={"question": q}, headers=env.h("u-eng")).status_code == 204
    return next(g["key"] for g in env.client.get("/v1/admin/gaps", headers=env.h("u-admin")).json() if g["question"] == q)


def test_over_http(env):
    key = add(env, LEAVE_Q)
    r = post(env, f"/v1/admin/gaps/{key}/check")
    b = r.json()
    assert r.status_code == 200 and b["status"] == "waiting" and b["answer"] and b["titles"]
    assert "search" in r.headers["server-timing"]
    d = post(env, f"/v1/admin/gaps/checks/{b['id']}/decision", covered=True)
    assert d.json()["result"] == "covered"
    assert env.client.get("/v1/admin/gaps", headers=env.h("u-admin")).json()[0]["done"] is True
    assert post(env, f"/v1/admin/gaps/checks/{b['id']}/decision", covered=True).status_code == 409


def test_only_an_admin_and_only_true_or_false(env):
    key = add(env, LEAVE_Q)
    b = post(env, f"/v1/admin/gaps/{key}/check").json()
    for sub in ("u-eng", "u-mgr"):
        assert post(env, f"/v1/admin/gaps/{key}/check", sub).status_code == 403
        assert post(env, f"/v1/admin/gaps/checks/{b['id']}/decision", sub, covered=True).status_code == 403
    assert post(env, f"/v1/admin/gaps/checks/{b['id']}/decision", covered="yes").status_code == 422
    assert post(env, "/v1/admin/gaps/checks/not-an-id/decision", covered=True).status_code == 422
    assert post(env, "/v1/admin/gaps/checks/00000000-0000-0000-0000-000000000000/decision", covered=True).status_code == 404


def test_deleting_the_topic_deletes_its_checks(env):
    key = add(env, LEAVE_Q)
    b = post(env, f"/v1/admin/gaps/{key}/check").json()
    env.client.delete(f"/v1/admin/gaps/{key}", headers=env.h("u-admin"))
    assert post(env, f"/v1/admin/gaps/checks/{b['id']}/decision", covered=True).status_code == 404
