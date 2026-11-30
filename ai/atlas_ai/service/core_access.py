"""User access from Core (D-11): GET /me with the caller's own token.

Core is the source of truth for role and departments (core.v_user_access behind /me). The token
was already checked by the Authenticator; this only asks Core who that person is. Nothing about
access is read from the token body or the request body.

Fail closed: Core refusing the token (401, 403, 404) means no access (None). Core unreachable or
sending a bad reply is a 503, never a guess. Only good answers are cached, for a short time.
`base_url` is the Core root including the API prefix, for example https://core.example.com/api/v1.
"""
from __future__ import annotations

import hashlib
import json
import re
import time
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .auth import AccessRecord
from .errors import ApiError

LOCAL_HTTP_HOSTS = frozenset({"localhost", "127.0.0.1"})
_SLUG = re.compile(r"[a-z0-9_-]{1,40}")
_CACHE_MAX = 1000


class _RefuseRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        raise URLError("redirect refused")


def _unavailable() -> ApiError:
    return ApiError(503, "core_unavailable", "Sign-in details are not available right now. Try again soon.")


class CoreUserAccess:
    def __init__(self, base_url: str, *, timeout_s: float = 5.0, ttl_s: float = 30.0,
                 clock: Callable[[], float] = time.monotonic, opener: Any = None) -> None:
        p = urlparse(base_url)
        if not p.hostname or not (p.scheme == "https" or (p.scheme == "http" and p.hostname in LOCAL_HTTP_HOSTS)):
            raise ValueError("Core URL must use https; http is allowed only for localhost or 127.0.0.1")
        self._url = base_url.rstrip("/") + "/me"
        self._timeout, self._ttl, self._clock = timeout_s, ttl_s, clock
        self._opener = opener or build_opener(_RefuseRedirects())
        self._cache: dict[tuple[str, str], tuple[float, AccessRecord]] = {}

    def lookup(self, user_id: str) -> AccessRecord | None:  # pragma: no cover - needs the token
        raise ApiError(500, "internal_error", "Core access needs the caller's token.")

    def lookup_with_token(self, user_id: str, token: str) -> AccessRecord | None:
        key = (user_id, hashlib.sha256(token.encode()).hexdigest())
        now = self._clock()
        hit = self._cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
        rec = self._fetch(user_id, token)
        if rec is not None:
            if len(self._cache) >= _CACHE_MAX:
                self._cache = {k: v for k, v in self._cache.items() if v[0] > now}
            if len(self._cache) < _CACHE_MAX:
                self._cache[key] = (now + self._ttl, rec)
        return rec

    def _fetch(self, user_id: str, token: str) -> AccessRecord | None:
        req = Request(self._url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
                      method="GET")
        try:
            with self._opener.open(req, timeout=self._timeout) as resp:
                me = json.load(resp)
        except HTTPError as exc:
            if exc.code in (401, 403, 404):
                return None
            raise _unavailable() from None
        except (URLError, TimeoutError, OSError, ValueError):
            raise _unavailable() from None
        try:
            if not isinstance(me, dict) or me["id"] != user_id or not isinstance(me["role"], str):
                raise ValueError("bad reply")
            slugs = [d["slug"] for d in me["departments"]]
            if not all(isinstance(s, str) and _SLUG.fullmatch(s) for s in slugs):
                raise ValueError("bad slug")
        except (KeyError, TypeError, ValueError):
            raise _unavailable() from None
        return AccessRecord(user_id, me["role"], tuple(slugs), True)
