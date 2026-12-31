"""GeminiModel: key from GEMINI_API_KEY, model id from GEMINI_MODEL. No live call in tests."""
from __future__ import annotations

import base64
import http.client
import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Callable, Iterator

from .base import (CallTimeout, ModelError, ModelResult, Passage, call_with_timeout,
                   estimate_tokens, log_call, log_failure, now_ms)

# transport(url, headers, body_bytes, timeout_s) -> (status, parsed_json_dict)
Transport = Callable[[str, dict, bytes, float], tuple[int, dict]]
# stream_transport(url, headers, body_bytes, timeout_s) -> (status, iterator of parsed SSE data dicts).
# The iterator must release the connection when it is closed or ends.
StreamTransport = Callable[[str, dict, bytes, float], tuple[int, Iterator[dict]]]

BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
STREAM_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse"
PRICE_IN_PER_1K = 0.0001   # estimates only; the free tier costs nothing
PRICE_OUT_PER_1K = 0.0004
DEFAULT_MODEL = "gemini-3.5-flash-lite"   # Google routes gemini-2.5-flash here since 2026-12-01
DEFAULT_MAX_OUTPUT_TOKENS = 512
_MODEL_ID = re.compile(r"^[A-Za-z0-9._-]+$")
# Network-layer failures worth a retry (truncated body, reset, timeout, bad JSON ...).
_RETRYABLE_TRANSPORT = (http.client.HTTPException, OSError, ValueError)


_CODE = re.compile(r"^[A-Z][A-Z0-9_]{2,60}$")


def why_refused(raw: bytes) -> str:
    """Google's reason codes from an error body, like "PERMISSION_DENIED/SERVICE_DISABLED". Only code words: the message can hold a
    project number or a part of the key."""
    try:
        err = json.loads(raw.decode("utf-8"))
        err = (err[0] if isinstance(err, list) else err)["error"]
        said = [err.get("status"), *[d.get("reason") for d in err.get("details") or [] if isinstance(d, dict)]]
        words = str(err.get("message") or "").lower()
    except (ValueError, KeyError, IndexError, TypeError, AttributeError):
        return ""
    codes = [x for x in dict.fromkeys(said) if isinstance(x, str) and _CODE.match(x)]
    if "leaked" in words:                    # Google has no code word for it
        codes.append("KEY_REPORTED_LEAKED")
    elif "denied access" in words:
        codes.append("PROJECT_DENIED")
    return "/".join(codes)[:160]


def _why(e: urllib.error.HTTPError) -> str:
    """The reason codes of a refused call. Always releases the connection."""
    try:
        return why_refused(e.read(20_000))
    except (http.client.HTTPException, OSError, ValueError, AttributeError, KeyError):   # no body, or it broke off
        return ""
    finally:
        e.close()


def urllib_transport(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, dict]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 fixed https URL
            return r.status, json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        why = _why(e)
        return e.code, {"_why": why} if why else {}


def urllib_stream_transport(url: str, headers: dict, body: bytes, timeout: float) -> tuple[int, Iterator[dict]]:
    """Server-sent events: one JSON object per `data:` line. `timeout` bounds each socket read."""
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        r = urllib.request.urlopen(req, timeout=timeout)  # noqa: S310 fixed https URL
    except urllib.error.HTTPError as e:
        why = _why(e)
        return e.code, iter([{"_why": why}] if why else [])

    def events() -> Iterator[dict]:
        try:
            for raw in r:
                line = raw.decode("utf-8").strip()
                if line.startswith("data:"):
                    yield json.loads(line[5:].strip())
        finally:
            r.close()
    return r.status, events()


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
        # Copied with a space, a line end or quotes around it, Google refuses a good key
        key = env.get("GEMINI_API_KEY", "").strip().strip("\"'").strip()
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

    def __init__(self, *, transport: Transport = urllib_transport,
                 stream_transport: StreamTransport = urllib_stream_transport, timeout_s: float = 15.0,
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
        # True after Google answered 401 or 403 (the key is wrong, restricted, or the API is not enabled for it);
        # cleared by the next good call. The status route shows it, so "quoted, no AI" is explained instead of silent.
        self.key_rejected = False
        self.refused_why = ""          # Google's reason code of the last refusal, for the log and for admins
        self._transport, self._timeout, self._retries = transport, timeout_s, retries
        self._stream_transport = stream_transport
        self._backoff, self._sleep, self._clock = backoff_s, sleep, clock

    def generate_text(self, prompt: str, *, prompt_version: str, passages: tuple[Passage, ...] = (),
                      deadline: float | None = None) -> ModelResult:
        """An answer for a reader: plain text. generate() asks for JSON (the intent agent parses it); in JSON mode
        the refusal word comes back quoted or wrapped and is no longer recognised as a refusal."""
        return self.generate(prompt, prompt_version=prompt_version, passages=passages, deadline=deadline, as_json=False)

    def generate(self, prompt: str, *, prompt_version: str,
                 passages: tuple[Passage, ...] = (),
                 deadline: float | None = None, as_json: bool = True,
                 image: tuple[str, bytes] | None = None, max_out: int | None = None) -> ModelResult:
        if self._key and self.name:
            self._breaker_check()
        try:
            res = self._generate(prompt, prompt_version, deadline, as_json, image, max_out)
        except ModelError as e:
            if e.status in (401, 403):
                self.key_rejected = True
            # Our own deadline running out and a 4xx (our request) are not provider health.
            if (getattr(e, "reason", "") != "deadline"
                    and not (e.status and 400 <= e.status < 500 and e.status != 429)):
                self._breaker_record(False)
            raise
        self.key_rejected = False
        self._breaker_record(True)
        return res

    def generate_more(self, prompt: str, *, prompt_version: str, deadline: float | None = None,
                      image: tuple[str, bytes] | None = None, max_out: int = 2048) -> ModelResult:
        """Plain text with room for a longer reply, and with a picture (media type, bytes) when there is one."""
        return self.generate(prompt, prompt_version=prompt_version, deadline=deadline, as_json=False, image=image, max_out=max_out)

    def _refused(self, fail, status: int, why: str) -> ModelError:
        if status in (400, 401, 403):
            self.refused_why = why
        return fail(f"http_{status}" + (f":{why}" if why else ""), f"gemini http {status}", 401 if "API_KEY_INVALID" in why else status)

    def _health_failure(self, e: ModelError) -> None:
        # Our own deadline running out and a 4xx (our request) are not provider health.
        if (getattr(e, "reason", "") != "deadline"
                and not (e.status and 400 <= e.status < 500 and e.status != 429)):
            self._breaker_record(False)

    def stream(self, prompt: str, *, prompt_version: str,
               passages: tuple[Passage, ...] = (),
               deadline: float | None = None) -> Iterator[str | ModelResult]:
        """Live text pieces from streamGenerateContent (SSE), then the ModelResult. Same key, model
        id, deadline, retry (only before the first piece) and circuit breaker rules as generate().
        Plain text output (no JSON mime type): the pieces are shown to the reader as they come."""
        if self._key and self.name:
            self._breaker_check()
        inner = self._stream(prompt, prompt_version, deadline)
        try:
            for item in inner:
                yield item
        except ModelError as e:
            if e.status in (401, 403):
                self.key_rejected = True
            self._health_failure(e)
            raise
        finally:
            inner.close()   # an early close by the consumer reaches the HTTP stream at once
        self.key_rejected = False
        self._breaker_record(True)

    def _stream(self, prompt: str, prompt_version: str, deadline: float | None) -> Iterator[str | ModelResult]:
        if not self._key or not self.name:
            raise ModelError("GEMINI_API_KEY or GEMINI_MODEL not set")
        if not _MODEL_ID.match(self.name):
            raise ModelError("GEMINI_MODEL has characters that are not allowed")
        url = STREAM_URL.format(model=self.name)
        headers = {"Content-Type": "application/json", "x-goog-api-key": self._key}
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": self._temp, "maxOutputTokens": self._max_out},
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
        while True:  # open the stream; retried like generate() while nothing has been read
            rem = remaining()
            if rem <= 0:
                raise fail("deadline", "deadline reached before the call")
            timeout = min(self._timeout, rem)
            status, events, retry_reason = 0, iter(()), ""
            try:
                status, events = call_with_timeout(
                    lambda: self._stream_transport(url, headers, body, timeout), timeout)
            except CallTimeout:
                raise fail("deadline", "deadline reached during the call") from None
            except ModelError:
                raise fail("transport", "transport failed") from None
            except _RETRYABLE_TRANSPORT as e:
                retry_reason = f"transport_{type(e).__name__}"
            if not retry_reason:
                if status == 200:
                    break
                why = next((str(x.get("_why") or "") for x in events if isinstance(x, dict)), "")
                getattr(events, "close", lambda: None)()
                if not (status == 429 or 500 <= status < 600):
                    raise self._refused(fail, status, why)
                retry_reason = f"http_{status}"
            if attempt >= self._retries:
                raise fail(retry_reason, f"gemini failed: {retry_reason}", status or None)
            delay = self._backoff * (2 ** attempt)
            if delay >= remaining():
                raise fail("deadline", "no time left for another attempt")
            self._sleep(delay)
            attempt += 1
        parts: list[str] = []
        usage: dict = {}
        try:
            for data in events:
                if remaining() <= 0:
                    raise fail("deadline", "deadline reached during the stream")
                try:
                    cand = (data.get("candidates") or [{}])[0]
                    pieces = [p.get("text") for p in (cand.get("content") or {}).get("parts") or []]
                except (AttributeError, TypeError):
                    raise fail("bad_reply", "gemini stream chunk had no text") from None
                if isinstance(data.get("usageMetadata"), dict):
                    usage = data["usageMetadata"]
                for piece in pieces:
                    if isinstance(piece, str) and piece:
                        parts.append(piece)
                        yield piece
        except ModelError:
            raise
        except _RETRYABLE_TRANSPORT as e:
            raise fail(f"transport_{type(e).__name__}", "gemini stream broke") from None
        finally:
            getattr(events, "close", lambda: None)()
        text = "".join(parts)
        if not text:
            raise fail("bad_reply", "gemini reply had no text")
        try:
            tin = int(usage.get("promptTokenCount", estimate_tokens(prompt)))
            tout = int(usage.get("candidatesTokenCount", estimate_tokens(text)))
        except (TypeError, ValueError, AttributeError):
            tin, tout = estimate_tokens(prompt), estimate_tokens(text)
        cost = tin / 1000 * PRICE_IN_PER_1K + tout / 1000 * PRICE_OUT_PER_1K
        res = ModelResult(text, self.name, prompt_version, tin, tout, now_ms() - t0, cost,
                          "retried_ok" if attempt else "ok", meta={"retries": attempt, "streamed": True})
        log_call(res)
        yield res

    def _generate(self, prompt: str, prompt_version: str, deadline: float | None, as_json: bool = True,
                  image: tuple[str, bytes] | None = None, max_out: int | None = None) -> ModelResult:
        if not self._key or not self.name:
            raise ModelError("GEMINI_API_KEY or GEMINI_MODEL not set")
        if not _MODEL_ID.match(self.name):
            raise ModelError("GEMINI_MODEL has characters that are not allowed")
        url = BASE_URL.format(model=self.name)
        headers = {"Content-Type": "application/json", "x-goog-api-key": self._key}
        picture = [{"inline_data": {"mime_type": image[0], "data": base64.b64encode(image[1]).decode("ascii")}}] if image else []
        body = json.dumps({
            "contents": [{"parts": [*picture, {"text": prompt}]}],
            "generationConfig": {**({"responseMimeType": "application/json"} if as_json else {}),
                                 "temperature": self._temp,
                                 "maxOutputTokens": max_out or self._max_out},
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
                    raise self._refused(fail, status, str(data.get("_why") or "") if isinstance(data, dict) else "")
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
