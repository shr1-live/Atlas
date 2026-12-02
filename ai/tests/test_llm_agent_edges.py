"""Edge cases for atlas_ai.llm and atlas_ai.agent (E5): timeouts, malformed model JSON, empty output,
429 and 5xx retry, fenced JSON. Fakes only: a scripted transport, no network, no sleeping."""
import json
import logging
import threading
import time

import pytest

from atlas_ai.agent import AgentConfig, IntentAgent
from atlas_ai.llm import FakeModel, GeminiModel, ModelError, Passage
from atlas_ai.llm.base import CallTimeout, call_with_timeout, estimate_tokens

from test_agent import P1, Q, Tools, answer, intent


def text_reply(text):
    return {"candidates": [{"content": {"parts": [{"text": text}]}}]}


def scripted(*replies):
    """A transport that returns (status, body) items in order; the last one repeats. An Exception is raised."""
    calls = []

    def t(url, headers, body, timeout):
        calls.append({"url": url, "headers": headers, "body": json.loads(body), "timeout": timeout})
        item = replies[min(len(calls) - 1, len(replies) - 1)]
        if isinstance(item, BaseException):
            raise item
        return item
    t.calls = calls
    return t


def gem(*replies, **kw):
    t = scripted(*replies)
    sleeps = []
    m = GeminiModel(transport=t, sleep=sleeps.append, api_key="test-key-not-real", model_id="m-test", **kw)
    return m, t, sleeps


# ---------------------------------------------------------------------------------------------
# GeminiModel: 429 and 5xx
# ---------------------------------------------------------------------------------------------
@pytest.mark.parametrize("status", [500, 502, 503, 504, 507, 599])
def test_every_5xx_is_retried_then_succeeds(status):
    m, t, sleeps = gem((status, {}), (200, text_reply("hi")))
    r = m.generate("q", prompt_version="v1")
    assert (r.text, r.outcome, r.meta["retries"]) == ("hi", "retried_ok", 1)
    assert len(t.calls) == 2 and sleeps == [1.0]


@pytest.mark.parametrize("status", [301, 302, 400, 401, 403, 404, 408, 409, 418, 422, 600, 0])
def test_other_statuses_are_not_retried(status):
    m, t, sleeps = gem((status, {}), (200, text_reply("hi")))
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v1")
    assert len(t.calls) == 1 and sleeps == [] and e.value.status == status


@pytest.mark.parametrize("retries", [0, 1, 4])
def test_retry_count_and_exponential_backoff_follow_the_settings(retries):
    m, t, sleeps = gem((429, {}), retries=retries, backoff_s=0.25)
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v1")
    assert len(t.calls) == retries + 1
    assert sleeps == [0.25 * 2 ** i for i in range(retries)]
    assert e.value.status == 429 and "http_429" in str(e.value)


def test_mixed_failures_then_success_on_the_last_allowed_try():
    m, t, sleeps = gem((429, {}), ConnectionResetError("reset"), (200, text_reply("ok")))
    r = m.generate("q", prompt_version="v1")
    assert r.text == "ok" and r.outcome == "retried_ok" and len(t.calls) == 3 and sleeps == [1.0, 2.0]


def test_a_200_with_a_bad_body_is_not_retried():
    m, t, sleeps = gem((200, {"candidates": []}), (200, text_reply("late")))
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v1")
    assert len(t.calls) == 1 and sleeps == []


def test_backoff_that_would_pass_the_deadline_stops_without_sleeping():
    now = [100.0]
    t = scripted((503, {}))
    sleeps = []
    m = GeminiModel(transport=t, sleep=sleeps.append, clock=lambda: now[0], api_key="k", model_id="m",
                    backoff_s=10.0)
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v1", deadline=105.0)
    assert sleeps == [] and len(t.calls) == 1 and "no time left" in str(e.value)


def test_each_attempt_gets_the_smaller_of_the_timeout_and_the_remaining_time():
    now = [0.0]
    t = scripted((503, {}), (503, {}), (200, text_reply("x")))

    def sleep(d):
        now[0] += d
    m = GeminiModel(transport=t, sleep=sleep, clock=lambda: now[0], api_key="k", model_id="m",
                    timeout_s=15.0, backoff_s=1.0)
    m.generate("q", prompt_version="v1", deadline=6.0)
    assert [c["timeout"] for c in t.calls] == [6.0, 5.0, 3.0]


# ---------------------------------------------------------------------------------------------
# GeminiModel: timeouts
# ---------------------------------------------------------------------------------------------
def test_hanging_transport_is_cut_at_timeout_s_and_is_not_retried():
    release = threading.Event()

    def hang(url, headers, body, timeout):
        release.wait(5)
        return 200, text_reply("late")
    m = GeminiModel(transport=hang, timeout_s=0.05, sleep=lambda s: pytest.fail("no sleep after a timeout"),
                    api_key="k", model_id="m")
    t0 = time.monotonic()
    try:
        with pytest.raises(ModelError) as e:
            m.generate("q", prompt_version="v1")
    finally:
        release.set()
    assert time.monotonic() - t0 < 2.0 and "deadline" in str(e.value)


def test_transport_that_raises_model_error_is_reported_as_transport_failed_and_not_retried():
    m, t, sleeps = gem(ModelError("inner detail with secret"))
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v1")
    assert "secret" not in str(e.value) and len(t.calls) == 1 and sleeps == []


@pytest.mark.parametrize("secs", [0, -1, -0.001])
def test_call_with_timeout_without_time_left_does_not_start_the_call(secs):
    started = []
    with pytest.raises(CallTimeout):
        call_with_timeout(lambda: started.append(1), secs)
    assert started == []


def test_call_with_timeout_returns_value_and_reraises_the_original_exception():
    assert call_with_timeout(lambda: 42, 1.0) == 42

    class Boom(Exception):
        pass

    def bad():
        raise Boom("x")
    with pytest.raises(Boom):
        call_with_timeout(bad, 1.0)


def test_call_with_timeout_gives_up_on_a_stuck_call_quickly():
    ev = threading.Event()
    t0 = time.monotonic()
    try:
        with pytest.raises(CallTimeout):
            call_with_timeout(lambda: ev.wait(5), 0.05)
    finally:
        ev.set()
    assert time.monotonic() - t0 < 2.0


# ---------------------------------------------------------------------------------------------
# GeminiModel: malformed and empty replies
# ---------------------------------------------------------------------------------------------
BAD_BODIES = [
    {}, {"candidates": []}, {"candidates": None}, {"candidates": "x"}, {"candidates": {}}, {"candidates": [None]},
    {"candidates": [{}]}, {"candidates": [{"finishReason": "SAFETY"}]}, {"candidates": [{"content": None}]},
    {"candidates": [{"content": "x"}]}, {"candidates": [{"content": {}}]}, {"candidates": [{"content": {"parts": []}}]},
    {"candidates": [{"content": {"parts": None}}]}, {"candidates": [{"content": {"parts": [{}]}}]},
    {"candidates": [{"content": {"parts": [None]}}]}, {"candidates": [{"content": {"parts": [{"text": None}]}}]},
    {"candidates": [{"content": {"parts": [{"text": 5}]}}]}, {"candidates": [{"content": {"parts": [{"text": ["a"]}]}}]},
    {"candidates": [{"content": {"parts": [{"text": {"a": 1}}]}}]}, {"error": {"code": 400}}, {"promptFeedback": {"blockReason": "OTHER"}},
]


@pytest.mark.parametrize("body", BAD_BODIES, ids=range(len(BAD_BODIES)))
def test_reply_without_text_is_a_model_error_not_a_crash(body):
    m, t, _ = gem((200, body))
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v1")
    assert "no text" in str(e.value) and len(t.calls) == 1


@pytest.mark.parametrize("text", ["", "   ", "\n"])
def test_empty_or_blank_text_is_returned_as_is_and_counts_tokens(text):
    r = gem((200, text_reply(text)))[0].generate("question", prompt_version="v1")
    assert r.text == text and r.tokens_out == estimate_tokens(text) and r.cost_usd >= 0


@pytest.mark.parametrize("usage", ["junk", None, [1, 2], {"promptTokenCount": "abc"}, {"candidatesTokenCount": None},
                                   {"promptTokenCount": [1]}, 5])
def test_unusable_token_counts_fall_back_to_an_estimate(usage):
    body = {**text_reply("answer"), "usageMetadata": usage}
    r = gem((200, body))[0].generate("a prompt of some length", prompt_version="v1")
    assert r.text == "answer" and r.tokens_in >= 1 and r.tokens_out >= 1 and r.cost_usd >= 0


def test_reply_text_is_not_trusted_to_be_json_and_is_returned_raw():
    for raw in ["not json", "```json\n{}\n```", "{broken", "﻿{}", "{}" * 100_000]:
        assert gem((200, text_reply(raw)))[0].generate("q", prompt_version="v1").text == raw


def test_failure_logs_have_no_prompt_text_and_no_key(caplog):
    m, _, _ = gem((503, {}))
    with caplog.at_level(logging.INFO, logger="atlas_ai.llm"):
        with pytest.raises(ModelError):
            m.generate("SECRET-PROMPT-TEXT", prompt_version="v9")
    logged = " ".join(r.getMessage() + json.dumps(getattr(r, "model_call", {})) for r in caplog.records)
    assert "outcome=error:http_503" in logged
    assert "SECRET-PROMPT-TEXT" not in logged and "test-key-not-real" not in logged


def test_key_travels_in_a_header_not_in_the_url_or_body():
    m, t, _ = gem((200, text_reply("x")))
    m.generate("hello there", prompt_version="v1")
    c = t.calls[0]
    assert c["headers"]["x-goog-api-key"] == "test-key-not-real"
    assert "test-key-not-real" not in c["url"] and "test-key-not-real" not in json.dumps(c["body"])
    assert c["body"]["contents"][0]["parts"][0]["text"] == "hello there"


# ---------------------------------------------------------------------------------------------
# Agent: fenced JSON
# ---------------------------------------------------------------------------------------------
def agent_run(script, tools=None, **kw):
    tools = tools or Tools()
    return IntentAgent(FakeModel(script, **kw), tools).run(Q), tools


@pytest.mark.parametrize("wrap", [
    lambda s: "```json\n" + s + "\n```",
    lambda s: "```JSON\n" + s + "\n```",
    lambda s: "```\n" + s + "\n```",
    lambda s: "```json\r\n" + s + "\r\n```",
    lambda s: "```json" + s + "```",
    lambda s: "  \n```json\n  " + s + "  \n```  \n",
    lambda s: "```json\n\n\n" + s + "\n\n```",
], ids=["json", "JSON", "bare", "crlf", "nonewline", "padded", "blank-lines"])
def test_fenced_variants_are_parsed(wrap):
    r, _ = agent_run([wrap(intent("policy")), wrap(answer(("p1",)))])
    assert (r.stop_reason, r.citations, r.steps_used) == ("answered", ["p1"], 2)
    assert "extractive" not in " ".join(t.tool for t in r.trace)


@pytest.mark.parametrize("raw", [
    "Here you go:\n```json\n" + intent("policy") + "\n```",       # text before the fence
    "```json\n" + intent("policy") + "\n```\nHope that helps!",   # text after the fence
    "```python\n" + intent("policy") + "\n```",                   # another language tag
    "```json\n" + intent("policy") + "\n``",                      # unclosed fence
    "```json\n" + intent("policy") + "\n```\n```json\n" + intent("balance") + "\n```",  # two blocks
    "``json\n" + intent("policy") + "\n``",
    "﻿" + intent("policy"),
])
def test_fenced_or_wrapped_replies_the_parser_does_not_accept_fall_back_to_extractive(raw):
    r, tools = agent_run([raw])
    assert r.stop_reason == "answered" and "malformed" in r.detail and r.trace[-1].tool == "(extractive)"
    assert r.citations == ["p1"]


def test_backticks_inside_a_fenced_answer_do_not_end_the_fence():
    text = "Carry over is 5 days; see ```the policy``` page."
    r, _ = agent_run(["```json\n" + intent("policy") + "\n```", "```json\n" + answer(("p1",), text) + "\n```"])
    assert r.stop_reason == "answered" and r.answer == text


def test_fenced_contract_breaks_are_still_refused():
    for bad in [json.dumps({"intent": "policy", "tool": "create_leave"}),
                json.dumps({"intent": "policy", "extra": 1}),
                json.dumps({"intent": "approve_everything"}),
                json.dumps({"intent": "POLICY"}),
                json.dumps({"intent": "policy", "answer": "x", "citations": ["p1"]}),
                json.dumps({"answer": "x", "citations": ["p1"], "action": "approve"})]:
        r, tools = agent_run(["```json\n" + bad + "\n```"])
        assert r.stop_reason == "refused" and r.answer is None, bad
        assert tools.log == []


def test_fenced_reply_through_gemini_with_a_retry_in_the_middle():
    t = scripted((503, {}), (200, text_reply("```json\n" + intent("policy") + "\n```")),
                 (200, text_reply("```json\n" + answer(("p1",)) + "\n```")))
    g = GeminiModel(transport=t, sleep=lambda s: None, api_key="k", model_id="m")
    r = IntentAgent(g, Tools()).run(Q)
    assert (r.stop_reason, r.citations) == ("answered", ["p1"]) and len(t.calls) == 3


# ---------------------------------------------------------------------------------------------
# Agent: malformed and empty model output
# ---------------------------------------------------------------------------------------------
@pytest.mark.parametrize("raw", ["", "   ", "\n\n", "null", "{}", '""', "[]", "0", "true", "{", "}{", "{'intent': 'policy'}",
                                 '{"intent": "policy",}', '{"intent":', "<xml/>", "NaN", "🙂", "\x00",
                                 json.dumps({"answer": 5, "citations": []}),
                                 json.dumps({"answer": "x", "citations": "p1"}),
                                 json.dumps({"answer": "x"}), json.dumps({"intent": "policy", "query": ["a"]}),
                                 json.dumps({"intent": None}), json.dumps({"reason": "only a reason"}),
                                 "x" * 1_000_000])
def test_empty_or_malformed_first_reply_gives_an_extractive_answer_with_a_citation(raw):
    r, tools = agent_run([raw])
    if r.stop_reason == "refused":      # a contract break is a refusal, never an answer
        assert r.answer is None
        return
    assert r.stop_reason == "answered" and r.citations == ["p1"] and "malformed" in r.detail
    assert [x[0] for x in tools.log] == ["search_documents"]  # one code-chosen search, nothing else


@pytest.mark.parametrize("raw", ["", "garbage", "[]", "```json\n```", '{"answer": 1}'])
def test_malformed_second_reply_uses_what_was_already_retrieved(raw):
    r, tools = agent_run([intent("both"), raw], Tools(balance={"annual_days_left": 12}))
    assert r.stop_reason == "answered" and set(r.citations) == {"balance", "p1"}
    assert "12" in r.answer and "carry over" in r.answer.lower()
    assert [x[0] for x in tools.log] == ["search_documents", "check_leave_balance"]


def test_balance_only_intent_then_garbage_answers_with_the_balance_only():
    r, _ = agent_run([intent("balance"), ""], Tools(balance={"annual_days_left": 7}))
    assert r.citations == ["balance"] and "7" in r.answer


def test_empty_output_with_nothing_to_retrieve_is_a_refusal_not_an_empty_answer():
    r, _ = agent_run([""], Tools(passages=()))
    assert r.stop_reason == "refused" and r.answer is None and r.citations == []


def test_model_that_always_returns_the_same_intent_stops_at_the_step_limit():
    r, tools = agent_run([intent("policy")], repeat_last=True)
    assert r.stop_reason == "step_limit" and r.answer is None
    assert [x[0] for x in tools.log] == ["search_documents"]  # the repeated search is skipped


def test_answer_whose_citations_are_all_unknown_is_refused_even_through_a_fence():
    r, _ = agent_run(["```json\n" + answer(("p9", "balance")) + "\n```"])
    assert r.stop_reason == "refused" and r.answer is None


# ---------------------------------------------------------------------------------------------
# Agent with GeminiModel: 429, 5xx, timeouts
# ---------------------------------------------------------------------------------------------
def test_gemini_429_forever_falls_back_to_extractive_after_the_retries():
    t = scripted((429, {}))
    sleeps = []
    g = GeminiModel(transport=t, sleep=sleeps.append, api_key="k", model_id="m")
    r = IntentAgent(g, Tools()).run(Q)
    assert r.stop_reason == "answered" and r.trace[-1].tool == "(extractive)" and "ModelError" in r.detail
    assert len(t.calls) == 3 and sleeps == [1.0, 2.0] and r.citations == ["p1"]


def test_gemini_5xx_then_a_good_reply_does_not_use_the_fallback():
    t = scripted((500, {}), (200, text_reply(intent("policy"))), (502, {}), (200, text_reply(answer(("p1",)))))
    g = GeminiModel(transport=t, sleep=lambda s: None, api_key="k", model_id="m")
    r = IntentAgent(g, Tools()).run(Q)
    assert r.stop_reason == "answered" and all(x.tool != "(extractive)" for x in r.trace) and len(t.calls) == 4


def test_gemini_hanging_on_the_second_step_returns_the_retrieved_passage_before_the_deadline():
    release = threading.Event()
    n = []

    def t(url, headers, body, timeout):
        n.append(1)
        if len(n) == 1:
            return 200, text_reply(intent("policy"))
        release.wait(5)
        return 200, text_reply(answer(("p1",)))
    g = GeminiModel(transport=t, timeout_s=0.1, sleep=lambda s: None, api_key="k", model_id="m")
    t0 = time.monotonic()
    try:
        r = IntentAgent(g, Tools(), AgentConfig(max_seconds=10)).run(Q)
    finally:
        release.set()
    assert time.monotonic() - t0 < 3.0
    assert r.stop_reason == "answered" and r.trace[-1].tool == "(extractive)" and r.citations == ["p1"]


def test_gemini_empty_text_reply_is_handled_like_malformed_output():
    g = GeminiModel(transport=scripted((200, text_reply(""))), api_key="k", model_id="m")
    r = IntentAgent(g, Tools()).run(Q)
    assert r.stop_reason == "answered" and "malformed" in r.detail


def test_gemini_reply_with_no_candidates_is_handled_like_a_model_failure():
    g = GeminiModel(transport=scripted((200, {"candidates": []})), api_key="k", model_id="m")
    r = IntentAgent(g, Tools()).run(Q)
    assert r.stop_reason == "answered" and "model failed" in r.detail


def test_extractive_fallback_never_cites_a_passage_that_was_not_retrieved():
    other = Passage("p2", "Unrelated cafeteria hours.", "Cafeteria", 0.99)
    r, _ = agent_run(["nonsense"], Tools(passages=(P1,)))
    assert r.citations == ["p1"] and other.text not in (r.answer or "")
