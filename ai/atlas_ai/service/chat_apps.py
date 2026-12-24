"""Ask Atlas from Slack or Microsoft Teams. Off unless the secret of that app is set in the host's settings.

- Slack: a slash command posts to POST /v1/chat/slack. Atlas answers at once ("Looking...") and sends the real answer to
  Slack's reply address when it is ready. Only the person who asked sees it.
- Teams: an outgoing webhook posts to POST /v1/chat/teams and waits about five seconds, so the answer always quotes the
  documents (no AI model). Everyone in the channel sees it.

A chat app does not prove which Atlas user is asking. So both see ONLY documents shared with the whole company, for everyone in
that workspace or team. Every message is checked with the app's secret (HMAC over the exact bytes) before it is read.
"""
from __future__ import annotations

import base64
import contextlib
import hashlib
import hmac
import html
import json
import logging
import re
import threading
import time
import urllib.request
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlsplit

from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool

from .auth import Caller
from .errors import ApiError
from .fix_jobs import quoted_text

log = logging.getLogger("atlas_ai.service")
MAX_AGE_S = 300
MAX_WAITING = 4                  # Slack answers being written at the same moment
DAILY_KEY = "chat-q"
HELP = "Ask a question about the company documents, for example: how many leave days do I get?"
NOTHING = "I could not find that in the documents shared with the whole company. Sign in to Atlas to search your own team's documents too."
_USER = re.compile(r"[^A-Za-z0-9_-]")
_TAG = re.compile(r"<at\b[^>]*>.*?</at>|<[^>]{1,200}>", re.IGNORECASE | re.DOTALL)


def slack_ok(secret: str, body: bytes, stamp: str | None, signature: str | None, now: float | None = None) -> bool:
    if not secret or not signature or not stamp or not re.fullmatch(r"\d{1,12}", stamp):
        return False
    if abs((time.time() if now is None else now) - int(stamp)) > MAX_AGE_S:      # an old message played again
        return False
    want = "v0=" + hmac.new(secret.encode(), b"v0:" + stamp.encode() + b":" + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want.encode(), signature.encode("utf-8", "replace"))


def teams_ok(token: str, body: bytes, authorization: str | None) -> bool:
    if not token or not authorization or not authorization.startswith("HMAC "):
        return False
    want = base64.b64encode(hmac.new(base64.b64decode(token), body, hashlib.sha256).digest())
    return hmac.compare_digest(want, authorization[5:].strip().encode("utf-8", "replace"))


def slack_reply_url(raw: str) -> str | None:
    """Only Slack's own reply address: the answer is never sent anywhere else."""
    try:
        u = urlsplit(raw)
        ok = u.scheme == "https" and u.hostname == "hooks.slack.com" and u.port in (None, 443) and not u.username
    except ValueError:
        return None
    return raw if ok else None


def _too_old(stamp) -> bool:
    try:
        at = datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
        return abs((datetime.now(timezone.utc) - at).total_seconds()) > MAX_AGE_S
    except (ValueError, TypeError):
        return True


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


def post_to_slack(url: str, payload: dict) -> None:
    req = urllib.request.Request(url, json.dumps(payload).encode(), {"Content-Type": "application/json"}, method="POST")
    urllib.request.build_opener(_NoRedirect).open(req, timeout=10).close()


def install(app: FastAPI, svc, *, caller_ip, failures, pipeline, choice, log_answer, fixes, send=None) -> None:
    s = svc.settings
    waiting = threading.BoundedSemaphore(MAX_WAITING)

    seen: dict[str, float] = {}

    def repeated(signature: str) -> bool:
        """The same signed message again inside its five minutes: a copy, not a new question."""
        now = time.time()
        for k in [k for k, t in seen.items() if now - t > 2 * MAX_AGE_S]:
            del seen[k]
        old = signature in seen
        seen[signature] = now
        return old

    def refuse(request: Request):
        failures.record(caller_ip(request))
        raise ApiError(401, "unauthorized", "The message could not be verified.")

    def not_blocked(request: Request) -> None:
        wait = failures.blocked(caller_ip(request))
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many failed messages.", headers={"Retry-After": str(int(wait) + 1)})

    def person(app_name: str, raw) -> Caller:
        # no departments: the access rule inside the search then leaves only documents for the whole company
        return Caller(f"{app_name}-{_USER.sub('', str(raw or 'unknown'))[:48] or 'unknown'}", "employee", ())

    def allowed(c: Caller) -> str | None:
        if svc.limiter.hit(f"ask:{c.user_id}", s.ask_per_minute, 60.0) is not None:
            return "That is a lot of questions. Wait a minute and try again."
        if not svc.daily.try_take(DAILY_KEY, s.chat_daily_questions):
            return "Atlas has answered all its chat questions for today. Use the Atlas website, or try again tomorrow."
        return None

    def words(out) -> str:
        if out.refused or not out.answer:
            return NOTHING
        lines = [f"[{x['n']}] {x['title']}" + (f", page {x['page']}" if "page" in x else "")
                 + (" (past its review day)" if x.get("review") == "overdue" else "") for x in out.sources]
        return out.answer + ("\n\nSources:\n" + "\n".join(lines) if lines else "")

    if s.slack_signing_secret:
        @app.post("/v1/chat/slack")
        async def slack(request: Request):
            not_blocked(request)
            body = await request.body()
            if not slack_ok(s.slack_signing_secret, body, request.headers.get("x-slack-request-timestamp"),
                            request.headers.get("x-slack-signature")):
                refuse(request)
            form = {k: v[0] for k, v in parse_qs(body.decode("utf-8", "replace")).items()}
            if form.get("ssl_check") == "1":
                return {}
            c = person("slack", form.get("user_id"))
            request.state.log["user_id"] = c.user_id
            raw = html.unescape(form.get("text", ""))[:2_000]
            q = " ".join(raw.split())[:500]
            url = slack_reply_url(form.get("response_url", ""))

            def private(text: str) -> dict:
                return {"response_type": "ephemeral", "text": html.escape(text, quote=False)}   # & < > start links and mentions in Slack
            if len(q) < 2 or url is None:
                return private(HELP)
            copy = repeated(request.headers["x-slack-signature"])
            fix = await run_in_threadpool(lambda: fixes.answer(raw, c, copy=copy, request_id=request.state.request_id,
                                                               reply=lambda t: (send or post_to_slack)(url, private(t))))
            if fix is not None:
                return private(fix)
            if copy:
                return private("This question was already sent.")
            if not waiting.acquire(blocking=False):      # before the daily count: "busy" costs nothing
                return private("Atlas is busy. Try again in a minute.")
            try:
                stop = await run_in_threadpool(allowed, c)
            except BaseException:
                waiting.release()
                raise
            if stop:
                waiting.release()
                return private(stop)
            rid = request.state.request_id

            def work() -> None:
                try:
                    try:
                        t0 = time.perf_counter()
                        out = pipeline.run(q, c, model=choice[0], provider=choice[1])
                        text = words(out)
                        with contextlib.suppress(Exception):      # counting must not cost the person the answer
                            svc.stats_log.write(kind="ask", outcome="refused" if out.refused else "answered", reason=out.reason,
                                                latency_ms=(time.perf_counter() - t0) * 1000, used_model=out.generator == "llm",
                                                model_calls=out.extra_model_calls + (1 if out.generator == "llm" or out.fallback_reason else 0),
                                                http_status=200, request_id=rid)
                    except Exception as e:  # noqa: BLE001
                        log.error("slack answer failed type=%s", type(e).__name__)
                        text = "Something went wrong. Try again later."
                    (send or post_to_slack)(url, private(text))
                except Exception as e:  # noqa: BLE001  the reply address did not answer
                    log.error("slack reply failed type=%s", type(e).__name__)
                finally:
                    waiting.release()
            try:
                threading.Thread(target=work, daemon=True, name="slack-answer").start()
            except RuntimeError:
                waiting.release()
                return private("Atlas is busy. Try again in a minute.")
            request.state.log["outcome"] = "accepted"
            return private("Looking in the company documents...")

    if s.teams_token:
        @app.post("/v1/chat/teams")
        async def teams(request: Request):
            not_blocked(request)
            body = await request.body()
            if not teams_ok(s.teams_token, body, request.headers.get("authorization")):
                refuse(request)
            try:
                msg = json.loads(body)
                sender = msg.get("from") or {}
                who, text, stamp = sender.get("aadObjectId") or sender.get("id"), msg.get("text"), msg.get("timestamp")
            except (ValueError, AttributeError, RecursionError):
                raise ApiError(400, "bad_request", "Not a Teams message.") from None
            if _too_old(stamp):                      # Teams signs the body, and the time is in it
                raise ApiError(401, "unauthorized", "The message is too old.")
            c = person("teams", who)
            request.state.log["user_id"] = c.user_id
            raw = html.unescape(_TAG.sub(" ", re.sub(r"<(?:br|/p|/div)\b[^>]*>", "\n", str(text or ""), flags=re.IGNORECASE)))[:2_000]
            q = " ".join(raw.split())[:500]
            copy = repeated(hashlib.sha256(body).hexdigest())      # the body, not the header: spaces in a header change nothing

            def reply() -> str:
                if len(q) < 2:
                    return HELP
                fix = fixes.answer(raw, c, quoted=quoted_text(msg), copy=copy, request_id=request.state.request_id)
                if fix is not None:
                    return fix
                stop = allowed(c)
                if stop:
                    return stop
                out = pipeline.run(q, c, model=None, provider="extractive")
                log_answer(request, q, out)
                return words(out)
            return {"type": "message", "text": html.escape(await run_in_threadpool(reply), quote=False).replace("\n", "<br>")}
