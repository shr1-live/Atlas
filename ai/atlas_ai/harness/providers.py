"""Model providers with tool use. Keys come only from environment variables; never from files.

    anthropic  ANTHROPIC_API_KEY            model: ATLAS_MODEL or claude-sonnet-5-5
    gemini     GEMINI_API_KEY               model: ATLAS_MODEL or gemini-3.5-flash-lite
    openai     OPENAI_API_KEY (+ OPENAI_BASE_URL)  any OpenAI-compatible server
    ollama     no key; OLLAMA_BASE_URL (default http://localhost:11434/v1)  local models
    scripted   tests and demos: replies from a fixed list

`pick_provider()` uses ATLAS_PROVIDER, else the first provider whose key is set, else ollama.
Rule 5 of the repo: only synthetic data goes to a cloud model. Point the harness at a workspace
that holds no customer or employer data, or use the local ollama provider.
"""
from __future__ import annotations

import http.client
import json
import os
import secrets
import time
import urllib.error
import urllib.request
from typing import Callable, Iterable, Iterator, Protocol

from .core_types import Block, Completion, Message, ToolSpec, Usage

Transport = Callable[[str, dict, bytes, float], tuple[int, dict]]
# Streaming: (status, lines) on 200, or (status, error_json) otherwise.
StreamTransport = Callable[[str, dict, bytes, float], "tuple[int, Iterator[str] | dict]"]
OnText = Callable[[str], None]


class ProviderError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


class Provider(Protocol):
    name: str
    model: str

    def complete(self, system: str, messages: list[Message], tools: list[ToolSpec], *,
                 max_tokens: int = 4096, on_text: OnText | None = None) -> Completion: ...


def urllib_transport(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, dict]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 fixed provider URL
            return r.status, json.loads(r.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read().decode("utf-8") or "{}")
        except (ValueError, OSError):
            detail = {}
        finally:
            e.close()
        return e.code, detail if isinstance(detail, dict) else {}


def urllib_stream(url: str, headers: dict, body: bytes, timeout: float):
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        r = urllib.request.urlopen(req, timeout=timeout)  # noqa: S310 fixed provider URL
    except urllib.error.HTTPError as e:
        try:
            detail = json.loads(e.read().decode("utf-8") or "{}")
        except (ValueError, OSError):
            detail = {}
        finally:
            e.close()
        return e.code, detail if isinstance(detail, dict) else {}

    def lines():
        with r:
            for raw in r:
                yield raw.decode("utf-8", errors="replace").rstrip("\r\n")
    return r.status, lines()


def _stream_with_retries(transport: StreamTransport, url: str, headers: dict, payload: dict, *, timeout: float,
                         retries: int, sleep: Callable[[float], None], provider: str) -> Iterator[str]:
    """Retries happen only before the first byte; a stream cut in the middle is an error."""
    body = json.dumps(payload).encode("utf-8")
    attempt = 0
    while True:
        try:
            status, data = transport(url, headers, body, timeout)
        except (OSError, http.client.HTTPException, ValueError) as e:
            status, data = 0, {"_transport": type(e).__name__}
        if status == 200 and not isinstance(data, dict):
            return data
        data = data if isinstance(data, dict) else {}
        retryable = status in (0, 408, 429) or 500 <= status < 600
        if not retryable or attempt >= retries:
            msg = _error_message(data) or (f"transport error {data.get('_transport')}" if status == 0 else f"HTTP {status}")
            raise ProviderError(f"{provider}: {msg}", status or None)
        sleep(min(20.0, 1.5 * (2 ** attempt)))
        attempt += 1


def _sse_data(lines: Iterator[str], provider: str) -> Iterator[dict]:
    try:
        for line in lines:
            if not line.startswith("data:"):
                continue
            raw = line[5:].strip()
            if not raw or raw == "[DONE]":
                continue
            try:
                yield json.loads(raw)
            except json.JSONDecodeError:
                continue
    except (OSError, http.client.HTTPException) as e:
        raise ProviderError(f"{provider}: the stream was cut ({type(e).__name__})") from None


def _post_with_retries(transport: Transport, url: str, headers: dict, payload: dict, *, timeout: float,
                       retries: int, sleep: Callable[[float], None], provider: str) -> dict:
    body = json.dumps(payload).encode("utf-8")
    attempt = 0
    while True:
        try:
            status, data = transport(url, headers, body, timeout)
        except (OSError, http.client.HTTPException, ValueError) as e:
            status, data = 0, {"_transport": type(e).__name__}
        if status == 200:
            return data
        retryable = status in (0, 408, 429) or 500 <= status < 600
        if not retryable or attempt >= retries:
            msg = _error_message(data) or (f"transport error {data.get('_transport')}" if status == 0 else f"HTTP {status}")
            raise ProviderError(f"{provider}: {msg}", status or None)
        sleep(min(20.0, 1.5 * (2 ** attempt)))
        attempt += 1


def _error_message(data: dict) -> str:
    err = data.get("error") if isinstance(data, dict) else None
    if isinstance(err, dict):
        return str(err.get("message") or err.get("type") or "")[:300]
    if isinstance(err, str):
        return err[:300]
    return ""


def _ids_to_names(messages: list[Message]) -> dict[str, str]:
    out = {}
    for m in messages:
        for b in m.get("content") or []:
            if isinstance(b, dict) and b.get("type") == "tool_use":
                out[b["id"]] = b["name"]
    return out


def _content(m: Message) -> list[Block]:
    c = m.get("content")
    return [{"type": "text", "text": c}] if isinstance(c, str) else list(c or [])


# Approximate prices in USD per 1M tokens (input, output). Estimates only, for the /cost line.
PRICES = {
    "anthropic": (3.0, 15.0), "gemini": (0.30, 2.50), "openai": (0.40, 1.60),
    "ollama": (0.0, 0.0), "scripted": (0.0, 0.0),
}


def _usage(provider: str, tin: int, tout: int, cache_read: int = 0, cache_write: int = 0) -> Usage:
    """tin is the uncached input. Cache reads cost about a tenth, cache writes a quarter more."""
    pin, pout = PRICES.get(provider, (0.0, 0.0))
    cost = (tin + cache_read * 0.1 + cache_write * 1.25) / 1e6 * pin + tout / 1e6 * pout
    return Usage(tin + cache_read + cache_write, tout, cost, 1, cache_read)


# ---------------------------------------------------------------- Anthropic
class AnthropicProvider:
    """Messages API with tool use, prompt caching (system, tools and the conversation so far are cached,
    so each turn re-reads them fast and cheap) and optional streaming of the reply text."""

    name = "anthropic"
    supports_stream = True

    def __init__(self, api_key: str, model: str = "claude-sonnet-5-5", *, base_url: str = "https://api.anthropic.com",
                 transport: Transport = urllib_transport, stream_transport: StreamTransport = urllib_stream,
                 timeout_s: float = 120.0, retries: int = 3, sleep: Callable[[float], None] = time.sleep,
                 cache: bool = True):
        if not api_key:
            raise ProviderError("ANTHROPIC_API_KEY is not set")
        self._key, self.model, self._base = api_key, model, base_url.rstrip("/")
        self._t, self._st, self._timeout, self._retries, self._sleep = transport, stream_transport, timeout_s, retries, sleep
        self._cache = cache

    def _payload(self, system, messages, tools, max_tokens) -> dict:
        msgs = [{"role": m["role"], "content": [dict(b) for b in _content(m)]} for m in messages]
        sys_blocks: list[dict] = [{"type": "text", "text": system}]
        tool_rows = [{"name": t.name, "description": t.description, "input_schema": t.input_schema} for t in tools]
        if self._cache:
            sys_blocks[-1]["cache_control"] = {"type": "ephemeral"}
            if tool_rows:
                tool_rows[-1]["cache_control"] = {"type": "ephemeral"}
            if msgs and msgs[-1]["content"]:
                msgs[-1]["content"][-1]["cache_control"] = {"type": "ephemeral"}
        payload = {"model": self.model, "max_tokens": max_tokens, "system": sys_blocks, "messages": msgs}
        if tool_rows:
            payload["tools"] = tool_rows
        return payload

    def _headers(self) -> dict:
        return {"content-type": "application/json", "x-api-key": self._key, "anthropic-version": "2023-06-01"}

    def complete(self, system, messages, tools, *, max_tokens=4096, on_text: OnText | None = None) -> Completion:
        payload = self._payload(system, messages, tools, max_tokens)
        if on_text is not None:
            return self._stream(payload, on_text)
        data = _post_with_retries(self._t, f"{self._base}/v1/messages", self._headers(), payload, timeout=self._timeout,
                                  retries=self._retries, sleep=self._sleep, provider=self.name)
        blocks: list[Block] = []
        for b in data.get("content") or []:
            if b.get("type") == "text":
                blocks.append({"type": "text", "text": b.get("text", "")})
            elif b.get("type") == "tool_use":
                blocks.append({"type": "tool_use", "id": b["id"], "name": b["name"], "input": b.get("input") or {}})
        u = data.get("usage") or {}
        return Completion(blocks, data.get("stop_reason") or "end_turn",
                          _usage(self.name, int(u.get("input_tokens", 0)), int(u.get("output_tokens", 0)),
                                 int(u.get("cache_read_input_tokens") or 0), int(u.get("cache_creation_input_tokens") or 0)),
                          data.get("model") or self.model)

    def _stream(self, payload: dict, on_text: OnText) -> Completion:
        payload = dict(payload, stream=True)
        lines = _stream_with_retries(self._st, f"{self._base}/v1/messages", self._headers(), payload,
                                     timeout=self._timeout, retries=self._retries, sleep=self._sleep, provider=self.name)
        blocks: dict[int, dict] = {}
        partial: dict[int, list[str]] = {}
        usage = {"input_tokens": 0, "output_tokens": 0, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}
        stop, model = "end_turn", self.model
        for ev in _sse_data(lines, self.name):
            kind = ev.get("type")
            if kind == "message_start":
                msg = ev.get("message") or {}
                model = msg.get("model") or model
                usage.update({k: int(v or 0) for k, v in (msg.get("usage") or {}).items() if k in usage})
            elif kind == "content_block_start":
                cb = ev.get("content_block") or {}
                i = int(ev.get("index", len(blocks)))
                if cb.get("type") == "tool_use":
                    blocks[i] = {"type": "tool_use", "id": cb.get("id"), "name": cb.get("name"), "input": {}}
                    partial[i] = []
                elif cb.get("type") == "text":
                    blocks[i] = {"type": "text", "text": cb.get("text", "")}
            elif kind == "content_block_delta":
                i = int(ev.get("index", 0))
                d = ev.get("delta") or {}
                if d.get("type") == "text_delta" and i in blocks:
                    blocks[i]["text"] += d.get("text", "")
                    on_text(d.get("text", ""))
                elif d.get("type") == "input_json_delta":
                    partial.setdefault(i, []).append(d.get("partial_json", ""))
            elif kind == "message_delta":
                stop = (ev.get("delta") or {}).get("stop_reason") or stop
                usage["output_tokens"] = int((ev.get("usage") or {}).get("output_tokens", usage["output_tokens"]))
            elif kind == "error":
                raise ProviderError(f"{self.name}: {_error_message(ev) or 'stream error'}")
        for i, parts in partial.items():
            if i in blocks:
                try:
                    blocks[i]["input"] = json.loads("".join(parts) or "{}")
                except json.JSONDecodeError:
                    blocks[i]["input"] = {}
        out = [blocks[i] for i in sorted(blocks)]
        return Completion(out, stop, _usage(self.name, usage["input_tokens"], usage["output_tokens"],
                                            usage["cache_read_input_tokens"], usage["cache_creation_input_tokens"]), model)


# ---------------------------------------------------------------- OpenAI-compatible (OpenAI, Ollama, ...)
class OpenAICompatProvider:
    supports_stream = True

    def __init__(self, api_key: str | None, model: str, *, base_url: str, name: str = "openai",
                 transport: Transport = urllib_transport, stream_transport: StreamTransport = urllib_stream,
                 timeout_s: float = 180.0, retries: int = 2, sleep: Callable[[float], None] = time.sleep):
        self.name, self._key, self.model, self._base = name, api_key, model, base_url.rstrip("/")
        self._t, self._st, self._timeout, self._retries, self._sleep = transport, stream_transport, timeout_s, retries, sleep

    @staticmethod
    def to_messages(system: str, messages: list[Message]) -> list[dict]:
        out: list[dict] = [{"role": "system", "content": system}]
        for m in messages:
            blocks = _content(m)
            if m["role"] == "assistant":
                text = "\n".join(b.get("text", "") for b in blocks if b.get("type") == "text")
                calls = [{"id": b["id"], "type": "function",
                          "function": {"name": b["name"], "arguments": json.dumps(b.get("input") or {})}}
                         for b in blocks if b.get("type") == "tool_use"]
                msg: dict = {"role": "assistant", "content": text or None}
                if calls:
                    msg["tool_calls"] = calls
                out.append(msg)
            else:
                for b in blocks:
                    if b.get("type") == "tool_result":
                        out.append({"role": "tool", "tool_call_id": b["tool_use_id"],
                                    "content": ("ERROR: " if b.get("is_error") else "") + str(b.get("content", ""))})
                text = "\n".join(b.get("text", "") for b in blocks if b.get("type") == "text")
                if text:
                    out.append({"role": "user", "content": text})
        return out

    def complete(self, system, messages, tools, *, max_tokens=4096, on_text: OnText | None = None) -> Completion:
        payload: dict = {"model": self.model, "messages": self.to_messages(system, messages), "max_tokens": max_tokens}
        if tools:
            payload["tools"] = [{"type": "function", "function": {"name": t.name, "description": t.description,
                                                                  "parameters": t.input_schema}} for t in tools]
        headers = {"Content-Type": "application/json"}
        if self._key:
            headers["Authorization"] = f"Bearer {self._key}"
        if on_text is not None:
            return self._stream(payload, headers, on_text)
        data = _post_with_retries(self._t, f"{self._base}/chat/completions", headers, payload, timeout=self._timeout,
                                  retries=self._retries, sleep=self._sleep, provider=self.name)
        try:
            choice = data["choices"][0]
            msg = choice["message"]
        except (KeyError, IndexError, TypeError):
            raise ProviderError(f"{self.name}: the reply had no message") from None
        blocks: list[Block] = []
        if msg.get("content"):
            blocks.append({"type": "text", "text": str(msg["content"])})
        for c in msg.get("tool_calls") or []:
            fn = c.get("function") or {}
            try:
                args = json.loads(fn.get("arguments") or "{}")
            except json.JSONDecodeError:
                args = {"_raw": fn.get("arguments")}
            blocks.append({"type": "tool_use", "id": c.get("id") or "call_" + secrets.token_hex(4),
                           "name": fn.get("name", ""), "input": args if isinstance(args, dict) else {}})
        u = data.get("usage") or {}
        stop = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else (
            "max_tokens" if choice.get("finish_reason") == "length" else "end_turn")
        return Completion(blocks, stop, _usage(self.name, int(u.get("prompt_tokens", 0)),
                                               int(u.get("completion_tokens", 0))), data.get("model") or self.model)


def _openai_stream(self, payload: dict, headers: dict, on_text: OnText) -> Completion:
    payload = dict(payload, stream=True, stream_options={"include_usage": True})
    lines = _stream_with_retries(self._st, f"{self._base}/chat/completions", headers, payload, timeout=self._timeout,
                                 retries=self._retries, sleep=self._sleep, provider=self.name)
    text: list[str] = []
    calls: dict[int, dict] = {}
    finish, model, tin, tout = None, self.model, 0, 0
    for ev in _sse_data(lines, self.name):
        model = ev.get("model") or model
        u = ev.get("usage") or {}
        if u:
            tin, tout = int(u.get("prompt_tokens") or 0), int(u.get("completion_tokens") or 0)
        for ch in ev.get("choices") or []:
            d = ch.get("delta") or {}
            if d.get("content"):
                text.append(d["content"])
                on_text(d["content"])
            for tc in d.get("tool_calls") or []:
                i = int(tc.get("index", 0))
                c = calls.setdefault(i, {"id": None, "name": "", "args": []})
                c["id"] = tc.get("id") or c["id"]
                fn = tc.get("function") or {}
                c["name"] += fn.get("name") or ""
                c["args"].append(fn.get("arguments") or "")
            finish = ch.get("finish_reason") or finish
    blocks: list[Block] = [{"type": "text", "text": "".join(text)}] if text else []
    for i in sorted(calls):
        c = calls[i]
        try:
            args = json.loads("".join(c["args"]) or "{}")
        except json.JSONDecodeError:
            args = {}
        blocks.append({"type": "tool_use", "id": c["id"] or "call_" + secrets.token_hex(4), "name": c["name"],
                       "input": args if isinstance(args, dict) else {}})
    stop = "tool_use" if calls else ("max_tokens" if finish == "length" else "end_turn")
    return Completion(blocks, stop, _usage(self.name, tin, tout), model)


OpenAICompatProvider._stream = _openai_stream  # type: ignore[attr-defined]


# ---------------------------------------------------------------- Gemini
_GEMINI_DROP = {"additionalProperties", "$schema", "default"}


def gemini_schema(schema):
    """Gemini accepts a subset of JSON Schema: drop the keys it rejects."""
    if isinstance(schema, dict):
        return {k: gemini_schema(v) for k, v in schema.items() if k not in _GEMINI_DROP}
    if isinstance(schema, list):
        return [gemini_schema(v) for v in schema]
    return schema


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, model: str = "gemini-3.5-flash-lite", *,
                 transport: Transport = urllib_transport, timeout_s: float = 120.0, retries: int = 3,
                 sleep: Callable[[float], None] = time.sleep):
        if not api_key:
            raise ProviderError("GEMINI_API_KEY is not set")
        self._key, self.model = api_key, model
        self._t, self._timeout, self._retries, self._sleep = transport, timeout_s, retries, sleep

    @staticmethod
    def to_contents(messages: list[Message]) -> list[dict]:
        names = _ids_to_names(messages)
        out = []
        for m in messages:
            parts = []
            for b in _content(m):
                t = b.get("type")
                if t == "text" and b.get("text"):
                    parts.append({"text": b["text"]})
                elif t == "tool_use":
                    parts.append({"functionCall": {"name": b["name"], "args": b.get("input") or {}}})
                elif t == "tool_result":
                    parts.append({"functionResponse": {"name": names.get(b["tool_use_id"], "tool"),
                                                       "response": {"content": str(b.get("content", "")),
                                                                    "is_error": bool(b.get("is_error"))}}})
            if parts:
                out.append({"role": "model" if m["role"] == "assistant" else "user", "parts": parts})
        return out

    def complete(self, system, messages, tools, *, max_tokens=4096, on_text: OnText | None = None) -> Completion:
        payload: dict = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": self.to_contents(messages),
            "generationConfig": {"maxOutputTokens": max_tokens, "temperature": 0.2},
        }
        if tools:
            payload["tools"] = [{"functionDeclarations": [
                {"name": t.name, "description": t.description, "parameters": gemini_schema(t.input_schema)}
                for t in tools]}]
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        headers = {"Content-Type": "application/json", "x-goog-api-key": self._key}
        data = _post_with_retries(self._t, url, headers, payload, timeout=self._timeout, retries=self._retries,
                                  sleep=self._sleep, provider=self.name)
        try:
            parts = data["candidates"][0]["content"].get("parts") or []
        except (KeyError, IndexError, TypeError, AttributeError):
            raise ProviderError("gemini: the reply had no content") from None
        blocks: list[Block] = []
        for p in parts:
            if p.get("text"):
                blocks.append({"type": "text", "text": p["text"]})
            elif p.get("functionCall"):
                fc = p["functionCall"]
                blocks.append({"type": "tool_use", "id": "gc_" + secrets.token_hex(5), "name": fc.get("name", ""),
                               "input": fc.get("args") or {}})
        u = data.get("usageMetadata") or {}
        stop = "tool_use" if any(b["type"] == "tool_use" for b in blocks) else "end_turn"
        return Completion(blocks, stop, _usage(self.name, int(u.get("promptTokenCount", 0)),
                                               int(u.get("candidatesTokenCount", 0))), self.model)


# ---------------------------------------------------------------- Scripted (tests, demos)
Step = "list[Block] | Callable[[list[Message]], list[Block]]"


class ScriptedProvider:
    """Replies from a list. Each step is a list of blocks, or a function of the messages so far."""

    name = "scripted"

    def __init__(self, steps: Iterable, model: str = "scripted-1", stream: bool = False):
        self._steps = list(steps)
        self.model = model
        self.calls: list[dict] = []
        self.supports_stream = stream

    def complete(self, system, messages, tools, *, max_tokens=4096, on_text: OnText | None = None) -> Completion:
        self.calls.append({"system": system, "messages": json.loads(json.dumps(messages)),
                           "tools": [t.name for t in tools]})
        if not self._steps:
            return Completion([{"type": "text", "text": "Done."}], "end_turn", _usage(self.name, 10, 2), self.model)
        step = self._steps.pop(0)
        if isinstance(step, Exception):
            raise step
        blocks = step(messages) if callable(step) else step
        blocks = [dict(b) for b in blocks]
        for b in blocks:
            if b.get("type") == "tool_use" and not b.get("id"):
                b["id"] = "tu_" + secrets.token_hex(4)
            if on_text is not None and b.get("type") == "text":
                for word in b["text"].split(" "):
                    on_text(word + " ")
        tin = sum(len(json.dumps(m)) for m in messages) // 4 + len(system) // 4
        tout = sum(len(json.dumps(b)) for b in blocks) // 4
        stop = "tool_use" if any(b.get("type") == "tool_use" for b in blocks) else "end_turn"
        return Completion(blocks, stop, _usage(self.name, tin, tout), self.model)


def tool_use(name: str, **inp) -> Block:
    return {"type": "tool_use", "id": "", "name": name, "input": inp}


def text(t: str) -> Block:
    return {"type": "text", "text": t}


# ---------------------------------------------------------------- choose
FAST_MODELS = {"anthropic": "claude-haiku-5-5", "gemini": "gemini-2.5-flash-lite", "openai": "gpt-4.1-nano"}


def pick_fast_provider(main: "Provider", env: dict | None = None) -> "Provider | None":
    """A faster, cheaper model for read-only sub-agents: ATLAS_SMALL_MODEL, else the provider's small model."""
    env = os.environ if env is None else env
    model = env.get("ATLAS_SMALL_MODEL") or FAST_MODELS.get(main.name)
    if not model or model == main.model:
        return None
    try:
        return pick_provider(env, provider=main.name, model=model)
    except ProviderError:
        return None


def pick_provider(env: dict | None = None, *, provider: str | None = None, model: str | None = None) -> Provider:
    env = os.environ if env is None else env
    choice = (provider or env.get("ATLAS_PROVIDER") or "").strip().lower()
    model = model or env.get("ATLAS_MODEL") or None
    if not choice:
        if env.get("ANTHROPIC_API_KEY"):
            choice = "anthropic"
        elif env.get("GEMINI_API_KEY"):
            choice = "gemini"
        elif env.get("OPENAI_API_KEY"):
            choice = "openai"
        else:
            choice = "ollama"
    if choice == "anthropic":
        return AnthropicProvider(env.get("ANTHROPIC_API_KEY", ""), model or "claude-sonnet-5-5",
                                 base_url=env.get("ANTHROPIC_BASE_URL") or "https://api.anthropic.com")
    if choice == "gemini":
        return GeminiProvider(env.get("GEMINI_API_KEY", ""), model or env.get("GEMINI_MODEL") or "gemini-3.5-flash-lite")
    if choice == "openai":
        if not env.get("OPENAI_API_KEY"):
            raise ProviderError("OPENAI_API_KEY is not set")
        return OpenAICompatProvider(env.get("OPENAI_API_KEY"), model or "gpt-4.1-mini",
                                    base_url=env.get("OPENAI_BASE_URL") or "https://api.openai.com/v1")
    if choice == "ollama":
        return OpenAICompatProvider(None, model or "qwen2.5-coder:7b", name="ollama",
                                    base_url=env.get("OLLAMA_BASE_URL") or "http://localhost:11434/v1")
    raise ProviderError(f"unknown provider {choice!r}; use anthropic, gemini, openai or ollama")
