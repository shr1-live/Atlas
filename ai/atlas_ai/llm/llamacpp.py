"""LlamaCppModel: a local model through llama.cpp's own server (`llama-server`), POST /v1/chat/completions as a stream.

Why next to Ollama: a strongly compressed (2-bit) model often runs in llama.cpp first. Start the server yourself, for example
`llama-server -m model.gguf --port 8080`, then set LLAMACPP_MODEL. Same rules as Ollama: the address comes only from env
LLAMACPP_URL (default http://127.0.0.1:8080), never from a request, and must be this machine. No text is logged.
"""
from __future__ import annotations

import http.client
import json
import os
import time
from typing import Iterator

from .base import CallTimeout, ModelError, ModelResult, Passage, call_with_timeout, estimate_tokens, log_call, log_failure, now_ms
from .ollama import _MODEL_ID, SYSTEM_MESSAGE, _env_num, parse_base_url

DEFAULT_URL = "http://127.0.0.1:8080"
_BROKEN = (http.client.HTTPException, OSError, ValueError)
_MAX_LINE = 1_000_000


class LlamaCppModel:
    provider_id = "llamacpp"
    pieces_are_tokens = True

    @classmethod
    def from_env(cls, env=None) -> "LlamaCppModel | None":
        """None unless LLAMACPP_MODEL is set (never picked silently)."""
        env = os.environ if env is None else env
        model = (env.get("LLAMACPP_MODEL") or "").strip()
        if not model:
            return None
        return cls(model, env.get("LLAMACPP_URL") or DEFAULT_URL,
                   timeout_s=_env_num(env, "LLAMACPP_TIMEOUT_S", 120.0, float),
                   max_output_tokens=_env_num(env, "LLAMACPP_MAX_OUTPUT_TOKENS", 512, int))

    def __init__(self, model_id: str, base_url: str = DEFAULT_URL, *, timeout_s: float = 120.0, max_output_tokens: int = 512):
        if not _MODEL_ID.match(model_id or ""):
            raise ModelError("LLAMACPP_MODEL has characters that are not allowed")
        try:
            self._tls, self._host, self._port = parse_base_url(base_url, allow_remote=False)
        except ModelError as e:
            raise ModelError(str(e).replace("OLLAMA_URL", "LLAMACPP_URL").split(" (set ")[0]) from None
        self.name, self._timeout, self._max_out = model_id, timeout_s, max_output_tokens

    def _connect(self, timeout: float) -> http.client.HTTPConnection:
        return (http.client.HTTPSConnection if self._tls else http.client.HTTPConnection)(self._host, self._port, timeout=timeout)

    def probe(self, timeout: float = 1.0) -> list[str]:
        """GET /health. The server holds one loaded model, so a healthy server means the configured model answers."""
        conn = self._connect(timeout)
        try:
            conn.request("GET", "/health")
            if conn.getresponse().status != 200:      # 503 while the model is still loading
                raise ModelError("llama-server is not ready")
            return [self.name]
        except _BROKEN:
            raise ModelError("llama-server is not reachable") from None
        finally:
            conn.close()

    def generate(self, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        for item in self.stream(prompt, prompt_version=prompt_version, passages=passages, deadline=deadline):
            if isinstance(item, ModelResult):
                return item
        raise ModelError("llama-server reply had no text")

    def stream(self, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
               deadline: float | None = None) -> Iterator[str | ModelResult]:
        t0 = now_ms()
        end = time.monotonic() + self._timeout if deadline is None else min(deadline, time.monotonic() + self._timeout)

        def fail(reason: str, status: int | None = None) -> ModelError:
            log_failure(self.name, prompt_version, now_ms() - t0, reason)
            return ModelError(f"llama-server failed: {reason}", status=status)

        body = json.dumps({"model": self.name, "stream": True, "temperature": 0, "max_tokens": self._max_out,
                           "stream_options": {"include_usage": True},
                           "messages": [{"role": "system", "content": SYSTEM_MESSAGE}, {"role": "user", "content": prompt}]}).encode()
        left = end - time.monotonic()
        if left <= 0:
            raise fail("deadline")
        conn = self._connect(left)

        def open_():
            conn.request("POST", "/v1/chat/completions", body=body, headers={"Content-Type": "application/json"})
            return conn.getresponse()

        parts: list[str] = []
        usage: dict = {}
        first = None
        try:
            resp = call_with_timeout(open_, left)
            if resp.status != 200:
                raise fail(f"http_{resp.status}", resp.status)
            finished = False
            while True:
                if time.monotonic() >= end:
                    raise fail("deadline")
                if conn.sock is not None:
                    conn.sock.settimeout(max(0.05, end - time.monotonic()))    # a stalled server cannot go past the deadline
                raw = resp.readline(_MAX_LINE)
                if not raw:
                    break
                line = raw.decode("utf-8").strip()
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    finished = True
                    break
                obj = json.loads(data)
                if obj.get("error"):
                    raise fail("model_error")          # its text is not repeated
                usage = obj.get("usage") or usage
                if (obj.get("choices") or [{}])[0].get("finish_reason") == "length":
                    raise fail("cut_off")              # half a sentence can say the opposite
                piece = ((obj.get("choices") or [{}])[0].get("delta") or {}).get("content")
                if isinstance(piece, str) and piece:
                    first = first or time.monotonic()
                    parts.append(piece)
                    yield piece
            if not finished:
                raise fail("stream_broke")             # half an answer is not an answer
        except CallTimeout:
            raise fail("deadline") from None
        except (*_BROKEN, AttributeError, TypeError, IndexError, KeyError) as e:
            raise fail(f"transport_{type(e).__name__}") from None
        finally:
            conn.close()
        text = "".join(parts)
        if not text:
            raise fail("no_text")
        tout = usage.get("completion_tokens") if isinstance(usage.get("completion_tokens"), int) else len(parts)
        tin = usage.get("prompt_tokens") if isinstance(usage.get("prompt_tokens"), int) else estimate_tokens(prompt)
        span = time.monotonic() - (first or time.monotonic())
        res = ModelResult(text, self.name, prompt_version, tin, tout, now_ms() - t0, 0.0, "ok",
                          meta={"streamed": True, "tokens_per_s": round(tout / span, 2) if span > 0.05 else None})
        log_call(res)
        yield res
