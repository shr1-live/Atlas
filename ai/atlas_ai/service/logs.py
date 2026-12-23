"""Request log, audit log and feedback, behind simple in-memory classes.

The request log never holds question, answer or passage text (D-021): only ids, route,
outcome, counts and timings. Postgres versions (ai.request_log) replace these later.
"""
from __future__ import annotations

import threading
from collections import deque
from datetime import datetime, timezone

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


class FeedbackStore:
    def __init__(self) -> None:
        self.rows: dict[tuple[str, str], bool] = {}

    def put(self, user_id: str, request_id: str, helpful: bool) -> None:
        self.rows[(user_id, request_id)] = helpful
