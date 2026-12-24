"""Request log, audit log and feedback, behind simple in-memory classes.

The request log never holds question, answer or passage text (D-021): only ids, route,
outcome, counts and timings. PgAuditLog and PgFeedbackStore (sql/007) keep admin actions and votes over a restart.
"""
from __future__ import annotations

import hashlib
import logging
import threading
import time
from collections import deque
from datetime import datetime, timedelta, timezone

log = logging.getLogger("atlas_ai.logs")
AUDIT_DAYS, FEEDBACK_DAYS = 365, 180

REQUEST_LOG_FIELDS = ("at", "request_id", "client_request_id", "user_id", "method", "route", "status", "outcome",
                      "error_code", "generator", "fallback_reason", "hits", "best_similarity",
                      "cited_document_ids", "question_chars", "tokens_in", "tokens_out",
                      "latency_ms")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class RequestLog:
    """Bounded (newest 10000 rows) and indexed by request_id. Ids are server generated."""

    def __init__(self, maxlen: int = 10_000) -> None:
        self.rows: deque[dict] = deque(maxlen=maxlen)
        self._by_id: dict[str, dict] = {}
        self._lock = threading.Lock()

    def write(self, **fields) -> None:
        row = {k: fields.get(k) for k in REQUEST_LOG_FIELDS}  # only the known fields
        row["at"] = _now()
        with self._lock:
            if self.rows.maxlen is not None and len(self.rows) == self.rows.maxlen:
                old = self.rows[0]
                if self._by_id.get(old["request_id"]) is old:
                    del self._by_id[old["request_id"]]
            self.rows.append(row)
            self._by_id[row["request_id"]] = row

    def find(self, request_id: str, user_id: str, route: str) -> dict | None:
        with self._lock:
            r = self._by_id.get(request_id)
        return r if r and r["user_id"] == user_id and r["route"] == route else None


class AuditLog:
    """Append only. Admin actions on documents: ids and action names, no text."""
    source = "memory"

    def __init__(self, sink=None) -> None:
        self.rows: list[dict] = []          # the newest 10,000
        self.sink = sink            # the security watch: counts the action, so it survives a restart

    def write(self, *, actor: str, action: str, document_id: str, request_id: str,
              detail: str | None = None) -> None:
        self.rows.append({"at": _now(), "actor": actor, "action": action,
                          "document_id": document_id, "request_id": request_id,
                          "detail": detail})
        if len(self.rows) > 10_000:
            del self.rows[:1_000]
        if self.sink is not None:
            self.sink(action, actor, detail)

    def latest(self, limit: int) -> list[dict]:
        return [{"at": r["at"], "actor": r["actor"], "action": r["action"], "target": r["document_id"]} for r in self.rows[:-limit - 1:-1]]


def short_address(ip: str) -> str:
    """Enough to recognise a blocked address, not the whole one: this list is kept for a year, addresses only for 30 days."""
    return ":".join(ip.split(":")[:3]) + ":x" if ":" in ip else ".".join(ip.split(".")[:3]) + ".x"


class PgAuditLog(AuditLog):
    """The same, and kept in ai.audit_log. A database that does not answer never breaks the action itself: it is logged as an error."""
    source = "postgres"

    def __init__(self, pool, sink=None) -> None:
        super().__init__(sink)
        self.pool, self._pruned = pool, float("-inf")

    @staticmethod
    def ready(pool) -> bool:
        with pool.connection() as c:
            return bool(c.execute("select to_regclass('ai.audit_log') is not null and to_regclass('ai.feedback') is not null").fetchone()[0])

    def write(self, *, actor: str, action: str, document_id: str, request_id: str, detail: str | None = None) -> None:
        super().write(actor=actor, action=action, document_id=document_id, request_id=request_id, detail=detail)
        try:
            with self.pool.connection(timeout=2) as c:
                c.execute("insert into ai.audit_log (actor, action, target, request_id, detail) values (%s, %s, %s, %s, %s)",
                          (actor[:200], action[:80], document_id[:200], (request_id or "")[:64], detail[:200] if detail else None))
                if time.monotonic() - self._pruned >= 3600:
                    self._pruned = time.monotonic()
                    c.execute("delete from ai.audit_log where at < now() - make_interval(days => %s)", (AUDIT_DAYS,))
        except Exception as exc:  # noqa: BLE001
            log.error("audit write failed action=%s type=%s", action, type(exc).__name__)

    def latest(self, limit: int) -> list[dict]:
        with self.pool.connection(timeout=2) as c:
            rows = c.execute("select at, actor, action, target from ai.audit_log order by id desc limit %s", (limit,)).fetchall()
        return [{"at": r[0].astimezone(timezone.utc).isoformat(), "actor": r[1], "action": r[2], "target": r[3]} for r in rows]


class FeedbackStore:
    """One vote per person and request; a second one replaces the first."""

    def __init__(self) -> None:
        self.rows: dict[tuple[str, str], bool] = {}
        self._at: dict[tuple[str, str], datetime] = {}

    def put(self, user_id: str, request_id: str, helpful: bool) -> None:
        while len(self.rows) >= 10_000 and (user_id, request_id) not in self.rows:
            old = next(iter(self.rows))
            del self.rows[old], self._at[old]
        self.rows[(user_id, request_id)] = helpful
        self._at[(user_id, request_id)] = datetime.now(timezone.utc)

    def votes(self, days: int) -> dict[str, int]:
        since = datetime.now(timezone.utc) - timedelta(days=days)
        got = [v for k, v in self.rows.items() if self._at[k] >= since]
        return {"helpful": sum(got), "not_helpful": len(got) - sum(got)}


class PgFeedbackStore(FeedbackStore):
    """ai.feedback. Who voted is a one-way code of the person and the request, so votes of one person cannot be joined."""

    def __init__(self, pool) -> None:
        super().__init__()
        self.pool, self._pruned = pool, float("-inf")

    def put(self, user_id: str, request_id: str, helpful: bool) -> None:
        code = hashlib.sha256(f"{request_id}|{user_id}".encode()).hexdigest()[:32]
        try:
            self._put(code, request_id, helpful)
        except Exception as exc:  # noqa: BLE001  a lost vote is no reason for an error on the person's screen
            log.error("vote write failed type=%s", type(exc).__name__)

    def _put(self, code: str, request_id: str, helpful: bool) -> None:
        with self.pool.connection(timeout=2) as c:
            c.execute("""insert into ai.feedback (request_id, asked_by, helpful) values (%s, %s, %s)
                         on conflict (request_id, asked_by) do update set helpful = excluded.helpful, at = now()""", (request_id[:64], code, helpful))
            if time.monotonic() - self._pruned >= 3600:
                self._pruned = time.monotonic()
                c.execute("delete from ai.feedback where at < now() - make_interval(days => %s)", (FEEDBACK_DAYS,))

    def votes(self, days: int) -> dict[str, int] | None:
        try:
            return self._votes(days)
        except Exception as exc:  # noqa: BLE001  the other numbers are still worth showing
            log.error("vote read failed type=%s", type(exc).__name__)
            return None

    def _votes(self, days: int) -> dict[str, int]:
        with self.pool.connection(timeout=2) as c:
            up, down = c.execute("""select count(*) filter (where helpful), count(*) filter (where not helpful)
                                    from ai.feedback where at >= now() - make_interval(days => %s)""", (days,)).fetchone()
        return {"helpful": int(up), "not_helpful": int(down)}
