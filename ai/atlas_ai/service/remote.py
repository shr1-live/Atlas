"""Your own computer from your phone: "Is my shop up?", "Build me a stock list", "Lock my computer".

The phone cannot reach Atlas Fixer. So an admin's order waits here, in memory, until Fixer asks for it (it asks this service anyway,
see fix_jobs.py), and the answer comes back the same way. Off unless ATLAS_FIXER_KEY is set, and off on the computer until its owner
writes his own user id into chat.json ("phone").

- An order is the name of one of OPS with a small body. There is no name for: a file, the screen, typing, a program, a shutdown.
  The computer checks the same list again, and the person too: being an admin of Atlas is not enough.
- Nothing is stored or logged but the name of the order in the audit list. An order that nobody fetched in time is thrown away.
"""
from __future__ import annotations

import json
import secrets
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Literal

from fastapi import Depends, Request, Response
from pydantic import BaseModel, Field

from .auth import Caller
from .errors import ApiError

OPS = ("info", "sites", "sites-check", "projects", "build", "job", "cancel", "computer")
WAIT_S = 90                      # the computer asks every 15 seconds; later than this nobody waits for the answer any more
KEEP_S = 300
MAX_OPEN = 20
MAX_BODY, MAX_ANSWER = 6_000, 120_000
SOON_S = 120                     # after an order the computer asks more often for a while


@dataclass
class Order:
    id: str
    by: str
    op: str
    body: dict
    at: float
    taken: bool = False
    status: int = 0              # 0: no answer yet
    answer: Any = field(default=None, repr=False)


class Orders:
    def __init__(self, clock=time.time) -> None:
        self._clock, self._lock = clock, threading.Lock()
        self._all: dict[str, Order] = {}
        self._last = float("-inf")

    def _tidy(self) -> None:
        now = self._clock()
        for k in [k for k, o in self._all.items() if now - o.at > (KEEP_S if o.taken else WAIT_S)]:
            del self._all[k]

    def add(self, by: str, op: str, body: dict) -> Order | None:
        with self._lock:
            self._tidy()
            if sum(o.status == 0 for o in self._all.values()) >= MAX_OPEN:
                return None
            o = Order(secrets.token_urlsafe(12), by, op, body, self._clock())
            self._all[o.id], self._last = o, o.at
            return o

    def fetch(self) -> tuple[list[dict], bool]:
        """For the computer: every order once. A lost answer is not given out again: "lock" twice would be a surprise."""
        with self._lock:
            self._tidy()
            out = [o for o in self._all.values() if not o.taken]
            for o in out:
                o.taken = True
            return [{"id": o.id, "by": o.by, "op": o.op, "body": o.body} for o in out], self._clock() - self._last < SOON_S

    def answer(self, oid: str, status: int, answer: Any) -> bool:
        with self._lock:
            o = self._all.get(oid)
            if o is None or not o.taken or o.status:
                return False
            o.status, o.answer = status, answer
            return True

    def look(self, oid: str, by: str) -> Order | None:
        """Only the person who gave the order sees the answer, once."""
        with self._lock:
            self._tidy()
            o = self._all.get(oid)
            if o is None or o.by != by:
                return None
            if o.status:
                del self._all[oid]
            return o


class OrderBody(BaseModel):
    op: Literal["info", "sites", "sites-check", "projects", "build", "job", "cancel", "computer"]
    body: dict[str, Any] = Field(default_factory=dict)


class AnswerBody(BaseModel):
    status: int = Field(ge=200, le=599)
    answer: Any = None


def too_big(x: Any, most: int) -> bool:
    return len(json.dumps(x, ensure_ascii=False)) > most


def install(app, svc, *, admin_of, queue, check) -> None:
    orders = Orders()
    app.state.remote_orders = orders

    @app.get("/v1/remote")
    def remote_state(c: Caller = Depends(admin_of)):
        return {"online": queue.online()}

    @app.post("/v1/remote/orders", status_code=202)
    def remote_order(body: OrderBody, request: Request, c: Caller = Depends(admin_of)):
        if too_big(body.body, MAX_BODY):
            raise ApiError(413, "too_large", "That is too long.")
        if not queue.online():
            raise ApiError(409, "computer_offline", "Your computer is not connected. Start Atlas Fixer on it.")
        wait = svc.limiter.hit(f"remote:{c.user_id}", 120, 60.0)
        if wait is not None:
            raise ApiError(429, "rate_limited", "Too many orders. Wait a moment.", headers={"Retry-After": str(int(wait) + 1)})
        o = orders.add(c.user_id, body.op, body.body)
        if o is None:
            raise ApiError(429, "busy", "Too many orders are waiting.")
        if body.op in ("build", "cancel", "computer"):          # looking is not written down
            svc.audit.write(actor=c.user_id, action=f"remote.{body.op}", document_id="computer", request_id=request.state.request_id)
        return {"id": o.id}

    @app.get("/v1/remote/orders/{order_id}")
    def remote_answer(order_id: str, c: Caller = Depends(admin_of)):
        o = orders.look(order_id, c.user_id)
        if o is None:
            raise ApiError(404, "not_found", "Not found.")
        return {"done": bool(o.status), "status": o.status, "answer": o.answer}

    @app.post("/v1/fixer/orders/{order_id}", status_code=204)
    def remote_done(order_id: str, body: AnswerBody, request: Request):
        check(request)
        if too_big(body.answer, MAX_ANSWER):
            raise ApiError(413, "too_large", "The answer is too long.")
        if not orders.answer(order_id, body.status, body.answer):
            raise ApiError(404, "not_found", "Not found.")
        return Response(status_code=204)
