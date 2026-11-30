"""GeminiModel: key from GEMINI_API_KEY, model id from GEMINI_MODEL. No live call in tests."""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from typing import Callable

from .base import (ModelError, ModelResult, Passage, estimate_tokens, log_call, log_failure,
                   now_ms)

# transport(url, headers, body_bytes, timeout_s) -> (status, parsed_json_dict)
Transport = Callable[[str, dict, bytes, float], tuple[int, dict]]

BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
PRICE_IN_PER_1K = 0.0001   # estimates only; the free tier costs nothing
PRICE_OUT_PER_1K = 0.0004


def urllib_transport(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, dict]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 fixed https URL
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        return e.code, {}
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise ModelError(f"transport error: {type(e).__name__}") from None


class GeminiModel:
    def __init__(self, *, transport: Transport = urllib_transport, timeout_s: float = 15.0,
                 retries: int = 2, backoff_s: float = 1.0,
                 sleep: Callable[[float], None] = time.sleep,
                 api_key: str | None = None, model_id: str | None = None):
        self._key = api_key or os.environ.get("GEMINI_API_KEY", "")
        self.name = model_id or os.environ.get("GEMINI_MODEL", "")
        self._transport, self._timeout, self._retries = transport, timeout_s, retries
        self._backoff, self._sleep = backoff_s, sleep

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = ()) -> ModelResult:
        if not self._key or not self.name:
            raise ModelError("GEMINI_API_KEY or GEMINI_MODEL not set")
        url = BASE_URL.format(model=self.name)
        headers = {"Content-Type": "application/json", "x-goog-api-key": self._key}
        body = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode("utf-8")
        t0 = now_ms()
        attempt = 0
        while True:
            try:
                status, data = self._transport(url, headers, body, self._timeout)
            except ModelError:
                log_failure(self.name, prompt_version, now_ms() - t0, "transport")
                raise
            if status == 200:
                break
            retryable = status == 429 or 500 <= status < 600
            if retryable and attempt < self._retries:
                self._sleep(self._backoff * (2 ** attempt))
                attempt += 1
                continue
            log_failure(self.name, prompt_version, now_ms() - t0, f"http_{status}")
            raise ModelError(f"gemini http {status}", status=status)
        try:
            text = data["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError, TypeError):
            log_failure(self.name, prompt_version, now_ms() - t0, "bad_reply")
            raise ModelError("gemini reply had no text") from None
        usage = data.get("usageMetadata", {})
        tin = int(usage.get("promptTokenCount", estimate_tokens(prompt)))
        tout = int(usage.get("candidatesTokenCount", estimate_tokens(text)))
        cost = tin / 1000 * PRICE_IN_PER_1K + tout / 1000 * PRICE_OUT_PER_1K
        res = ModelResult(text, self.name, prompt_version, tin, tout, now_ms() - t0, cost,
                          "retried_ok" if attempt else "ok", meta={"retries": attempt})
        log_call(res)
        return res
