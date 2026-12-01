"""Leave workflow resilience (E2): crash at every save point, retry limits, idempotency key
reuse with a different body, an expired token in the middle of a run. Fakes and a local fake Core only."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from threading import Thread

import pytest

from atlas_ai.leave import (CorePermanentError, CoreTransientError, HttpCoreClient, JsonFileStore,
                            LeaveConfig, LeaveWorkflow, MemoryStore)
from atlas_ai.llm import FakeModel

from test_leave_workflow import TODAY, Crash, CrashingStore, FakeCore, form, wf


# ---- checkpoint resume: crash after ANY save ------------------------------------------------
def _total_saves():
    store = CrashingStore(crash_on=10_000)
    wf(FakeModel([form()]), FakeCore(), store).run("k", "x")
    return store.n


def test_crash_after_every_save_point_resumes_without_repeating_finished_work():
    total = _total_saves()
    assert total >= 7  # start + 4 nodes + 3 cached Core calls
    for n in range(1, total + 1):
        core, model = FakeCore(), FakeModel([form()])
        store = CrashingStore(crash_on=n)
        with pytest.raises(Crash):
            wf(model, core, store).run("kc", "x")
        r = wf(model, core, store).run("kc", "x")  # a new process, same store
        assert r["status"] == "done", n
        assert model.calls == 1, n
        assert all(v == 1 for v in core.calls.values()), (n, core.calls)
        assert r["proposal"]["working_days"] == 3


def test_resume_after_crash_gives_same_proposal_as_an_uninterrupted_run():
    clean = wf(FakeModel([form()]), FakeCore()).run("a", "x")["proposal"]
    store = CrashingStore(crash_on=5)
    with pytest.raises(Crash):
        wf(FakeModel([form()]), FakeCore(), store).run("b", "x")
    assert wf(FakeModel([]), FakeCore(), store).run("b", "x")["proposal"] == clean


def test_resume_from_a_json_file_checkpoint_in_a_fresh_store_object(tmp_path):
    core, model = FakeCore(fail={"get_calendar": [CoreTransientError()] * 3}), FakeModel([form()])
    r = wf(model, core, JsonFileStore(tmp_path)).run("kj", "x")
    assert r["status"] == "error" and r["next"] == "check_balance"
    r2 = wf(FakeModel([]), core, JsonFileStore(tmp_path)).run("kj", "x")  # new store object, empty model script
    assert r2["status"] == "done"
    assert core.calls["get_working_days"] == 1 and core.calls["get_balance"] == 1


def test_node_runs_are_counted_across_a_resume():
    core = FakeCore(fail={"get_balance": [CoreTransientError()] * 3})
    w = wf(FakeModel([form()]), core, max_node_runs=4)
    assert w.run("kn", "x")["status"] == "error"  # parse, validate, check_balance = 3 runs
    r = w.run("kn", "x")                           # check_balance = 4, propose would be 5
    assert r["status"] == "refused" and r["refusal"]["code"] == "node_limit"
    assert r["node_runs"] == 4


# ---- retry limits ---------------------------------------------------------------------------
@pytest.mark.parametrize("retries", [0, 1, 2, 5])
def test_core_try_count_is_retries_plus_one_with_doubling_backoff(retries):
    core = FakeCore(fail={"get_working_days": [CoreTransientError()] * 50})
    w = wf(FakeModel([form()]), core, core_retries=retries, backoff_seconds=0.5, max_seconds=1e9)
    r = w.run("kr", "x")
    assert r["status"] == "error" and r["error"]["code"] == "core_unavailable"
    assert core.calls["get_working_days"] == retries + 1
    assert w.sleeps == [0.5 * 2 ** i for i in range(retries)]
    assert f"{retries + 1} tries" in r["error"]["message"]
    assert core.calls["get_balance"] == 0  # nothing after the failed call ran


def test_each_core_call_has_its_own_retry_budget():
    core = FakeCore(fail={"get_working_days": [CoreTransientError()] * 2,
                          "get_balance": [CoreTransientError()] * 2,
                          "get_calendar": [CoreTransientError()] * 2})
    r = wf(FakeModel([form()]), core).run("kb", "x")
    assert r["status"] == "done"
    assert core.calls == {"get_working_days": 3, "get_balance": 3, "get_calendar": 3}


def test_permanent_error_is_not_retried_and_does_not_sleep():
    core = FakeCore(fail={"get_calendar": [CorePermanentError()]})
    w = wf(FakeModel([form()]), core)
    r = w.run("kp", "x")
    assert r["error"]["code"] == "core_refused" and core.calls["get_calendar"] == 1
    assert w.sleeps == []


def test_retries_stop_at_the_deadline_even_when_tries_are_left():
    now = [0.0]
    core = FakeCore(fail={"get_working_days": [CoreTransientError()] * 50})
    sleeps = []

    def sleep(d):
        sleeps.append(d)
        now[0] += d

    w = LeaveWorkflow(FakeModel([form()]), core, MemoryStore(),
                      config=LeaveConfig(core_retries=10, backoff_seconds=1.0, max_seconds=5.0),
                      today=lambda: TODAY, clock=lambda: now[0], sleep=sleep)
    r = w.run("kd", "x")
    assert r["status"] == "error" and r["error"]["code"] == "deadline"
    assert sum(sleeps) < 5.0 and core.calls["get_working_days"] < 11


def test_expired_deadline_makes_no_core_call():
    core = FakeCore()
    w = LeaveWorkflow(FakeModel([form()]), core, MemoryStore(), config=LeaveConfig(max_seconds=0.0),
                      today=lambda: TODAY, clock=lambda: 100.0, sleep=lambda d: None)
    r = w.run("ke", "x")
    assert r["error"]["code"] == "deadline" and sum(core.calls.values()) == 0


# ---- idempotency key reuse ------------------------------------------------------------------
def test_done_key_with_a_different_body_returns_the_first_result_and_calls_nothing():
    core, model = FakeCore(), FakeModel([form()])
    w = wf(model, core)
    first = w.run("same", "3 days from 12 January")
    calls = dict(core.calls)
    again = w.run("same", "sick leave from 20 February to 25 February please")
    assert again["proposal"] == first["proposal"] and again["texts"] == first["texts"]
    assert model.calls == 1 and core.calls == calls


def test_refused_key_with_a_different_body_stays_refused():
    model = FakeModel([form(start_date="2026-01-01", end_date="2026-01-02")])
    w = wf(model, FakeCore())
    assert w.run("rf", "x")["refusal"]["code"] == "in_the_past"
    r = w.run("rf", "annual leave 2026-02-02 to 2026-02-03")
    assert r["status"] == "refused" and model.calls == 1


def test_different_keys_do_not_share_state():
    model = FakeModel([form(), form(start_date="2026-03-02", end_date="2026-03-03")])
    w = wf(model, FakeCore())
    a, b = w.run("k-a", "x"), w.run("k-b", "y")
    assert a["proposal"]["start_date"] == "2026-01-12" and b["proposal"]["start_date"] == "2026-03-02"
    assert model.calls == 2


@pytest.mark.parametrize("key", ["", "   ", None, 5, b"k"])
def test_bad_keys_are_refused_before_any_work(key):
    model = FakeModel([form()])
    with pytest.raises(ValueError):
        wf(model, FakeCore()).run(key, "x")
    assert model.calls == 0


def test_body_is_cut_to_500_characters_before_it_is_stored():
    r = wf(FakeModel([form()]), FakeCore()).run("kl", "a" * 5000)
    assert len(r["texts"][0]) == 500


def test_non_string_body_becomes_empty_text():
    r = wf(FakeModel([form()]), FakeCore()).run("ks", {"text": "x"})
    assert r["texts"] == [""]


def test_error_key_resumes_even_when_the_body_differs():
    core = FakeCore(fail={"get_balance": [CoreTransientError()] * 3})
    model = FakeModel([form()])
    w = wf(model, core)
    assert w.run("ke2", "first body")["status"] == "error"
    r = w.run("ke2", "a completely different body")
    assert r["status"] == "done" and r["texts"] == ["first body"] and model.calls == 1


# ---- expired token in the middle of a run ---------------------------------------------------
class _H(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?")[0]
        self.server.seen.append((path, self.headers.get("Authorization")))
        q = self.server.replies[path]
        status, payload = q.pop(0) if len(q) > 1 else q[0]
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture
def core_srv():
    srv = HTTPServer(("127.0.0.1", 0), _H)
    srv.seen = []
    srv.replies = {
        "/api/v1/leave/working-days": [(200, {"working_days": 3})],
        "/api/v1/leave/balance": [(200, [{"leave_type": "annual", "available_days": 10},
                                         {"leave_type": "sick", "available_days": 5}])],
        "/api/v1/team/calendar": [(200, {"entries": []})],
    }
    t = Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv
    srv.shutdown()
    srv.server_close()
    t.join()


def _client(srv, token):
    return HttpCoreClient(f"http://127.0.0.1:{srv.server_port}/api/v1", token)


def _no_sleep(d):
    pytest.fail("a 401 must not be retried")


def test_token_expires_between_core_calls_stops_cleanly_without_retry_and_resumes_with_a_fresh_token(core_srv):
    core_srv.replies["/api/v1/leave/balance"] = [
        (401, {"error": "expired"}), (200, [{"leave_type": "annual", "available_days": 10}])]
    store, model = MemoryStore(), FakeModel([form()])
    w1 = LeaveWorkflow(model, _client(core_srv, "old-token"), store, today=lambda: TODAY, sleep=_no_sleep)
    r = w1.run("kt", "x")
    assert r["status"] == "error" and r["error"]["code"] == "core_refused"
    assert [p for p, _ in core_srv.seen].count("/api/v1/leave/balance") == 1  # not retried
    assert "old-token" not in json.dumps(r)                                     # the token is never stored
    w2 = LeaveWorkflow(FakeModel([]), _client(core_srv, "new-token"), store, today=lambda: TODAY)
    r2 = w2.run("kt", "x")
    assert r2["status"] == "done" and model.calls == 1
    seen = core_srv.seen
    assert [a for p, a in seen if p.endswith("working-days")] == ["Bearer old-token"]  # not asked again
    assert [a for p, a in seen if p.endswith("balance")] == ["Bearer old-token", "Bearer new-token"]
    assert [a for p, a in seen if p.endswith("calendar")] == ["Bearer new-token"]


def test_token_expired_on_the_first_core_call_saves_the_parsed_form(core_srv):
    core_srv.replies["/api/v1/leave/working-days"] = [(401, {})]
    store = MemoryStore()
    r = LeaveWorkflow(FakeModel([form()]), _client(core_srv, "t"), store, today=lambda: TODAY).run("kt2", "x")
    assert r["status"] == "error" and r["form"]["leave_type"] == "annual" and r["next"] == "check_balance"
    assert store.load("kt2")["status"] == "error"


def test_server_error_then_recovery_inside_one_run_uses_the_same_token(core_srv):
    core_srv.replies["/api/v1/leave/balance"] = [
        (503, {}), (200, [{"leave_type": "annual", "available_days": 9}])]
    w = LeaveWorkflow(FakeModel([form()]), _client(core_srv, "t1"), MemoryStore(), today=lambda: TODAY,
                      sleep=lambda d: None)
    assert w.run("kt3", "x")["status"] == "done"
    assert {a for _, a in core_srv.seen} == {"Bearer t1"}
