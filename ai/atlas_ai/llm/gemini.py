"""GeminiModel: key from GEMINI_API_KEY, model id from GEMINI_MODEL. No live call in tests."""
from __future__ import annotations

import http.client
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Callable

from .base import (CallTimeout, ModelError, ModelResult, Passage, call_with_timeout,
                   estimate_tokens, log_call, log_failure, now_ms)

# transport(url, headers, body_bytes, timeout_s) -> (status, parsed_json_dict)
Transport = Callable[[str, dict, bytes, float], tuple[int, dict]]

BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
PRICE_IN_PER_1K = 0.0001   # estimates only; the free tier costs nothing
PRICE_OUT_PER_1K = 0.0004
DEFAULT_MODEL = "gemini-2.5-flash"
DEFAULT_MAX_OUTPUT_TOKENS = 512
_MODEL_ID = re.compile(r"^[A-Za-z0-9._-]+$")
# Network-layer failures worth a retry (truncated body, reset, timeout, bad JSON ...).
_RETRYABLE_TRANSPORT = (http.client.HTTPException, OSError, ValueError)


def urllib_transport(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, dict]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 fixed https URL
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return e.code, {}
        finally:
            e.close()  # release the connection


def _env_num(env, name: str, default, cast):
    raw = env.get(name)
    if raw is None or raw == "":
        return default
    try:
        return cast(raw)
    except ValueError:
        raise ModelError(f"{name} is not a valid number") from None  # never echo the value


class GeminiModel:
    @classmethod
    def from_env(cls, env=None, **kw) -> "GeminiModel | None":
        """Build from env; None when GEMINI_API_KEY is not set. The key is read, never logged."""
        env = os.environ if env is None else env
        key = env.get("GEMINI_API_KEY", "")
        if not key:
            return None
        return cls(
            api_key=key, model_id=env.get("GEMINI_MODEL") or DEFAULT_MODEL,
            max_output_tokens=_env_num(env, "GEMINI_MAX_OUTPUT_TOKENS", DEFAULT_MAX_OUTPUT_TOKENS, int),
            timeout_s=_env_num(env, "GEMINI_TIMEOUT_S", 15.0, float),
            retries=_env_num(env, "GEMINI_RETRIES", 2, int),
            breaker_failures=_env_num(env, "GEMINI_BREAKER_FAILURES", 5, int),
            breaker_cooldown_s=_env_num(env, "GEMINI_BREAKER_COOLDOWN_S", 30.0, float), **kw)

    def _breaker_check(self) -> None:
        with self._br_lock:
            if self._br_fails >= self._br_n:
                now = self._clock()
                if now < self._br_open_until:
                    raise ModelError("gemini circuit open: too many recent failures")
                self._br_open_until = now + self._br_cool  # half-open: one trial, others wait

    def _breaker_record(self, ok: bool) -> None:
        with self._br_lock:
            if ok:
                self._br_fails = 0
                return
            self._br_fails += 1
            if self._br_fails >= self._br_n:
                self._br_open_until = self._clock() + self._br_cool

    @property
    def circuit_open(self) -> bool:
        with self._br_lock:
            return self._br_fails >= self._br_n and self._clock() < self._br_open_until

    def __init__(self, *, transport: Transport = urllib_transport, timeout_s: float = 15.0,
                 retries: int = 2, backoff_s: float = 1.0,
                 sleep: Callable[[float], None] = time.sleep,
                 clock: Callable[[], float] = time.monotonic,
                 api_key: str | None = None, model_id: str | None = None,
                 max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS, temperature: float = 0.0,
                 breaker_failures: int = 5, breaker_cooldown_s: float = 30.0):
        self._key = api_key or os.environ.get("GEMINI_API_KEY", "")
        self.name = model_id or os.environ.get("GEMINI_MODEL", "")
        self._max_out, self._temp = max_output_tokens, temperature
        # Circuit breaker: opens after N consecutive failed calls, fails fast until the cooldown
        # ends, then lets one trial call through (half-open).
        self._br_n, self._br_cool = breaker_failures, breaker_cooldown_s
        self._br_fails, self._br_open_until = 0, 0.0
        self._br_lock = threading.Lock()
        self._transport, self._timeout, self._retries = transport, timeout_s, retries
        self._backoff, self._sleep, self._clock = backoff_s, sleep, clock

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = (),
                 deadline: float | None = None) -> ModelResult:
        if self._key and self.name:
            self._breaker_check()
        try:
            res = self._generate(prompt, prompt_version, deadline)
        except ModelError as e:
            # Our own deadline running out and a 4xx (our request) are not provider health.
            if (getattr(e, "reason", "") != "deadline"
                    and not (e.status and 400 <= e.status < 500 and e.status != 429)):
                self._breaker_record(False)
            raise
        self._breaker_record(True)
        return res

    def _generate(self, prompt: str, prompt_version: str, deadline: float | None) -> ModelResult:
        if not self._key or not self.name:
            raise ModelError("GEMINI_API_KEY or GEMINI_MODEL not set")
        if not _MODEL_ID.match(self.name):
            raise ModelError("GEMINI_MODEL has characters that are not allowed")
        url = BASE_URL.format(model=self.name)
        headers = {"Content-Type": "application/json", "x-goog-api-key": self._key}
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json",
                                 "temperature": self._temp,
                                 "maxOutputTokens": self._max_out},
        }).encode("utf-8")
        t0 = now_ms()

        def remaining() -> float:
            return float("inf") if deadline is None else deadline - self._clock()

        def fail(reason: str, msg: str, status: int | None = None) -> ModelError:
            log_failure(self.name, prompt_version, now_ms() - t0, reason)
            err = ModelError(msg, status=status)
            err.reason = reason  # type: ignore[attr-defined]
            return err

        attempt = 0
        while True:
            rem = remaining()
            if rem <= 0:
                raise fail("deadline", "deadline reached before the call")
            timeout = min(self._timeout, rem)
            status, data, retry_reason = 0, {}, ""
            try:
                status, data = call_with_timeout(
                    lambda: self._transport(url, headers, body, timeout), timeout)
            except CallTimeout:
                # A hung call is not retried (existing contract, test_llm_agent_edges): the worker
                # thread cannot be killed, and the agent falls back to the extractive answer.
                raise fail("deadline", "deadline reached during the call") from None
            except ModelError:
                raise fail("transport", "transport failed") from None
            except _RETRYABLE_TRANSPORT as e:
                retry_reason = f"transport_{type(e).__name__}"
            if not retry_reason:
                if status == 200:
                    break
                if not (status == 429 or 500 <= status < 600):
                    raise fail(f"http_{status}", f"gemini http {status}", status)
                retry_reason = f"http_{status}"
            if attempt >= self._retries:
                raise fail(retry_reason, f"gemini failed: {retry_reason}", status or None)
            delay = self._backoff * (2 ** attempt)
            if delay >= remaining():  # never sleep past the budget
                raise fail("deadline", "no time left for another attempt")
            self._sleep(delay)
            attempt += 1
        try:
            text = data["candidates"][0]["content"]["parts"][0]["text"]
            if not isinstance(text, str):
                raise TypeError
        except (KeyError, IndexError, TypeError):
            raise fail("bad_reply", "gemini reply had no text") from None
        usage = data.get("usageMetadata", {})
        try:
            tin = int(usage.get("promptTokenCount", estimate_tokens(prompt)))
            tout = int(usage.get("candidatesTokenCount", estimate_tokens(text)))
        except (TypeError, ValueError, AttributeError):
            tin, tout = estimate_tokens(prompt), estimate_tokens(text)
        cost = tin / 1000 * PRICE_IN_PER_1K + tout / 1000 * PRICE_OUT_PER_1K
        res = ModelResult(text, self.name, prompt_version, tin, tout, now_ms() - t0, cost,
                          "retried_ok" if attempt else "ok", meta={"retries": attempt})
        log_call(res)
        return res
