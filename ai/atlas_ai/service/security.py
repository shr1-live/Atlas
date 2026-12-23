"""Security watch: count what was refused or changed, warn by fixed rules, let an admin block an address.

- Counts only: kind, internet address, user id and a short code, per minute. Never a question, a text, a token or a key.
- Rules are plain numbers in RULES. No AI decides what is an attack, and nothing is blocked without an admin.
- A write never breaks or slows a request: counts are collected in memory and written every few seconds.
- What it cannot see: password guesses (Supabase handles those) and requests to the Core API.
"""
from __future__ import annotations

import hashlib
import ipaddress
import logging
import threading
import time
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

log = logging.getLogger("atlas_ai.security")
KEEP_DAYS = 30
WINDOW_MIN = 10
FLUSH_EVERY_S = 3.0
MAX_BUFFER = 2_000
MAX_BLOCK_HOURS = 168
SEEN_DAYS = 2
BLOCK_CACHE_S = 10.0
Key = tuple[datetime, str, str, str, str]            # minute, kind, ip, user id, detail


@dataclass(frozen=True)
class Rule:
    id: str
    kinds: tuple[str, ...]
    by: str            # what is counted together: ip, user_id or all
    limit: int         # this many inside WINDOW_MIN minutes
    level: str         # high, medium or info
    text: str


RULES = (
    Rule("token_guessing", ("token_refused",), "ip", 20, "high", "{n} refused sign-ins from the address {who} in 10 minutes"),
    Rule("token_flood", ("token_refused",), "all", 150, "high", "{n} refused sign-ins from many addresses in 10 minutes"),
    Rule("mass_delete", ("document.delete",), "user_id", 5, "high", "One person deleted {n} documents in 10 minutes"),
    Rule("probing", ("forbidden",), "user_id", 10, "medium", "One person was refused {n} times in 10 minutes on pages they may not open"),
    Rule("hammering_user", ("limited",), "user_id", 30, "medium", "One person went over the limits {n} times in 10 minutes"),
    Rule("hammering", ("limited",), "ip", 60, "medium", "The address {who} went over the limits {n} times in 10 minutes"),
    Rule("fake_chat", ("chat_signature",), "ip", 5, "medium", "{n} Slack or Teams messages from {who} had a wrong signature"),
    Rule("poisoned_file", ("document.flagged",), "all", 1, "medium", "{n} uploaded with hidden orders for the AI. Not used in answers"),
    Rule("app_key", ("app.create", "app.rotate_key"), "all", 1, "info", "{n} made for an app. Check that an admin wanted it"),
)
_COUNTED = {"poisoned_file": ("document was", "documents were"), "app_key": ("new key was", "new keys were")}


def clean_ip(raw: str) -> str | None:
    """An internet address in its normal form, or None."""
    try:
        return str(ipaddress.ip_address(raw.strip()))
    except ValueError:
        return None


def blockable(ip: str) -> bool:
    return ipaddress.ip_address(ip).is_global


class MemoryBackend:
    """Events and marks in memory (a restart loses them)."""
    source = "memory"

    def __init__(self) -> None:
        self.rows: dict[Key, int] = {}
        self.marks_: dict[tuple[str, str], tuple[datetime, str]] = {}

    def write(self, counts: dict[Key, int], now: datetime) -> None:
        for k, n in counts.items():
            self.rows[k] = self.rows.get(k, 0) + n
        old = now - timedelta(days=KEEP_DAYS)
        for k in [k for k in self.rows if k[0] < old]:
            del self.rows[k]

    def read(self, since: datetime) -> dict[Key, int]:
        return {k: n for k, n in self.rows.items() if k[0] >= since}

    def mark(self, kind: str, key: str, until: datetime, by: str) -> None:
        self.marks_[(kind, key)] = (until, by)

    def unmark(self, kind: str, key: str) -> bool:
        return self.marks_.pop((kind, key), None) is not None

    def marks(self, kind: str, now: datetime) -> dict[str, tuple[datetime, str]]:
        return {k: v for (kd, k), v in self.marks_.items() if kd == kind and v[0] > now}


class PgBackend:
    """ai.security_events and ai.security_marks (sql/006)."""
    source = "postgres"

    def __init__(self, pool) -> None:
        self.pool = pool

    @staticmethod
    def ready(pool) -> bool:
        with pool.connection() as c:
            return bool(c.execute("select to_regclass('ai.security_events') is not null and to_regclass('ai.security_marks') is not null").fetchone()[0])

    def write(self, counts: dict[Key, int], now: datetime) -> None:
        with self.pool.connection() as c, c.transaction():
            with c.cursor() as cur:
                cur.executemany("""insert into ai.security_events (minute, kind, ip, user_id, detail, n) values (%s, %s, %s, %s, %s, %s)
                                   on conflict (minute, kind, ip, user_id, detail) do update set n = ai.security_events.n + excluded.n""",
                                [(*k, n) for k, n in sorted(counts.items())])
            c.execute("delete from ai.security_events where minute < %s", (now - timedelta(days=KEEP_DAYS),))
            c.execute("delete from ai.security_marks where until < %s", (now,))

    def read(self, since: datetime) -> dict[Key, int]:
        with self.pool.connection() as c:
            rows = c.execute("select minute, kind, ip, user_id, detail, n from ai.security_events where minute >= %s "
                             "order by minute desc limit 20000", (since,)).fetchall()
        return {(r[0].astimezone(timezone.utc), r[1], r[2], r[3], r[4]): int(r[5]) for r in rows}   # the server may answer in local time

    def mark(self, kind: str, key: str, until: datetime, by: str) -> None:
        with self.pool.connection() as c:
            c.execute("""insert into ai.security_marks (kind, key, until, created_by) values (%s, %s, %s, %s)
                         on conflict (kind, key) do update set until = excluded.until, created_by = excluded.created_by, created_at = now()""",
                      (kind, key, until, by))

    def unmark(self, kind: str, key: str) -> bool:
        with self.pool.connection() as c:
            return c.execute("delete from ai.security_marks where kind = %s and key = %s", (kind, key)).rowcount > 0

    def marks(self, kind: str, now: datetime) -> dict[str, tuple[datetime, str]]:
        with self.pool.connection() as c:
            return {r[0]: (r[1].astimezone(timezone.utc), r[2]) for r in c.execute("select key, until, created_by from ai.security_marks where kind = %s and until > %s",
                                                          (kind, now)).fetchall()}


class SecurityWatch:
    def __init__(self, backend=None, now=None, clock=time.monotonic) -> None:
        self.backend = backend or MemoryBackend()
        self._now = now or (lambda: datetime.now(timezone.utc))
        self._clock = clock
        self._buffer: dict[Key, int] = {}
        self._lock = threading.Lock()
        self._flush_lock = threading.Lock()
        self._last = float("-inf")
        self._blocked: dict[str, datetime] = {}
        self._blocked_at = float("-inf")

    # ---- recording ----
    def record(self, kind: str, *, ip: str = "", user_id: str = "", detail: str = "") -> None:
        """Count one event. Never raises, never waits for the database."""
        minute = self._now().replace(second=0, microsecond=0)
        with self._lock:
            key = (minute, kind[:40], ip[:64], user_id[:120], detail[:60])
            if key not in self._buffer and len(self._buffer) >= MAX_BUFFER:
                key = (minute, kind[:40], "many", "", "")         # a flood from many addresses must not fill the memory
            self._buffer[key] = self._buffer.get(key, 0) + 1

    def due(self) -> bool:
        return bool(self._buffer) and self._clock() - self._last >= FLUSH_EVERY_S

    def flush(self) -> None:
        with self._flush_lock:
            with self._lock:
                counts, self._buffer = self._buffer, {}
                self._last = self._clock()
            if not counts:
                return
            try:
                self.backend.write(counts, self._now())
            except Exception as exc:  # noqa: BLE001  counted again next time; a security count never breaks a request
                log.error("security write failed type=%s", type(exc).__name__)
                with self._lock:
                    for k, n in counts.items():
                        if k in self._buffer or len(self._buffer) < MAX_BUFFER:
                            self._buffer[k] = self._buffer.get(k, 0) + n

    # ---- blocking ----
    def is_blocked(self, ip: str) -> bool:
        """From a copy at most BLOCK_CACHE_S old. When the list cannot be read, the last known one is used."""
        if self._clock() - self._blocked_at >= BLOCK_CACHE_S:
            self._blocked_at = self._clock()
            try:
                self._blocked = {k: v[0] for k, v in self.backend.marks("block", self._now()).items()}
            except Exception as exc:  # noqa: BLE001
                log.error("block list not read type=%s", type(exc).__name__)
        until = self._blocked.get(ip) if self._blocked else None
        return until is not None and until > self._now()

    def block(self, ip: str, hours: int, by: str) -> None:
        self.backend.mark("block", ip, self._now() + timedelta(hours=hours), by)
        self._blocked_at = float("-inf")

    def unblock(self, ip: str) -> bool:
        self._blocked_at = float("-inf")
        return self.backend.unmark("block", ip)

    def seen(self, alert_id: str, by: str) -> None:
        self.backend.mark("seen", alert_id, self._now() + timedelta(days=SEEN_DAYS), by)

    # ---- the report ----
    def report(self, hours: int = 24) -> dict:
        self.flush()
        now = self._now()
        rows = self.backend.read(now - timedelta(hours=hours))
        blocks, seen = self.backend.marks("block", now), self.backend.marks("seen", now)
        totals: dict[str, int] = defaultdict(int)
        for (_, kind, _, _, _), n in rows.items():
            totals[kind] += n
        recent = sorted(rows.items(), key=lambda x: x[0][0], reverse=True)[:100]
        return {"source": self.backend.source, "hours": hours, "totals": dict(totals),
                "alerts": [a for a in find_alerts(rows) if a["id"] not in seen],
                "events": [{"at": k[0].isoformat(), "kind": k[1], "ip": k[2], "user_id": k[3], "detail": k[4], "count": n} for k, n in recent],
                "blocks": [{"ip": ip, "until": until.isoformat(), "by": by} for ip, (until, by) in sorted(blocks.items())]}


def find_alerts(rows: dict[Key, int]) -> list[dict]:
    """Every rule that was over its limit in some 10 minutes, worst first. One alert per rule, address or person, and day."""
    out = []
    for r in RULES:
        groups: dict[str, dict[datetime, int]] = defaultdict(lambda: defaultdict(int))
        for (minute, kind, ip, user_id, _), n in rows.items():
            who = {"ip": ip, "user_id": user_id, "all": "all"}[r.by]
            if kind in r.kinds and who:
                groups[who][minute] += n
        for who, minutes in groups.items():
            if r.id == "token_guessing" and who == "many":
                continue                                   # that is the flood rule
            peak, last = 0, None
            order = sorted(minutes)
            for end in order:
                total = sum(n for m, n in minutes.items() if end - timedelta(minutes=WINDOW_MIN) < m <= end)
                if total >= r.limit:
                    peak, last = max(peak, total), end
            if last is None:
                continue
            words = _COUNTED.get(r.id)
            n_text = f"{peak} {words[peak != 1]}" if words else str(peak)
            out.append({"id": hashlib.sha256(f"{r.id}|{who}|{last.date()}".encode()).hexdigest()[:16], "rule": r.id, "level": r.level,
                        "text": r.text.format(n=n_text, who=who) + ".", "count": peak, "last_at": last.isoformat(),
                        "ip": who if r.by == "ip" else None, "user_id": who if r.by == "user_id" else None})
    rank = {"high": 0, "medium": 1, "info": 2}
    out.sort(key=lambda a: a["last_at"], reverse=True)
    out.sort(key=lambda a: rank[a["level"]])
    return out
