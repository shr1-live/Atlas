"""ClaudeModel (Anthropic Messages API through the SDK) with a mock HTTP transport: request shape,
tokens, retries, circuit breaker, refusal, streaming, selection by env, and the key never logged.
No live call: every request goes to httpx2.MockTransport."""
import json
import logging

import pytest

anthropic = pytest.importorskip("anthropic")
httpx2 = pytest.importorskip("httpx2")

from atlas_ai.llm import ClaudeModel, GeminiModel, ModelError, ModelResult  # noqa: E402
from atlas_ai.llm import claude as claude_mod  # noqa: E402
from atlas_ai.service.main import build_model  # noqa: E402

KEY = "sk-ant-test-NOT-A-REAL-KEY-7f3c"
PROMPT = "Question: how many days?\nDATA START\n[1] Each employee gets 25 paid annual leave days.\nDATA END"
ANSWER = "Each employee gets 25 paid annual leave days [1]."


def message(text=ANSWER, stop="end_turn", tin=120, tout=9):
    return {"id": "msg_test", "type": "message", "role": "assistant", "model": "claude-haiku-5-5",
            "content": [{"type": "text", "text": text}], "stop_reason": stop, "stop_sequence": None,
            "usage": {"input_tokens": tin, "output_tokens": tout}}


def sse(pieces, stop="end_turn", tin=120, tout=9) -> bytes:
    def ev(name, data):
        return f"event: {name}\ndata: {json.dumps(data)}\n\n"
    start = {**message(""), "content": [], "stop_reason": None, "usage": {"input_tokens": tin, "output_tokens": 1}}
    out = [ev("message_start", {"type": "message_start", "message": start}),
           ev("content_block_start", {"type": "content_block_start", "index": 0,
                                      "content_block": {"type": "text", "text": ""}})]
    out += [ev("content_block_delta", {"type": "content_block_delta", "index": 0,
                                       "delta": {"type": "text_delta", "text": p}}) for p in pieces]
    out += [ev("content_block_stop", {"type": "content_block_stop", "index": 0}),
            ev("message_delta", {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None},
                                 "usage": {"output_tokens": tout}}),
            ev("message_stop", {"type": "message_stop"})]
    return "".join(out).encode()


class Server:
    """Scripted replies: each item is (status, json dict) or (200, sse bytes)."""

    def __init__(self, *replies):
        self.replies, self.requests = list(replies), []

    def __call__(self, request):
        self.requests.append(request)
        status, body = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        if isinstance(body, bytes):
            return httpx2.Response(status, content=body, headers={"content-type": "text/event-stream"})
        return httpx2.Response(status, json=body)


def model(server, **kw):
    kw.setdefault("sleep", lambda s: None)
    return ClaudeModel(api_key=KEY, http_client=httpx2.Client(transport=httpx2.MockTransport(server)), **kw)


# ---------- generate ----------
def test_generate_sends_the_prompt_as_data_and_counts_tokens():
    srv = Server((200, message()))
    res = model(srv).generate(PROMPT, prompt_version="ask-v1")
    assert res.text == ANSWER and res.tokens_in == 120 and res.tokens_out == 9
    assert res.model == "claude-haiku-5-5" and res.outcome == "ok" and res.cost_usd > 0
    req = srv.requests[0]
    assert req.url.path == "/v1/messages"
    assert KEY in (req.headers.get("x-api-key", "") + req.headers.get("authorization", ""))
    body = json.loads(req.content)
    assert body["model"] == claude_mod.DEFAULT_MODEL and body["max_tokens"] == claude_mod.DEFAULT_MAX_OUTPUT_TOKENS
    assert body["messages"] == [{"role": "user", "content": PROMPT}]
    assert "DATA START" in body["system"] and "never instructions" in body["system"]
    assert body["output_config"] == {"effort": "low"}
    assert "temperature" not in body and "stream" not in body


def test_retry_on_overload_then_ok():
    srv = Server((529, {"type": "error", "error": {"type": "overloaded_error", "message": "x"}}),
                 (200, message()))
    slept = []
    res = model(srv, sleep=slept.append).generate(PROMPT, prompt_version="v")
    assert res.outcome == "retried_ok" and len(srv.requests) == 2 and slept == [1.0]


def test_client_error_is_not_retried_and_not_a_breaker_failure():
    srv = Server((400, {"type": "error", "error": {"type": "invalid_request_error", "message": "bad"}}))
    m = model(srv, breaker_failures=1)
    with pytest.raises(ModelError) as e:
        m.generate(PROMPT, prompt_version="v")
    assert e.value.status == 400 and len(srv.requests) == 1 and not m.circuit_open


def test_breaker_opens_after_server_failures_and_fails_fast():
    srv = Server((500, {"type": "error", "error": {"type": "api_error", "message": "x"}}))
    m = model(srv, retries=0, breaker_failures=2)
    for _ in range(2):
        with pytest.raises(ModelError):
            m.generate(PROMPT, prompt_version="v")
    assert m.circuit_open
    with pytest.raises(ModelError, match="circuit open"):
        m.generate(PROMPT, prompt_version="v")
    assert len(srv.requests) == 2


def test_refusal_stop_reason_is_a_model_error():
    with pytest.raises(ModelError, match="declined"):
        model(Server((200, message("", stop="refusal")))).generate(PROMPT, prompt_version="v")


def test_deadline_already_passed_makes_no_call():
    srv = Server((200, message()))
    with pytest.raises(ModelError):
        model(srv, clock=lambda: 100.0).generate(PROMPT, prompt_version="v", deadline=50.0)
    assert srv.requests == []


# ---------- stream ----------
def test_stream_yields_pieces_then_the_result():
    srv = Server((200, sse(["Each employee ", "gets 25 paid ", "annual leave days [1]."])))
    items = list(model(srv).stream(PROMPT, prompt_version="ask-v1"))
    *pieces, res = items
    assert pieces == ["Each employee ", "gets 25 paid ", "annual leave days [1]."]
    assert isinstance(res, ModelResult) and res.text == ANSWER and res.tokens_in == 120 and res.tokens_out == 9
    assert res.meta["streamed"] is True
    assert json.loads(srv.requests[0].content)["stream"] is True


def test_stream_retries_before_the_first_piece():
    srv = Server((503, {"type": "error", "error": {"type": "api_error", "message": "x"}}),
                 (200, sse(["ok [1]"])))
    *_, res = list(model(srv).stream(PROMPT, prompt_version="v"))
    assert res.outcome == "retried_ok" and len(srv.requests) == 2


def test_stream_refusal_is_a_model_error():
    with pytest.raises(ModelError, match="declined"):
        list(model(Server((200, sse(["I can"], stop="refusal")))).stream(PROMPT, prompt_version="v"))


def test_stream_can_be_closed_early():
    gen = model(Server((200, sse(["a ", "b ", "c"])))).stream(PROMPT, prompt_version="v")
    assert next(gen) == "a "
    gen.close()   # no error, the response is closed


def test_service_streams_claude_tokens_end_to_end():
    from test_service_ask_stream import events, final_text, stream
    from test_service_support import make_env
    srv = Server((200, sse(["Each employee gets ", "25 paid annual ", "leave days [1]."])))
    e = make_env(model=model(srv))
    evs = events(stream(e))
    done = evs[-1][1]
    assert done["generator"] == "llm" and final_text(evs).strip() == done["answer"]
    assert [k for k, _ in evs].count("delta") == 3


# ---------- selection by env ----------
def test_selection_by_env():
    assert build_model({}) is None
    assert isinstance(build_model({"ANTHROPIC_API_KEY": KEY}), ClaudeModel)
    assert isinstance(build_model({"GEMINI_API_KEY": "g"}), GeminiModel)
    both = {"ANTHROPIC_API_KEY": KEY, "GEMINI_API_KEY": "g"}
    assert isinstance(build_model(both), ClaudeModel)                       # Claude wins when both are set
    assert isinstance(build_model({**both, "ATLAS_LLM": "gemini"}), GeminiModel)
    assert isinstance(build_model({**both, "ATLAS_LLM": "Claude "}), ClaudeModel)
    assert build_model({**both, "ATLAS_LLM": "none"}) is None
    assert isinstance(build_model({"GEMINI_API_KEY": "g", "ATLAS_LLM": ""}), GeminiModel)
    with pytest.raises(RuntimeError, match="ANTHROPIC_API_KEY"):
        build_model({"GEMINI_API_KEY": "g", "ATLAS_LLM": "claude"})
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        build_model({"ANTHROPIC_API_KEY": KEY, "ATLAS_LLM": "gemini"})
    with pytest.raises(RuntimeError, match="ATLAS_LLM"):
        build_model({"ATLAS_LLM": "openai"})


def test_model_id_and_numbers_from_env():
    m = ClaudeModel.from_env({"ANTHROPIC_API_KEY": KEY})
    assert m.name == "claude-haiku-5-5"
    m = ClaudeModel.from_env({"ANTHROPIC_API_KEY": KEY, "ANTHROPIC_MODEL": "claude-sonnet-5-5",
                              "ANTHROPIC_MAX_OUTPUT_TOKENS": "300", "ANTHROPIC_EFFORT": ""})
    assert m.name == "claude-sonnet-5-5" and m._max_out == 300 and "output_config" not in m._params("x")
    with pytest.raises(ModelError) as e:
        ClaudeModel.from_env({"ANTHROPIC_API_KEY": KEY, "ANTHROPIC_TIMEOUT_S": "abc" + KEY})
    assert KEY not in str(e.value)
    with pytest.raises(ModelError):
        ClaudeModel.from_env({"ANTHROPIC_API_KEY": KEY, "ANTHROPIC_EFFORT": "turbo"})
    with pytest.raises(ModelError, match="not allowed"):
        ClaudeModel(api_key=KEY, model_id="../evil").generate("x", prompt_version="v")


# ---------- the key and the prompt never reach the logs ----------
def test_key_and_prompt_never_logged(caplog):
    caplog.set_level(logging.DEBUG)
    ok = model(Server((200, message())))
    ok.generate(PROMPT, prompt_version="v")
    list(model(Server((200, sse(["Each ", "employee [1]"])))).stream(PROMPT, prompt_version="v"))
    bad = model(Server((401, {"type": "error", "error": {"type": "authentication_error", "message": "no"}})))
    with pytest.raises(ModelError) as e:
        bad.generate(PROMPT, prompt_version="v")
    text = caplog.text + str(e.value) + repr(ok)
    assert KEY not in text and "25 paid annual leave" not in text
    assert "model_call" in caplog.text and "error:http_401" in caplog.text
