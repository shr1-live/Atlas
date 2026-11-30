import json
import logging

import pytest

from atlas_ai.llm import (ExtractiveModel, FakeModel, FallbackModel, GeminiModel, ModelError,
                          Passage)

OK = {"candidates": [{"content": {"parts": [{"text": "hi"}]}}],
      "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 3}}
KEY = "test-key-not-real"


def seq_transport(statuses):
    calls = []

    def t(url, headers, body, timeout):
        calls.append((url, headers, timeout))
        s = statuses[min(len(calls) - 1, len(statuses) - 1)]
        return s, (OK if s == 200 else {})
    t.calls = calls
    return t


def gem(statuses, **kw):
    t = seq_transport(statuses)
    sleeps = []
    return GeminiModel(transport=t, sleep=sleeps.append, api_key=KEY, model_id="m-test", **kw), t, sleeps


def test_fake_model_scripted_and_exhausted():
    m = FakeModel(["a", "b"])
    assert m.generate("x", prompt_version="v1").text == "a"
    assert m.generate("x", prompt_version="v1").text == "b"
    with pytest.raises(ModelError):
        m.generate("x", prompt_version="v1")


def test_fake_model_raises_scripted_exception():
    with pytest.raises(ModelError):
        FakeModel([ModelError("boom")]).generate("x", prompt_version="v1")


def test_extractive_picks_best_passage_with_source():
    ps = (Passage("a", "low", "S1", 0.1), Passage("b", "best text", "S2", 0.9))
    r = ExtractiveModel().generate("q", prompt_version="v1", passages=ps)
    assert "best text" in r.text and "S2" in r.text and r.cost_usd == 0


def test_gemini_ok_reports_tokens_and_cost():
    m, t, _ = gem([200])
    r = m.generate("q", prompt_version="v1")
    assert (r.text, r.tokens_in, r.tokens_out, r.outcome) == ("hi", 10, 3, "ok")
    assert r.cost_usd > 0 and t.calls[0][2] == 15.0
    assert "m-test" in t.calls[0][0]


def test_gemini_retries_429_then_ok_with_backoff():
    m, t, sleeps = gem([429, 503, 200])
    r = m.generate("q", prompt_version="v1")
    assert r.outcome == "retried_ok" and len(t.calls) == 3 and sleeps == [1.0, 2.0]


def test_gemini_gives_up_after_two_retries():
    m, t, _ = gem([500])
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v1")
    assert len(t.calls) == 3 and e.value.status == 500


@pytest.mark.parametrize("status", [400, 401, 404])
def test_gemini_no_retry_on_other_4xx(status):
    m, t, _ = gem([status])
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v1")
    assert len(t.calls) == 1


def test_gemini_missing_key_fails_without_call(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    t = seq_transport([200])
    with pytest.raises(ModelError):
        GeminiModel(transport=t, model_id="m").generate("q", prompt_version="v1")
    assert not t.calls


def test_gemini_failure_falls_back_to_extractive():
    m, _, _ = gem([429])
    ps = (Passage("p1", "policy text", "Doc A", 0.8),)
    r = FallbackModel(m).generate("q", prompt_version="v1", passages=ps)
    assert r.model == "extractive" and "Doc A" in r.text and r.meta["fallback_from"] == "m-test"


def test_call_log_has_metadata_and_never_prompt_or_key(caplog):
    m, _, _ = gem([200])
    with caplog.at_level(logging.INFO, logger="atlas_ai.llm"):
        m.generate("SECRET-PROMPT-TEXT", prompt_version="v7")
    line = caplog.records[0].getMessage()
    for part in ("model=m-test", "prompt_version=v7", "tokens_in=10", "tokens_out=3",
                 "latency_ms=", "cost_usd=", "outcome=ok"):
        assert part in line
    assert "SECRET-PROMPT-TEXT" not in line and KEY not in line
    assert "text" not in caplog.records[0].model_call
    json.dumps(caplog.records[0].model_call)
