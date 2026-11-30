"""Request log, audit log and feedback, behind simple in-memory classes.

The request log never holds question, answer or passage text (D-021): only ids, route,
outcome, counts and timings. Postgres versions (ai.request_log) replace these later.
"""
from __future__ import annotations

import threading
from datetime import datetime, timezone

REQUEST_LOG_FIELDS = ("at", "request_id", "user_id", "method", "route", "status", "outcome",
                      "error_code", "generator", "fallback_reason", "hits", "best_similarity",
                      "cited_document_ids", "question_chars", "tokens_in", "tokens_out",
                      "latency_ms")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class RequestLog:
    def __init__(self) -> None:
        self.rows: list[dict] = []
        self._lock = threading.Lock()

    def write(self, **fields) -> None:
        row = {k: fields.get(k) for k in REQUEST_LOG_FIELDS}  # only the known fields
        row["at"] = _now()
        with self._lock:
            self.rows.append(row)

    def find(self, request_id: str, user_id: str, route: str) -> dict | None:
        with self._lock:
            return next((r for r in self.rows if r["request_id"] == request_id
                         and r["user_id"] == user_id and r["route"] == route), None)


class AuditLog:
    """Append only. Admin actions on documents: ids and action names, no text."""

    def __init__(self) -> None:
        self.rows: list[dict] = []

    def write(self, *, actor: str, action: str, document_id: str, request_id: str,
              detail: str | None = None) -> None:
        self.rows.append({"at": _now(), "actor": actor, "action": action,
                          "document_id": document_id, "request_id": request_id,
                          "detail": detail})


class FeedbackStore:
    def __init__(self) -> None:
        self.rows: dict[tuple[str, str], bool] = {}

    def put(self, user_id: str, request_id: str, helpful: bool) -> None:
        self.rows[(user_id, request_id)] = helpful
