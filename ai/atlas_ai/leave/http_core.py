"""HTTP Core client for the leave workflow (B-140, local wiring).

Implements the read-only `CoreClient` interface against the real Core API. It has three GET
calls and nothing else: no create, approve or reject. It acts as the signed-in person: the
caller's own token is sent on every call, so Core decides what that person may see.

Maps the Core replies to the shapes the workflow reads:
 - GET /api/v1/leave/balance  list of {leave_type, available_days, ...}  ->  {annual_days_left, sick_days_left}
 - GET /api/v1/leave/working-days {working_days, ...}                        ->  same (half day: see below)
 - GET /api/v1/team/calendar  {entries: [...]}                           ->  {events: [...]} (clipped to the range)
`base_url` is the Core root including the API prefix, for example http://127.0.0.1:5080/api/v1.
http is allowed only for localhost or 127.0.0.1.
"""
from __future__ import annotations

import json
from datetime import date
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .core import CorePermanentError, CoreTransientError, route_path

LOCAL_HTTP_HOSTS = frozenset({"localhost", "127.0.0.1"})
TRANSIENT_STATUS = frozenset({408, 429, 500, 502, 503, 504})
TIMEOUT_S = 5.0


class _RefuseRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):  # noqa: D401
        raise URLError("redirect refused")


class HttpCoreClient:
    def __init__(self, base_url: str, token: str, *, balance_year: int | None = None,
                 timeout_seconds: float = TIMEOUT_S) -> None:
        p = urlparse(base_url)
        if not p.hostname or not (p.scheme == "https" or (p.scheme == "http" and p.hostname in LOCAL_HTTP_HOSTS)):
            raise ValueError("Core URL must use https; http is allowed only for localhost or 127.0.0.1")
        if not token or not token.strip():
            raise ValueError("a caller token is required")
        self._base = base_url.rstrip("/")
        self._token = token.strip()
        # None = Core's own default (the current year). The workflow passes the start date's
        # year on each call; a pinned year is only the fallback when the call has none.
        self._year = balance_year
        self._timeout = timeout_seconds
        self._opener = build_opener(_RefuseRedirects())

    # ---- the three GET calls ------------------------------------------------------------
    def get_balance(self, year: int | None = None) -> dict:
        # The year of the request being drafted wins; else the pinned year; else Core's default (this year).
        year = year or self._year
        rows = self._get(route_path(0), {"year": year} if year else {})
        if not isinstance(rows, list):
            raise CorePermanentError("balance reply is not a list")
        out: dict[str, Any] = {}
        for r in rows:
            if isinstance(r, dict) and isinstance(r.get("leave_type"), str):
                out[f"{r['leave_type']}_days_left"] = r.get("available_days")
        return out

    def get_working_days(self, start_date: str, end_date: str, half_day: bool) -> dict:
        out = self._get(route_path(1), {"start_date": start_date, "end_date": end_date})
        if not isinstance(out, dict):
            raise CorePermanentError("working-days reply is not an object")
        days = out.get("working_days")
        # The Core route has no half-day input; a half day is one single working day counted as 0.5.
        if half_day and start_date == end_date and isinstance(days, (int, float)) and days >= 1:
            out = {**out, "working_days": 0.5}
        return out

    def get_calendar(self, start_date: str, end_date: str) -> dict:
        out = self._get(route_path(2), {"from": start_date})
        if not isinstance(out, dict) or not isinstance(out.get("entries"), list):
            raise CorePermanentError("calendar reply has no entries list")
        try:
            lo, hi = date.fromisoformat(start_date), date.fromisoformat(end_date)
        except ValueError:
            raise CorePermanentError("bad dates") from None
        events = []
        for e in out["entries"]:
            try:
                s, t = date.fromisoformat(e["start_date"]), date.fromisoformat(e["end_date"])
            except (KeyError, TypeError, ValueError):
                raise CorePermanentError("calendar entry has bad dates") from None
            if s <= hi and t >= lo:
                events.append(e)
        return {"events": events}

    # ---- plumbing -----------------------------------------------------------------------
    def _get(self, route: str, query: dict) -> Any:
        url = self._base + route + ("?" + urlencode(query) if query else "")
        req = Request(url, headers={"Authorization": f"Bearer {self._token}", "Accept": "application/json"},
                      method="GET")
        try:
            with self._opener.open(req, timeout=self._timeout) as resp:
                return json.load(resp)
        except HTTPError as exc:
            if exc.code in TRANSIENT_STATUS:
                raise CoreTransientError(f"core status {exc.code}") from None
            raise CorePermanentError(f"core status {exc.code}") from None
        except (URLError, TimeoutError, ConnectionError):
            raise CoreTransientError("core unreachable") from None
        except (OSError, ValueError):
            raise CorePermanentError("core sent an unreadable reply") from None
