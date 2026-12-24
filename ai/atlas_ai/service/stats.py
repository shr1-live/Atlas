"""Persistent request statistics (D-021, D-034): quality, cost and latency, never text.

One row per request in ai.request_log: time, kind, outcome, reason code, latency, model use, http status,
request id. No user id, no question, no answer, no file name, no document text. The in-memory class is the
default (and what tests use); PgStatsLog writes to Postgres. A write can never break a request.
Rows older than RETENTION_DAYS are deleted, at most once an hour, on write.
"""
from __future__ import annotations

import logging
import math
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Callable, Protocol

log = logging.getLogger("atlas_ai.stats")

RETENTION_DAYS = 30
KINDS = ("ask", "upload", "feedback")
ROUTE_KIND = {("POST", "/v1/ask"): "ask", ("POST", "/v1/documents"): "upload",
              ("POST", "/v1/feedback"): "feedback", ("POST", "/v1/assist/ask"): "ask",
              ("POST", "/v1/ask/stream"): "ask", ("POST", "/v1/chat/teams"): "ask", ("POST", "/mcp"): "ask"}   # Slack writes its own row
_PRUNE_EVERY_S = 3600.0
_MAX_MEMORY_ROWS = 50_000


class StatsLog(Protocol):
    source: str

    def write(self, *, kind: str, outcome: str, reason: str | None, latency_ms: float,
              used_model: bool, model_calls: int, http_status: int, request_id: str) -> None: ...

    def summary(self, days: int) -> dict: ...


def _pct(sorted_vals: list[float], p: float) -> float:
    """Linear interpolation, the same as Postgres percentile_cont."""
    if not sorted_vals:
        return 0.0
    pos = (len(sorted_vals) - 1) * p
    lo = math.floor(pos)
    hi = min(lo + 1, len(sorted_vals) - 1)
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (pos - lo)


def _shape(days: int, source: str, since: datetime, counts: dict[tuple[str, str, str | None], int],
           lat: dict[str, dict], model_calls_today: int) -> dict:
    """Common response shape from grouped counts. documents and model cap are added by the route."""
    totals = {k: 0 for k in KINDS}
    answered = refused = errors = 0
    reasons: dict[str, int] = {}
    for (kind, outcome, reason), n in counts.items():
        totals[kind] = totals.get(kind, 0) + n
        if outcome == "refused":
            refused += n
            reasons[reason or "unknown"] = reasons.get(reason or "unknown", 0) + n
        elif outcome == "error":
            errors += n
        elif outcome == "answered":
            answered += n
    latency = {k: {"count": 0, "p50": 0, "p95": 0, "max": 0} for k in KINDS}
    latency.update(lat)
    return {"days": days, "since": since.isoformat(), "retention_days": RETENTION_DAYS, "source": source,
            "totals": totals, "answered": answered, "refused": refused, "errors": errors,
            "refusals_by_reason": [{"reason": r, "count": n} for r, n in
                                   sorted(reasons.items(), key=lambda x: (-x[1], x[0]))],
            "latency_ms": latency, "model_calls_today": model_calls_today}


def _clean(kind, outcome, reason, latency_ms, used_model, model_calls, http_status, request_id):
    return (kind, (outcome or "error")[:40], (reason[:60] if reason else None),
            max(0, int(round(latency_ms or 0))), bool(used_model), max(0, int(model_calls or 0)),
            int(http_status or 0), (request_id or "")[:64])


class MemoryStatsLog:
    source = "memory"

    def __init__(self, maxlen: int = _MAX_MEMORY_ROWS, now: Callable[[], datetime] | None = None) -> None:
        self._now = now or (lambda: datetime.now(timezone.utc))
        self.rows: deque[dict] = deque(maxlen=maxlen)
        self._lock = threading.Lock()
        self._last_prune = float("-inf")

    def write(self, *, kind, outcome, reason, latency_ms, used_model, model_calls, http_status,
              request_id) -> None:
        try:
            k, o, r, ms, um, mc, st, rid = _clean(kind, outcome, reason, latency_ms, used_model,
                                                  model_calls, http_status, request_id)
            row = {"at": self._now(), "kind": k, "outcome": o, "reason": r, "latency_ms": ms,
                   "used_model": um, "model_calls": mc, "http_status": st, "request_id": rid}
            with self._lock:
                self.rows.append(row)
                if time.monotonic() - self._last_prune >= _PRUNE_EVERY_S:
                    self._last_prune = time.monotonic()
                    self.prune()
        except Exception as exc:  # never break a request
            log.error("stats write failed type=%s", type(exc).__name__)

    def prune(self) -> None:
        cut = self._now() - timedelta(days=RETENTION_DAYS)
        while self.rows and self.rows[0]["at"] < cut:
            self.rows.popleft()

    def summary(self, days: int) -> dict:
        now = self._now()
        since = now - timedelta(days=days)
        day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        with self._lock:
            rows = [r for r in self.rows if r["at"] >= since]
            today_calls = sum(r["model_calls"] for r in self.rows if r["at"] >= day_start)
        counts: dict = {}
        by_kind: dict[str, list[float]] = {}
        for r in rows:
            key = (r["kind"], r["outcome"], r["reason"])
            counts[key] = counts.get(key, 0) + 1
            by_kind.setdefault(r["kind"], []).append(r["latency_ms"])
        lat = {k: {"count": len(v), "p50": round(_pct(sorted(v), 0.5)), "p95": round(_pct(sorted(v), 0.95)),
                   "max": max(v)} for k, v in by_kind.items()}
        return _shape(days, self.source, since, counts, lat, today_calls)


class PgStatsLog:
    source = "postgres"

    def __init__(self, pool) -> None:
        self.pool = pool
        self._last_prune = float("-inf")

    def write(self, *, kind, outcome, reason, latency_ms, used_model, model_calls, http_status,
              request_id) -> None:
        try:
            vals = _clean(kind, outcome, reason, latency_ms, used_model, model_calls, http_status, request_id)
            with self.pool.connection() as c:
                c.execute("""insert into ai.request_log
                             (kind, outcome, reason, latency_ms, used_model, model_calls, http_status, request_id)
                             values (%s, %s, %s, %s, %s, %s, %s, %s)""", vals)
                if time.monotonic() - self._last_prune >= _PRUNE_EVERY_S:
                    self._last_prune = time.monotonic()
                    self.prune(c)
        except Exception as exc:  # never break a request
            log.error("stats write failed type=%s", type(exc).__name__)

    def prune(self, conn=None) -> int:
        sql = "delete from ai.request_log where at < now() - make_interval(days => %s)"
        if conn is not None:
            return conn.execute(sql, (RETENTION_DAYS,)).rowcount
        with self.pool.connection() as c:
            return c.execute(sql, (RETENTION_DAYS,)).rowcount

    def summary(self, days: int) -> dict:
        since = datetime.now(timezone.utc) - timedelta(days=days)
        with self.pool.connection() as c:
            grouped = c.execute("""select kind, outcome, reason, count(*) from ai.request_log
                                   where at >= %s group by kind, outcome, reason""", (since,)).fetchall()
            pct = c.execute("""select kind, count(*),
                                      percentile_cont(0.5) within group (order by latency_ms),
                                      percentile_cont(0.95) within group (order by latency_ms),
                                      max(latency_ms)
                               from ai.request_log where at >= %s group by kind""", (since,)).fetchall()
            today = c.execute("""select coalesce(sum(model_calls), 0) from ai.request_log
                                 where at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'"""
                              ).fetchone()[0]
        counts = {(k, o, r): int(n) for k, o, r, n in grouped}
        lat = {k: {"count": int(n), "p50": round(float(p50)), "p95": round(float(p95)), "max": int(mx)}
               for k, n, p50, p95, mx in pct}
        return _shape(days, self.source, since, counts, lat, int(today))


def kind_of(method: str, path: str) -> str | None:
    return ROUTE_KIND.get((method, path))
