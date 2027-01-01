"""Start a code fix from Slack or Teams: "@Atlas fix talentpool: upload fails with 500". Off unless ATLAS_FIXER_KEY is set.

The hosted service fixes nothing itself. It keeps a short list of requests in memory. Atlas Fixer on the owner's computer asks for
the next one with a shared key (POST /v1/fixer/next), does the work there, and sends back one line (POST /v1/fixer/{id}).

- Only people in ATLAS_FIX_USERS can start one. The id comes from the signed chat message.
- The service never sends a repository, a command or a path: the computer has its own list of projects.
- Fixer opens a pull request. Nothing here can merge, and nothing here reaches leave or any other approval in Atlas.
- When the computer is not connected the person is told so at once; nothing waits for days and then starts by surprise.
"""
from __future__ import annotations

import hmac
import html
import json
import logging
import re
import secrets
import threading
import time
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

from fastapi import FastAPI, Request, Response
from pydantic import BaseModel, Field

from . import remote
from .auth import Caller
from .errors import ApiError

log = logging.getLogger("atlas_ai.service")
ONLINE_S = 90                    # the computer asks every 15 seconds
MAX_OPEN = 5
KEEP = 50
AGAIN_AFTER_S = 120              # the answer with the job can get lost on the way: then it is given out again
LOST_AFTER_S = 45 * 60           # a job takes at most 20 minutes, two run at once
MAX_TEXT = 1500
PER_HOUR = 10
OPEN = ("queued", "working", "waiting")

_POLITE = r"[\s,.:;!-]*(?:(?:please|pls|kindly|hey|hi|just|can you|could you|i want you to|i need you to|atlas)[\s,:]+)*"
_FIX = re.compile(_POLITE + r"(work on|look into(?: and fix)?|fix|solve|repair|resolve)\b[\s:,-]*(.*)", re.IGNORECASE | re.DOTALL)
_THIS = re.compile(r"(?:(?:this|the|that|it|below|above|following)\b\s*)*(?:(?:issue|bug|error|problem|alert|one)\b\s*)?"
                   r"(?:(?:please|now|asap|immediately|quickly|fast)\b[\s!.]*)*[\s:,.!-]*", re.IGNORECASE)
# Words that show that something is broken. "Fix the leave policy" or "repair costs" alone are for the documents.
_BROKEN = re.compile(r"\b(?:issues?|bugs?|errors?|problems?|alerts?|crash\w*|fail\w*|broken|exceptions?|traceback|time[ds]?[ -]?out|wrong|slow|not work\w*|(?:do|does|did)(?:n'?t| not)|can'?t|cannot|[45]\d\d)\b", re.IGNORECASE)
_ASKS = re.compile(r"\W*(?:who|what|how|when|where|why|which|does|do|is|are|can|may|must|should)\b", re.IGNORECASE)
_EMPTY = frozenset("it should be fixed fix must now immediately in the for me this that issue bug problem error alert please asap quickly fast on of a an at to "
                   "project app is are we you can need needs urgent urgently one above below".split())
_STATUS = re.compile(_POLITE + r"(?:fix(?:es)? status|status|status of the fix|is it fixed|how is the fix going)\W*", re.IGNORECASE)


_NUMBER = re.compile(r"(?:^|[:\s])(?:github\s+)?issue\s*(?:number\s+|no\.?\s*)?#?\d{1,7}\b|https://github\.com/[\w.-]+/[\w.-]+/issues/\d+", re.IGNORECASE)


def fix_order(words: str) -> str | None:
    """The problem in "fix <project>: <problem>", "" when it is an order without a problem, None when it is no order at all."""
    m = _FIX.fullmatch(words)
    if not m:
        return None
    rest = m.group(2).strip()
    head, colon, tail = rest.partition(":")
    named = bool(colon) and len(head.split()) <= 3
    if _ASKS.match(tail if colon else rest) and rest.endswith("?"):
        return None
    if _NUMBER.search(rest):          # "fix issue 42": the computer reads the issue on GitHub
        return rest
    said = rest[_THIS.match(rest).end():].strip()
    if not [w for w in re.findall(r"[a-z0-9']+", said.lower()) if w not in _EMPTY][1:]:      # at most one real word, like a project name
        return "" if not said or _BROKEN.search(rest) or m.group(1).lower() == "work on" else None
    if named or _BROKEN.search(rest):
        return said
    return None


_OPEN = re.compile(_POLITE + r"open (?:the |a )?(?:pr|pull request)(?:\s+(?:for\s+)?([0-9a-f]{4}))?\W*", re.IGNORECASE)
_PR = re.compile(r"https://github\.com/[A-Za-z0-9][\w.-]*/[\w.-]+/pull/\d+")

HOW = ("Which issue? I only get your own message, not the alert above it. Copy the error text into your message, for example: "
       "fix talentpool: upload fails with error 500.")
OFFLINE = "Your computer is not connected, so I cannot fix it now. Start Atlas Fixer on it, then send this again."
STATE = {"queued": "waiting for your computer", "working": "working on it", "waiting": "needs your word", "done": "done",
         "failed": "not fixed", "lost": "stopped: your computer did not answer any more"}


@dataclass
class FixJob:
    id: str
    text: str
    by: str
    status: str = "queued"
    note: str = ""
    url: str = ""
    at: float = field(default_factory=time.time)
    changed: float = field(default_factory=time.time)
    acked: bool = False                      # the computer said it has the job
    open_pr: bool = False                    # the person said "open pr" after the tests did not pass
    reply: Callable[[str], None] | None = None

    def line(self) -> str:
        return f"{self.id}: {STATE[self.status]}." + (f" {self.note}" if self.note else "") + (f" {self.url}" if self.url else "")


class FixQueue:
    """In memory on purpose: after a restart of the service the pull request is still on GitHub, only the status line is lost."""

    def __init__(self, clock=time.time) -> None:
        self._clock, self._lock = clock, threading.Lock()
        self._jobs: dict[str, FixJob] = {}
        self._asked = float("-inf")

    def online(self) -> bool:
        return self._clock() - self._asked < ONLINE_S

    def _tidy(self) -> None:
        now = self._clock()
        for j in self._jobs.values():
            if (j.status == "working" and now - j.changed > LOST_AFTER_S) or ((j.status == "queued" or (j.status == "working" and not j.acked)) and now - j.at > 2 * ONLINE_S) \
                    or (j.status == "waiting" and now - j.changed > 2 * 3600):     # the computer throws waiting work away after 2 hours
                j.status, j.changed = "lost", now
        for k in [k for k, j in self._jobs.items() if j.status not in OPEN][:max(0, len(self._jobs) - KEEP)]:
            del self._jobs[k]

    def add(self, text: str, by: str, reply=None) -> FixJob | None:
        """None: too many are open."""
        with self._lock:
            self._tidy()
            if sum(j.status in OPEN for j in self._jobs.values()) >= MAX_OPEN:
                return None
            jid = secrets.token_hex(2)
            while jid in self._jobs:
                jid = secrets.token_hex(2)
            now = self._clock()
            j = self._jobs[jid] = FixJob(jid, text, by, at=now, changed=now, reply=reply)
            return j

    def next(self) -> dict:
        with self._lock:
            self._asked = self._clock()
            self._tidy()
            now = self._clock()
            job = next((j for j in self._jobs.values() if j.status == "queued" or (
                j.status == "working" and not j.acked and now - j.changed > AGAIN_AFTER_S)), None)
            if job:
                job.status, job.changed = "working", self._clock()
            return {"job": {"id": job.id, "text": job.text, "by": job.by} if job else None,
                    "open_pr": [j.id for j in self._jobs.values() if j.status == "waiting" and j.open_pr]}

    def update(self, jid: str, status: str, note: str, url: str) -> FixJob | None:
        with self._lock:
            j = self._jobs.get(jid)
            if j is None or j.status in ("done", "failed"):
                return None
            again = j.status == status                    # the computer sent it twice: a "yes" that came in between stays
            j.status, j.note, j.url, j.changed, j.acked = status, note, url, self._clock(), True
            j.open_pr = j.open_pr and again
            return j if not again or status == "working" else FixJob(j.id, "", j.by, "working")      # told once

    def say_open(self, jid: str | None) -> FixJob | None:
        with self._lock:
            self._tidy()
            waiting = [j for j in self._jobs.values() if j.status == "waiting" and (jid is None or j.id == jid)]
            if len(waiting) != 1:
                return None
            waiting[0].open_pr = True
            return waiting[0]

    def latest(self, n: int = 3) -> list[FixJob]:
        with self._lock:
            self._tidy()
            return list(self._jobs.values())[-n:][::-1]


def post_card(url: str, text: str) -> None:
    """A message into a Teams channel, through the channel's own Workflows address."""
    body = {"type": "message", "attachments": [{"contentType": "application/vnd.microsoft.card.adaptive", "content": {
        "type": "AdaptiveCard", "version": "1.4",
        "body": [{"type": "RichTextBlock", "inlines": [{"type": "TextRun", "text": text}]}]}}]}     # a TextRun is plain text: no Markdown links
    links = _PR.findall(text)
    if links:
        body["attachments"][0]["content"]["actions"] = [{"type": "Action.OpenUrl", "title": "Open the pull request", "url": links[-1]}]

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"}, method="POST")
    urllib.request.build_opener(NoRedirect).open(req, timeout=10).close()


def _plain(note: str) -> str:
    """The note can hold words of an AI that read a stranger's alert: no links and no Markdown links from there."""
    return re.sub(r"(?:https?://|www\.)\S+", "(link removed)", " ".join(note.split()), flags=re.IGNORECASE).replace("[", "(").replace("]", ")")


class UpdateBody(BaseModel):
    status: Literal["working", "waiting", "done", "failed"]
    note: str = Field(default="", max_length=400)
    url: str = Field(default="", max_length=300)


class FixChat:
    """Reads chat words. `answer` returns the reply, or None: this is an ordinary question."""

    def __init__(self, svc) -> None:
        self.svc, self.queue = svc, FixQueue()
        s = svc.settings
        self.on, self.people, self.team_url = bool(s.fixer_key), s.fix_users, s.teams_post_url
        self.check: Callable[[Request], None] | None = None      # the key check, also for the routes of quality.py; None: no key is set

    def answer(self, words: str, c: Caller, quoted: str = "", reply=None, request_id: str = "", copy: bool = False) -> str | None:
        """`copy`: this exact signed message was already received."""
        words = words.strip()
        status, go = _STATUS.fullmatch(words), _OPEN.fullmatch(words)
        fix = None if status or go else fix_order(words)
        if not self.on or not (status or go or fix is not None):
            return None
        if c.user_id not in self.people:
            return f"You are not on the list of people who can start a fix. Your id is {c.user_id}. The owner can add it to ATLAS_FIX_USERS."
        if status:
            jobs = self.queue.latest()
            return "\n".join(j.line() for j in jobs) if jobs else "No fix was asked for since Atlas last started."
        if copy:
            return "This message was already received."
        if go:
            if not self.queue.online():
                return OFFLINE
            j = self.queue.say_open(go.group(1))
            return f"Okay. I will open the pull request for {j.id}." if j else "There is no single fix waiting for your word. Say: fix status."
        text = "\n".join(x for x in (fix, quoted.strip()) if x)[:MAX_TEXT]
        if len(re.sub(r"\W", "", text)) < 8 and not _NUMBER.search(text):
            return HOW
        if not self.queue.online():
            return OFFLINE
        if self.svc.limiter.hit(f"fix:{c.user_id}", PER_HOUR, 3600.0) is not None:
            return f"That is more than {PER_HOUR} fixes in one hour. Try again later."
        j = self.queue.add(text, c.user_id, reply)
        if j is None:
            return f"{MAX_OPEN} fixes are already open. Say: fix status."
        self.svc.audit.write(actor=c.user_id, action="fix.start", document_id=f"fix:{j.id}", request_id=request_id)
        return f"I am on it. Your computer starts within a minute, and I will open a pull request. Nothing is merged. To see how far it is, say: fix status. ({j.id})"

    def tell(self, j: FixJob) -> None:
        """Send a finished state back to the chat, in the background. The status line is there anyway."""
        send = j.reply or ((lambda t: post_card(self.team_url, t)) if self.team_url else None)
        if send is None or j.status not in ("waiting", "done", "failed"):
            return

        def work() -> None:
            try:
                send("Fix " + j.line())
            except Exception as e:  # noqa: BLE001
                log.error("fix message failed type=%s", type(e).__name__)
        try:
            threading.Thread(target=work, daemon=True, name="fix-message").start()
        except RuntimeError:
            log.error("fix message not sent: no thread")


def quoted_text(msg: dict) -> str:
    """The message a Teams person replied to with a quote, when Teams sends it along."""
    out = []
    for a in msg.get("attachments") or []:
        content = a.get("content") if isinstance(a, dict) and a.get("contentType") == "text/html" else None
        if isinstance(content, str):
            out += re.findall(r"<blockquote\b[^>]*>(.*?)</blockquote>", content[:20_000], re.IGNORECASE | re.DOTALL)
    text = re.sub(r"<(?:br|/p|/div)\b[^>]*>", "\n", "\n".join(out), flags=re.IGNORECASE)
    return html.unescape(re.sub(r"<[^>]{0,500}>", " ", text)).strip()[:MAX_TEXT]


def install(app: FastAPI, svc, *, caller_ip, failures, admin_of=None) -> FixChat:
    chat = FixChat(svc)
    key = svc.settings.fixer_key
    if not key:
        return chat

    def check(request: Request) -> None:
        # The right key always works. Wrong ones are counted apart from the chat messages, so a stranger cannot lock those out.
        given, who = request.headers.get("x-atlas-fixer-key", ""), "fixer:" + caller_ip(request)
        if hmac.compare_digest(given.encode("utf-8", "replace"), key.encode()):
            return
        wait = failures.blocked(who)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many failed tries.", headers={"Retry-After": str(int(wait) + 1)})
        failures.record(who)
        raise ApiError(401, "unauthorized", "The key is not right.")

    chat.check = check
    if admin_of is not None:
        remote.install(app, svc, admin_of=admin_of, queue=chat.queue, check=check)      # before /v1/fixer/{job_id}

    @app.post("/v1/fixer/next")
    def fixer_next(request: Request):
        check(request)
        out = chat.queue.next()
        if admin_of is not None:
            orders, soon = app.state.remote_orders.fetch()
            if orders or soon:
                out |= {"orders": orders, "soon": soon}
        return out

    @app.post("/v1/fixer/{job_id}", status_code=204)
    def fixer_update(job_id: str, body: UpdateBody, request: Request):
        check(request)
        if body.url and not _PR.fullmatch(body.url):
            raise ApiError(422, "validation_error", "The address must be a pull request on github.com.")
        j = chat.queue.update(job_id, body.status, _plain(body.note), body.url)
        if j is None:
            raise ApiError(404, "not_found", "Not found.")
        chat.tell(j)
        return Response(status_code=204)

    return chat
