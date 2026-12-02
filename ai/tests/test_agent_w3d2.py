"""W3 D2 gaps: one log line per agent step, model fields in the trace, limits from environment.
Fakes only: no network, no key."""
import json
import logging
from dataclasses import asdict

import pytest

from atlas_ai.agent import AgentConfig, IntentAgent, agent_config_from_env
from atlas_ai.llm import FakeModel, ModelResult, Passage

from test_agent import P1, Q, Tools, answer, intent


def step_lines(caplog):
    return [r.getMessage() for r in caplog.records if r.name == "atlas_ai.agent"]


# ---- (1) per-step logging ----
def test_agent_logs_one_structured_line_per_step_with_stop_reason(caplog):
    with caplog.at_level(logging.INFO):
        r = IntentAgent(FakeModel([intent(), answer()]), Tools()).run(Q)
    lines = step_lines(caplog)
    assert r.stop_reason == "answered" and len(lines) == 2
    assert lines[0] == ("agent_step step=1 action=both tools=search_documents,check_leave_balance "
                        "outcome=ok")
    assert lines[1] == "agent_step step=2 action=answer tools=none outcome=ok stop_reason=answered"


def test_step_log_never_contains_question_passages_reasons_or_pii(caplog):
    secret_q = "my mail is jo.doe@example.com and EMP-12345678 see SECRETQUESTION"
    t = Tools(passages=(Passage("p1", "SECRETPASSAGE carries over.", "SECRETSOURCE", 0.9),))
    script = [intent(q="SECRETQUERY", reason="SECRETREASON jo.doe@example.com"), answer()]
    with caplog.at_level(logging.INFO):
        IntentAgent(FakeModel(script), t).run(secret_q)
    logged = " ".join(r.getMessage() + json.dumps(getattr(r, "agent_step", {}))
                      for r in caplog.records if r.name == "atlas_ai.agent")
    assert "agent_step" in logged
    for bad in ("SECRET", "jo.doe", "example.com", "12345678"):
        assert bad not in logged


def test_step_log_reports_tool_error_and_step_limit_stop_reasons(caplog):
    with caplog.at_level(logging.INFO):
        r = IntentAgent(FakeModel([intent()]), Tools(boom=True)).run(Q)
    assert r.stop_reason == "tool_error"
    assert step_lines(caplog) == ["agent_step step=1 action=both tools=search_documents "
                                  "outcome=tool_error stop_reason=tool_error"]
    caplog.clear()
    with caplog.at_level(logging.INFO):
        r = IntentAgent(FakeModel([intent()], repeat_last=True), Tools(),
                        AgentConfig(max_steps=2)).run(Q)
    lines = step_lines(caplog)
    assert r.stop_reason == "step_limit" and len(lines) == 2
    assert "stop_reason" not in lines[0] and lines[1].endswith("stop_reason=step_limit")


def test_step_log_for_model_failure_fallback(caplog):
    from atlas_ai.llm import ModelError
    with caplog.at_level(logging.INFO):
        r = IntentAgent(FakeModel([ModelError("down")]), Tools()).run(Q)
    assert r.stop_reason == "answered"
    assert step_lines(caplog) == ["agent_step step=1 action=model_error tools=search_documents "
                                  "outcome=extractive stop_reason=answered"]


# ---- (2) model fields in the trace, joined by step ----
class MeteredModel:
    name = "metered"

    def __init__(self, script):
        self._s, self.n = list(script), 0

    def generate(self, prompt, *, prompt_version, passages=(), deadline=None):
        self.n += 1
        from atlas_ai.llm.base import log_call
        res = ModelResult(self._s.pop(0), "metered", prompt_version, 100 * self.n, 7 * self.n,
                          12.5 * self.n, 0.001 * self.n, "ok")
        log_call(res)
        return res


def test_trace_records_carry_model_fields_of_their_step():
    r = IntentAgent(MeteredModel([intent(), answer()]), Tools()).run(Q)
    by_step = {}
    for t in r.trace:
        by_step.setdefault(t.step, []).append(t)
    assert [t.model for t in by_step[1]] == ["metered", "metered"]  # both tool records of step 1
    s1, s2 = by_step[1][0], by_step[2][0]
    assert (s1.prompt_version, s1.tokens_in, s1.tokens_out, s1.latency_ms, s1.cost_usd) == \
        ("intent-agent-v1", 100, 7, 12.5, 0.001)
    assert (s2.tokens_in, s2.tokens_out, s2.latency_ms, s2.cost_usd) == (200, 14, 25.0, 0.002)


def test_trace_json_keeps_the_old_keys_and_adds_model_keys():
    r = IntentAgent(FakeModel([intent(), answer()]), Tools()).run(Q)
    d = asdict(r.trace[0])
    json.dumps(d)
    for old in ("step", "tool", "arguments", "result_size", "reason", "note"):
        assert old in d
    for new in ("model", "prompt_version", "tokens_in", "tokens_out", "latency_ms", "cost_usd"):
        assert new in d
    assert d["model"] == "fake" and d["cost_usd"] == 0.0


def test_model_call_log_lines_carry_the_step_number(caplog):
    with caplog.at_level(logging.INFO):
        IntentAgent(FakeModel([intent(), answer()]), Tools()).run(Q)
    calls = [r for r in caplog.records if r.name == "atlas_ai.llm"]
    assert [c.model_call["step"] for c in calls] == [1, 2]
    assert [c.getMessage().endswith(f"step={i}") for i, c in enumerate(calls, 1)] == [True, True]


def test_model_failure_log_line_carries_the_step_number(caplog):
    from atlas_ai.llm import ModelError
    with caplog.at_level(logging.INFO):
        IntentAgent(FakeModel([intent(), ModelError("down")]), Tools()).run(Q)
    fails = [r for r in caplog.records if r.name == "atlas_ai.llm" and "error:" in r.getMessage()]
    assert fails and fails[0].model_call["step"] == 2


def test_model_call_outside_an_agent_has_no_step(caplog):
    with caplog.at_level(logging.INFO):
        FakeModel(["x"]).generate("p", prompt_version="v")
    assert "step" not in caplog.records[0].model_call
    assert "step=" not in caplog.records[0].getMessage()


# ---- (3) limits from environment ----
def test_defaults_when_env_is_empty():
    c = agent_config_from_env({})
    assert (c.max_steps, c.max_seconds) == (6, 30.0)


def test_env_sets_both_limits():
    c = agent_config_from_env({"ATLAS_AGENT_MAX_STEPS": "3", "ATLAS_AGENT_TIME_LIMIT_S": " 45 "})
    assert (c.max_steps, c.max_seconds) == (3, 45.0)


@pytest.mark.parametrize("bad", ["0", "-1", "21", "abc", "2.5", "1e1", "", "999999999", "0663"])
def test_bad_steps_fall_back_to_default_with_a_warning(bad, caplog):
    with caplog.at_level(logging.WARNING, logger="atlas_ai.agent"):
        c = agent_config_from_env({"ATLAS_AGENT_MAX_STEPS": bad})
    assert c.max_steps == 6
    if bad.strip():
        msgs = [r.getMessage() for r in caplog.records]
        assert len(msgs) == 1 and "ATLAS_AGENT_MAX_STEPS" in msgs[0]


@pytest.mark.parametrize("bad", ["0", "301", "-5", "fast", "30.5"])
def test_bad_time_limit_falls_back_to_default_with_a_warning(bad, caplog):
    with caplog.at_level(logging.WARNING, logger="atlas_ai.agent"):
        c = agent_config_from_env({"ATLAS_AGENT_TIME_LIMIT_S": bad})
    assert c.max_seconds == 30.0
    assert any("ATLAS_AGENT_TIME_LIMIT_S" in r.getMessage() for r in caplog.records)


def test_bounds_are_inclusive():
    c = agent_config_from_env({"ATLAS_AGENT_MAX_STEPS": "20", "ATLAS_AGENT_TIME_LIMIT_S": "1"})
    assert (c.max_steps, c.max_seconds) == (20, 1.0)
    c = agent_config_from_env({"ATLAS_AGENT_MAX_STEPS": "1", "ATLAS_AGENT_TIME_LIMIT_S": "300"})
    assert (c.max_steps, c.max_seconds) == (1, 300.0)


def test_env_config_drives_the_step_limit_and_reads_os_environ(monkeypatch):
    monkeypatch.setenv("ATLAS_AGENT_MAX_STEPS", "2")
    cfg = agent_config_from_env()
    r = IntentAgent(FakeModel([intent()], repeat_last=True), Tools(), cfg).run(Q)
    assert r.stop_reason == "step_limit" and r.steps_used == 2


def test_bad_value_text_is_not_written_to_the_log(caplog):
    with caplog.at_level(logging.WARNING, logger="atlas_ai.agent"):
        agent_config_from_env({"ATLAS_AGENT_MAX_STEPS": "SECRETVALUE"})
    assert caplog.records and "SECRETVALUE" not in caplog.text
