"""Atlas Code providers: request/response mapping with fake transports. No network."""
from __future__ import annotations

import json

import pytest

from atlas_ai.harness.core_types import ToolSpec
from atlas_ai.harness.providers import (AnthropicProvider, GeminiProvider, OpenAICompatProvider, ProviderError,
                                        gemini_schema, pick_provider)

TOOLS = [ToolSpec("Read", "read a file", {"type": "object", "properties": {"file_path": {"type": "string"}},
                                          "required": ["file_path"], "additionalProperties": False})]
HISTORY = [
    {"role": "user", "content": [{"type": "text", "text": "read calc.py"}]},
    {"role": "assistant", "content": [{"type": "text", "text": "ok"},
                                      {"type": "tool_use", "id": "t1", "name": "Read", "input": {"file_path": "calc.py"}}]},
    {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": "1\tx", "is_error": False}]},
]


class FakeTransport:
    def __init__(self, *replies):
        self.replies = list(replies)
        self.calls = []

    def __call__(self, url, headers, body, timeout):
        self.calls.append({"url": url, "headers": headers, "body": json.loads(body)})
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def test_anthropic_maps_tools_and_reply():
    t = FakeTransport((200, {"content": [{"type": "text", "text": "Reading"},
                                         {"type": "tool_use", "id": "toolu_1", "name": "Read", "input": {"file_path": "a"}}],
                             "stop_reason": "tool_use", "usage": {"input_tokens": 100, "output_tokens": 20}}))
    p = AnthropicProvider("k", "claude-test", transport=t)
    c = p.complete("sys", HISTORY, TOOLS)
    sent = t.calls[0]
    assert sent["url"].endswith("/v1/messages") and sent["headers"]["x-api-key"] == "k"
    assert sent["body"]["system"][0]["text"] == "sys" and sent["body"]["tools"][0]["input_schema"]["required"] == ["file_path"]
    # Prompt caching: system, the last tool and the newest message are marked for the cache.
    assert sent["body"]["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert sent["body"]["tools"][-1]["cache_control"] == {"type": "ephemeral"}
    assert sent["body"]["messages"][-1]["content"][-1]["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" not in HISTORY[-1]["content"][-1]  # the history itself is not changed
    assert sent["body"]["messages"][2]["content"][0]["type"] == "tool_result"
    assert c.content[1] == {"type": "tool_use", "id": "toolu_1", "name": "Read", "input": {"file_path": "a"}}
    assert c.stop_reason == "tool_use" and c.usage.input_tokens == 100 and c.usage.cost_usd > 0


def test_retries_on_429_and_5xx_then_fails_with_the_message():
    slept = []
    t = FakeTransport((429, {}), (503, {}), (200, {"content": [{"type": "text", "text": "hi"}], "usage": {}}))
    c = AnthropicProvider("k", transport=t, sleep=slept.append).complete("s", HISTORY[:1], [])
    assert c.content[0]["text"] == "hi" and len(slept) == 2
    t2 = FakeTransport((400, {"error": {"message": "bad tool schema"}}))
    with pytest.raises(ProviderError, match="bad tool schema"):
        AnthropicProvider("k", transport=t2, sleep=lambda s: None).complete("s", HISTORY[:1], [])
    t3 = FakeTransport(OSError("reset"), OSError("reset"))
    with pytest.raises(ProviderError, match="transport"):
        AnthropicProvider("k", transport=t3, retries=1, sleep=lambda s: None).complete("s", HISTORY[:1], [])


def test_openai_compatible_mapping_round_trip():
    msgs = OpenAICompatProvider.to_messages("sys", HISTORY + [
        {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t2", "content": "boom", "is_error": True},
                                     {"type": "text", "text": "and then?"}]}])
    assert msgs[0] == {"role": "system", "content": "sys"}
    assert msgs[2]["tool_calls"][0]["function"] == {"name": "Read", "arguments": '{"file_path": "calc.py"}'}
    assert msgs[3] == {"role": "tool", "tool_call_id": "t1", "content": "1\tx"}
    assert msgs[4]["content"] == "ERROR: boom" and msgs[5] == {"role": "user", "content": "and then?"}
    t = FakeTransport((200, {"choices": [{"message": {"content": None, "tool_calls": [
        {"id": "c1", "function": {"name": "Read", "arguments": '{"file_path": "b"}'}}]}, "finish_reason": "tool_calls"}],
        "usage": {"prompt_tokens": 5, "completion_tokens": 3}}))
    c = OpenAICompatProvider(None, "qwen", base_url="http://localhost:11434/v1", name="ollama", transport=t).complete(
        "s", HISTORY, TOOLS)
    assert "Authorization" not in t.calls[0]["headers"]
    assert t.calls[0]["url"] == "http://localhost:11434/v1/chat/completions"
    assert c.content == [{"type": "tool_use", "id": "c1", "name": "Read", "input": {"file_path": "b"}}]
    assert c.usage.cost_usd == 0


def test_gemini_mapping_and_schema_cleanup():
    contents = GeminiProvider.to_contents(HISTORY)
    assert contents[1]["role"] == "model" and contents[1]["parts"][1]["functionCall"]["name"] == "Read"
    assert contents[2]["parts"][0]["functionResponse"]["name"] == "Read"
    assert "additionalProperties" not in json.dumps(gemini_schema(TOOLS[0].input_schema))
    t = FakeTransport((200, {"candidates": [{"content": {"parts": [{"functionCall": {"name": "Read",
                                                                                      "args": {"file_path": "z"}}}]}}],
                             "usageMetadata": {"promptTokenCount": 7, "candidatesTokenCount": 2}}))
    c = GeminiProvider("g", "gemini-x", transport=t).complete("s", HISTORY, TOOLS)
    assert t.calls[0]["headers"]["x-goog-api-key"] == "g" and "key=" not in t.calls[0]["url"]
    assert c.content[0]["name"] == "Read" and c.content[0]["id"].startswith("gc_") and c.stop_reason == "tool_use"


def test_pick_provider_from_env_and_keys_never_in_repr():
    assert pick_provider({"ANTHROPIC_API_KEY": "a"}).name == "anthropic"
    assert pick_provider({"GEMINI_API_KEY": "g"}).name == "gemini"
    assert pick_provider({"OPENAI_API_KEY": "o"}).name == "openai"
    assert pick_provider({}).name == "ollama"
    assert pick_provider({"ATLAS_PROVIDER": "ollama", "ATLAS_MODEL": "llama3"}).model == "llama3"
    with pytest.raises(ProviderError):
        pick_provider({"ATLAS_PROVIDER": "anthropic"})
    with pytest.raises(ProviderError):
        pick_provider({"ATLAS_PROVIDER": "nope"})
    p = pick_provider({"ANTHROPIC_API_KEY": "sk-secret-value"})
    assert "sk-secret-value" not in repr(p.__dict__.get("model")) and p.model


def sse(*events):
    lines = []
    for e in events:
        lines += [f"event: {e.get('type', 'x')}", "data: " + json.dumps(e), ""]
    return iter(lines)


def test_anthropic_streams_text_and_tool_input_and_counts_the_cache():
    from atlas_ai.harness.providers import AnthropicProvider
    stream = sse(
        {"type": "message_start", "message": {"model": "m", "usage": {"input_tokens": 10, "cache_read_input_tokens": 900}}},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "Read"}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "ing."}},
        {"type": "content_block_start", "index": 1, "content_block": {"type": "tool_use", "id": "t9", "name": "Read"}},
        {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": '{"file_'}},
        {"type": "content_block_delta", "index": 1, "delta": {"type": "input_json_delta", "partial_json": 'path": "a"}'}},
        {"type": "message_delta", "delta": {"stop_reason": "tool_use"}, "usage": {"output_tokens": 7}},
    )
    sent = {}

    def st(url, headers, body, timeout):
        sent["body"] = json.loads(body)
        return 200, stream
    pieces = []
    c = AnthropicProvider("k", stream_transport=st).complete("s", HISTORY, TOOLS, on_text=pieces.append)
    assert sent["body"]["stream"] is True and pieces == ["Read", "ing."]
    assert c.content == [{"type": "text", "text": "Reading."},
                         {"type": "tool_use", "id": "t9", "name": "Read", "input": {"file_path": "a"}}]
    assert c.stop_reason == "tool_use" and c.usage.output_tokens == 7
    assert c.usage.cache_read_tokens == 900 and c.usage.input_tokens == 910


def test_stream_retries_before_the_first_byte_only():
    from atlas_ai.harness.providers import AnthropicProvider
    calls = []

    def st(url, headers, body, timeout):
        calls.append(1)
        if len(calls) == 1:
            return 529, {"error": {"message": "overloaded"}}
        return 200, sse({"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": "ok"}})
    c = AnthropicProvider("k", stream_transport=st, sleep=lambda s: None).complete("s", HISTORY[:1], [], on_text=lambda t: None)
    assert c.content[0]["text"] == "ok" and len(calls) == 2

    def cut(url, headers, body, timeout):
        def lines():
            yield "data: " + json.dumps({"type": "message_start", "message": {}})
            raise OSError("reset")
        return 200, lines()
    with pytest.raises(ProviderError, match="cut"):
        AnthropicProvider("k", stream_transport=cut, sleep=lambda s: None).complete("s", HISTORY[:1], [], on_text=print)


def test_openai_compatible_stream_joins_tool_call_pieces():
    def st(url, headers, body, timeout):
        rows = [
            {"choices": [{"delta": {"content": "Hi "}}]},
            {"choices": [{"delta": {"content": "there"}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "c1", "function": {"name": "Gr", "arguments": '{"pat'}}]}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"name": "ep", "arguments": 'tern": "x"}'}}]},
                          "finish_reason": "tool_calls"}]},
            {"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 4}},
        ]
        return 200, iter(["data: " + json.dumps(r) for r in rows] + ["data: [DONE]"])
    pieces = []
    c = OpenAICompatProvider(None, "q", base_url="http://localhost:11434/v1", name="ollama", stream_transport=st).complete(
        "s", HISTORY, TOOLS, on_text=pieces.append)
    assert "".join(pieces) == "Hi there"
    assert c.content[1] == {"type": "tool_use", "id": "c1", "name": "Grep", "input": {"pattern": "x"}}
    assert c.usage.input_tokens == 12 and c.stop_reason == "tool_use"


def test_fast_model_for_sub_agents():
    from atlas_ai.harness.providers import pick_fast_provider
    main = pick_provider({"ANTHROPIC_API_KEY": "a"})
    fast = pick_fast_provider(main, {"ANTHROPIC_API_KEY": "a"})
    assert fast is not None and fast.model == "claude-haiku-5-5"
    assert pick_fast_provider(main, {"ANTHROPIC_API_KEY": "a", "ATLAS_SMALL_MODEL": "x-small"}).model == "x-small"
    assert pick_fast_provider(pick_provider({}), {}) is None  # ollama: keep the one local model
