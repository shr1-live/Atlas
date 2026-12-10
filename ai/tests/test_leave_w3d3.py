"""W3 D3 closing tests (A-021, A-022): one log line per node, retries shown in the trace, the
reason never reaching a prompt, a Core call or a log line. Fakes only: no network, no database."""
import json
import logging

from test_leave_workflow import FakeCore, form, wf

from atlas_ai.leave import CoreTransientError
from atlas_ai.llm import FakeModel


def node_lines(caplog):
    return [r.getMessage() for r in caplog.records if r.name == "atlas_ai.leave"]


def test_one_log_line_per_node_with_fixed_words(caplog):
    with caplog.at_level(logging.INFO):
        r = wf(FakeModel([form()]), FakeCore()).run("w1", "x")
    assert r["status"] == "done"
    assert node_lines(caplog) == [
        "leave_node node=parse run=1 outcome=ok",
        "leave_node node=validate run=2 outcome=ok",
        "leave_node node=check_balance run=3 outcome=ok",
        "leave_node node=propose run=4 outcome=ok"]


def test_stop_reasons_are_logged_as_the_node_outcome(caplog):
    with caplog.at_level(logging.INFO):
        wf(FakeModel([form(start_date=None, end_date=None)]), FakeCore()).run("w2", "x")
        wf(FakeModel([form(start_date="2026-01-01", end_date="2026-01-02")]), FakeCore()).run("w3", "x")
    lines = node_lines(caplog)
    assert "leave_node node=validate run=2 outcome=dates_missing" in lines
    assert "leave_node node=validate run=2 outcome=in_the_past" in lines


def test_retry_is_in_the_trace_and_the_log_then_the_node_succeeds(caplog):
    core = FakeCore(fail={"get_balance": [CoreTransientError(), CoreTransientError()]})
    with caplog.at_level(logging.INFO):
        r = wf(FakeModel([form()]), core).run("w4", "x")
    assert r["status"] == "done"
    retries = [t for t in r["trace"] if t["outcome"] == "core_retry"]
    assert [(t["node"], t["call"], t["attempt"]) for t in retries] == [
        ("check_balance", "balance", 1), ("check_balance", "balance", 2)]
    # the retries come before the node that finally succeeded
    i = r["trace"].index(retries[-1])
    assert r["trace"][i + 1] == {"node": "check_balance", "run": 3, "outcome": "ok"}
    assert "leave_node node=check_balance run=3 outcome=core_retry call=balance attempt=1" in node_lines(caplog)


def test_failed_run_trace_ends_with_the_named_error():
    core = FakeCore(fail={"get_balance": [CoreTransientError()] * 3})
    r = wf(FakeModel([form()]), core).run("w5", "x")
    assert r["status"] == "error"
    assert r["trace"][-1] == {"node": "check_balance", "run": 3, "outcome": "core_unavailable"}
    assert sum(t["outcome"] == "core_retry" for t in r["trace"]) == 2


def test_reason_never_reaches_a_prompt_a_core_call_or_a_log_line(caplog):
    secret = "SECRETREASON jo.doe@example.com"
    prompts, core_args = [], []

    class Spy(FakeModel):
        def generate(self, prompt, **kw):
            prompts.append(prompt)
            return super().generate(prompt, **kw)

    class SpyCore(FakeCore):
        def get_balance(self, year=None):
            core_args.append(("balance", year))
            return super().get_balance(year)

        def get_working_days(self, s, e, h):
            core_args.append(("wd", s, e, h))
            return super().get_working_days(s, e, h)

        def get_calendar(self, s, e):
            core_args.append(("cal", s, e))
            return super().get_calendar(s, e)

    # round 1 gives a reason but no dates; round 2 completes. The 2nd prompt must not hold the reason.
    model = Spy([form(start_date=None, end_date=None, reason=secret), form(reason=secret)])
    w = wf(model, SpyCore())
    with caplog.at_level(logging.DEBUG):
        w.run("w6", "I need leave")
        r = w.run("w6", "12 to 14 January")
    assert r["status"] == "done" and r["proposal"]["reason"]  # the reason is kept for the form
    assert len(prompts) == 2
    assert all("SECRETREASON" not in p and "jo.doe" not in p for p in prompts)
    assert "SECRETREASON" not in json.dumps(core_args)
    logged = " ".join(rec.getMessage() for rec in caplog.records)
    assert "SECRETREASON" not in logged and "jo.doe" not in logged
