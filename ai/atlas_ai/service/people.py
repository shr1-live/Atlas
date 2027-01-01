"""The colleagues of the caller: GET /people of Core, asked with the caller's own token (ADR-0081).

Core knows who belongs to the company and who reports to whom. Nothing here trusts a name or an id from a request body: an id that is
not in this list is nobody. When Core does not answer, nobody can be given anything (503); it is never guessed.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from dataclasses import dataclass
from typing import Any, Callable, Protocol
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import Request, build_opener

from .core_access import LOCAL_HTTP_HOSTS, _RefuseRedirects
from .errors import ApiError

_CACHE_MAX = 500
MAX_REPLY = 2_000_000


@dataclass(frozen=True)
class Person:
    id: str
    name: str
    active: bool = True
    reports: bool = False          # this person reports to the caller

    def body(self) -> dict:
        return {"id": self.id, "name": self.name, "active": self.active, "reports_to_me": self.reports}


class People(Protocol):
    def of(self, user_id: str, token: str) -> dict[str, Person]: ...


class FakePeople:
    """For tests and the local service: id -> (name, active, id of the manager)."""

    def __init__(self, known: dict[str, tuple[str, bool, str | None]] | None = None) -> None:
        self.known = known or {}

    def of(self, user_id: str, token: str) -> dict[str, Person]:
        out = {i: Person(i, n, a, m == user_id) for i, (n, a, m) in self.known.items()}
        out.setdefault(user_id, Person(user_id, user_id))
        return out


class CorePeople:
    def __init__(self, base_url: str, *, timeout_s: float = 8.0, ttl_s: float = 30.0, clock: Callable[[], float] = time.monotonic, opener: Any = None) -> None:
        p = urlparse(base_url)
        if not p.hostname or not (p.scheme == "https" or (p.scheme == "http" and p.hostname in LOCAL_HTTP_HOSTS)):
            raise ValueError("Core URL must use https; http is allowed only for localhost or 127.0.0.1")
        self._url, self._timeout, self._ttl, self._clock = base_url.rstrip("/") + "/people", timeout_s, ttl_s, clock
        self._opener = opener or build_opener(_RefuseRedirects())
        self._cache: dict[tuple[str, str], tuple[float, dict[str, Person]]] = {}
        self._lock = threading.Lock()

    def of(self, user_id: str, token: str) -> dict[str, Person]:
        key, now = (user_id, hashlib.sha256(token.encode()).hexdigest()), self._clock()
        with self._lock:
            hit = self._cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
        got = self._fetch(token)
        with self._lock:
            if len(self._cache) >= _CACHE_MAX:
                self._cache = {k: v for k, v in self._cache.items() if v[0] > now}
            if len(self._cache) < _CACHE_MAX:
                self._cache[key] = (now + self._ttl, got)
        return got

    def _fetch(self, token: str) -> dict[str, Person]:
        req = Request(self._url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"}, method="GET")
        try:
            with self._opener.open(req, timeout=self._timeout) as r:
                raw = json.loads(r.read(MAX_REPLY))
            out = {}
            for p in raw:
                if not (isinstance(p["id"], str) and isinstance(p["name"], str) and isinstance(p["active"], bool) and isinstance(p["reports_to_me"], bool)):
                    raise ValueError("bad reply")
                out[p["id"]] = Person(p["id"], p["name"][:120], p["active"], p["reports_to_me"])
            return out
        except (URLError, TimeoutError, OSError, ValueError, KeyError, TypeError):      # HTTPError is a URLError
            raise ApiError(503, "people_unavailable", "The list of colleagues is not available right now. Try again soon.") from None
