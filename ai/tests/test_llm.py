import http.client
import json
import logging
import threading
import time

import pytest

from atlas_ai.llm import ExtractiveModel, FakeModel, GeminiModel, ModelError, Passage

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


def test_extractive_skips_empty_passages_and_refuses_when_none_left():
    ps = (Passage("a", "  ", "S1", 0.99), Passage("b", "real", "S2", 0.1))
    assert "real" in ExtractiveModel().generate("q", prompt_version="v", passages=ps).text
    with pytest.raises(ModelError):
        ExtractiveModel().generate("q", prompt_version="v", passages=(ps[0],))


def test_gemini_requests_json_mime_type():
    bodies = []

    def t(url, headers, body, timeout):
        bodies.append(json.loads(body))
        return 200, OK
    GeminiModel(transport=t, api_key=KEY, model_id="m").generate("q", prompt_version="v")
    assert bodies[0]["generationConfig"]["responseMimeType"] == "application/json"


@pytest.mark.parametrize("bad", ["a/b", "m?key=x", "m 1", "../x", "m#"])
def test_gemini_rejects_unsafe_model_id(bad):
    t = seq_transport([200])
    with pytest.raises(ModelError):
        GeminiModel(transport=t, api_key=KEY, model_id=bad).generate("q", prompt_version="v")
    assert not t.calls


@pytest.mark.parametrize("exc", [http.client.IncompleteRead(b"x"), ConnectionResetError(),
                                 ValueError("bad json"), http.client.RemoteDisconnected()])
def test_gemini_transport_errors_are_retried_then_model_error(exc):
    calls = []

    def t(url, headers, body, timeout):
        calls.append(1)
        raise exc
    sleeps = []
    m = GeminiModel(transport=t, sleep=sleeps.append, api_key=KEY, model_id="m")
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v")
    assert len(calls) == 3 and sleeps == [1.0, 2.0]


def test_gemini_transport_error_then_ok():
    state = {"n": 0}

    def t(url, headers, body, timeout):
        state["n"] += 1
        if state["n"] == 1:
            raise http.client.IncompleteRead(b"")
        return 200, OK
    r = GeminiModel(transport=t, sleep=lambda s: None, api_key=KEY,
                    model_id="m").generate("q", prompt_version="v")
    assert r.outcome == "retried_ok"


def test_gemini_slow_transport_is_cut_at_the_deadline():
    release = threading.Event()

    def t(url, headers, body, timeout):
        release.wait(5)
        return 200, OK
    m = GeminiModel(transport=t, api_key=KEY, model_id="m", timeout_s=30)
    t0 = time.monotonic()
    try:
        with pytest.raises(ModelError):
            m.generate("q", prompt_version="v", deadline=time.monotonic() + 0.2)
    finally:
        release.set()
    assert time.monotonic() - t0 < 1.0


def test_gemini_timeout_is_clamped_to_remaining_time():
    seen = []

    def t(url, headers, body, timeout):
        seen.append(timeout)
        return 200, OK
    GeminiModel(transport=t, api_key=KEY, model_id="m", timeout_s=15).generate(
        "q", prompt_version="v", deadline=time.monotonic() + 2)
    assert seen[0] <= 2.0


def test_gemini_backoff_never_sleeps_past_the_budget():
    sleeps = []
    m = GeminiModel(transport=seq_transport([503]), sleep=sleeps.append, api_key=KEY,
                    model_id="m", backoff_s=10.0)
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v", deadline=time.monotonic() + 1)
    assert sleeps == []


def test_gemini_expired_deadline_makes_no_call():
    t = seq_transport([200])
    with pytest.raises(ModelError):
        GeminiModel(transport=t, api_key=KEY, model_id="m").generate(
            "q", prompt_version="v", deadline=time.monotonic() - 1)
    assert not t.calls


def test_urllib_transport_closes_http_error_response(monkeypatch):
    import urllib.error
    import urllib.request

    from atlas_ai.llm import gemini
    closed = []

    class E(urllib.error.HTTPError):
        def close(self):
            closed.append(1)

    def boom(*a, **k):
        raise E("u", 500, "x", {}, None)
    monkeypatch.setattr(urllib.request, "urlopen", boom)
    assert gemini.urllib_transport("https://x", {}, b"", 1) == (500, {})
    assert closed == [1]


# ---- W5-X3: real GeminiModel behind a fake transport (no key, no network) ----
import atlas_ai.llm.gemini as gem_mod  # noqa: E402


def scripted(*steps):
    """Transport that plays steps in order: int status, dict (200 body), or an exception."""
    calls = []

    def t(url, headers, body, timeout):
        calls.append({"url": url, "headers": headers, "body": json.loads(body), "timeout": timeout})
        step = steps[min(len(calls) - 1, len(steps) - 1)]
        if isinstance(step, BaseException):
            raise step
        if isinstance(step, dict):
            return 200, step
        return step, {"error": {"message": "RAW-PROVIDER-BODY secret detail"}}
    t.calls = calls
    return t


def model(t, **kw):
    kw.setdefault("sleep", lambda s: None)
    return GeminiModel(transport=t, api_key=KEY, model_id="m-test", **kw)


def test_request_has_temperature_zero_and_output_cap():
    t = scripted(OK)
    model(t, max_output_tokens=64).generate("q", prompt_version="v1")
    cfg = t.calls[0]["body"]["generationConfig"]
    assert cfg["temperature"] == 0 and cfg["maxOutputTokens"] == 64


def test_success_captures_usage_latency_cost():
    r = model(scripted(OK)).generate("q", prompt_version="v1")
    assert (r.tokens_in, r.tokens_out, r.outcome) == (10, 3, "ok")
    assert r.cost_usd > 0 and r.latency_ms >= 0 and r.model == "m-test"


def test_429_then_success_backs_off_and_marks_retried():
    sleeps = []
    t = scripted(429, OK)
    r = model(t, sleep=sleeps.append, backoff_s=2.0).generate("q", prompt_version="v1")
    assert r.outcome == "retried_ok" and r.meta["retries"] == 1
    assert sleeps == [2.0] and len(t.calls) == 2


def test_500_exhaustion_is_a_clean_error_without_provider_body():
    t = scripted(500)
    with pytest.raises(ModelError) as ei:
        model(t, retries=2).generate("q", prompt_version="v1")
    assert len(t.calls) == 3 and ei.value.status == 500
    text = str(ei.value) + repr(ei.value)
    assert "RAW-PROVIDER-BODY" not in text and KEY not in text


def test_per_call_timeout_is_a_clean_error_and_not_retried():
    n = {"i": 0}

    def t(url, headers, body, timeout):
        n["i"] += 1
        time.sleep(0.3)
        return 200, OK
    with pytest.raises(ModelError, match="deadline") as ei:
        model(t, timeout_s=0.05, retries=2).generate("q", prompt_version="v1")
    assert n["i"] == 1 and KEY not in str(ei.value)


def test_timeouts_count_toward_the_circuit_only_when_per_call_limit_hits():
    def t(url, headers, body, timeout):
        time.sleep(0.2)
        return 200, OK
    m = model(t, timeout_s=0.02, breaker_failures=2)
    # our own call deadline is excluded from provider health (reason "deadline"): stays closed
    for _ in range(3):
        with pytest.raises(ModelError):
            m.generate("q", prompt_version="v1")
    assert not m.circuit_open


def test_circuit_opens_after_n_failures_then_fails_fast():
    now = [0.0]
    t = scripted(503)
    m = model(t, retries=0, breaker_failures=3, breaker_cooldown_s=30, clock=lambda: now[0])
    for _ in range(3):
        with pytest.raises(ModelError, match="gemini failed"):
            m.generate("q", prompt_version="v1")
    assert m.circuit_open and len(t.calls) == 3
    with pytest.raises(ModelError, match="circuit open"):
        m.generate("q", prompt_version="v1")
    assert len(t.calls) == 3  # no call was made


def test_circuit_half_open_after_cooldown_and_closes_on_success():
    now = [0.0]
    t = scripted(503, 503, OK)
    m = model(t, retries=0, breaker_failures=2, breaker_cooldown_s=10, clock=lambda: now[0])
    for _ in range(2):
        with pytest.raises(ModelError):
            m.generate("q", prompt_version="v1")
    now[0] = 11.0
    assert m.generate("q", prompt_version="v1").text == "hi"
    assert not m.circuit_open
    assert m.generate("q", prompt_version="v1").text == "hi"


def test_success_resets_the_consecutive_failure_count():
    t = scripted(503, OK, 503, OK, 503)
    m = model(t, retries=0, breaker_failures=2)
    for expect_ok in (False, True, False, True, False):
        if expect_ok:
            m.generate("q", prompt_version="v1")
        else:
            with pytest.raises(ModelError, match="gemini failed"):
                m.generate("q", prompt_version="v1")
    assert not m.circuit_open


def test_caller_4xx_does_not_open_the_circuit():
    m = model(scripted(400), breaker_failures=1)
    for _ in range(3):
        with pytest.raises(ModelError, match="http 400"):
            m.generate("q", prompt_version="v1")
    assert not m.circuit_open


@pytest.mark.parametrize("exc", [json.JSONDecodeError("bad", "x", 0), ValueError("boom")])
def test_malformed_json_reply_from_transport_is_retried_then_clean_error(exc):
    t = scripted(exc)
    with pytest.raises(ModelError) as ei:
        model(t, retries=1).generate("q", prompt_version="v1")
    assert len(t.calls) == 2 and "boom" not in str(ei.value)


@pytest.mark.parametrize("body", [{}, {"candidates": []},
                                  {"candidates": [{"content": {"parts": [{"text": 5}]}}]}])
def test_reply_without_text_is_a_bad_reply_error(body):
    with pytest.raises(ModelError, match="no text"):
        model(scripted(body)).generate("q", prompt_version="v1")


def test_non_json_text_is_returned_as_is_for_the_agent_contract_check():
    body = {"candidates": [{"content": {"parts": [{"text": "not json {"}]}}]}
    assert model(scripted(body)).generate("q", prompt_version="v1").text == "not json {"


def test_key_never_in_logs_or_exceptions(caplog):
    caplog.set_level(logging.DEBUG)
    errors = []
    for steps in ([OK], [503], [400], [OSError(f"conn to {KEY}?")], [ValueError("x")]):
        try:
            model(scripted(*steps), retries=1).generate("secret-prompt-text", prompt_version="v1")
        except ModelError as e:
            errors.append(str(e) + repr(e) + repr(e.__cause__))
    assert errors
    blob = caplog.text + "\n".join(errors)
    assert KEY not in blob and "secret-prompt-text" not in blob and "RAW-PROVIDER-BODY" not in blob


def test_key_only_in_header_not_url_or_body():
    t = scripted(OK)
    model(t).generate("q", prompt_version="v1")
    c = t.calls[0]
    assert KEY not in c["url"] and KEY not in json.dumps(c["body"])
    assert c["headers"]["x-goog-api-key"] == KEY


def test_from_env_none_without_key_and_built_with_it():
    assert GeminiModel.from_env({}) is None
    m = GeminiModel.from_env({"GEMINI_API_KEY": KEY, "GEMINI_MODEL": "gm-1",
                              "GEMINI_MAX_OUTPUT_TOKENS": "100", "GEMINI_BREAKER_FAILURES": "7"})
    assert m.name == "gm-1" and m._max_out == 100 and m._br_n == 7
    assert GeminiModel.from_env({"GEMINI_API_KEY": KEY}).name == gem_mod.DEFAULT_MODEL


@pytest.mark.parametrize("pasted", [f" {KEY}", f"{KEY}\n", f'"{KEY}"', f" '{KEY}' \r\n"])
def test_a_key_copied_with_spaces_or_quotes_is_sent_clean(pasted):
    assert GeminiModel.from_env({"GEMINI_API_KEY": pasted})._key == KEY
    assert GeminiModel.from_env({"GEMINI_API_KEY": ' "" '}) is None


def test_from_env_bad_number_error_does_not_echo_value():
    with pytest.raises(ModelError) as ei:
        GeminiModel.from_env({"GEMINI_API_KEY": KEY, "GEMINI_TIMEOUT_S": "abc" + KEY})
    assert KEY not in str(ei.value)


@pytest.mark.parametrize("status", [401, 403])
def test_gemini_remembers_a_refused_key_until_a_call_works(status):
    m, t, _ = gem([status, 200])
    assert m.key_rejected is False
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v1")
    assert m.key_rejected is True and len(t.calls) == 1          # no retry on 401/403
    m.generate("q", prompt_version="v1")
    assert m.key_rejected is False


def test_a_429_does_not_mark_the_key_as_refused():
    m, _, _ = gem([429, 429, 429])
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v1")
    assert m.key_rejected is False
