"""Security watch: count what was refused or changed, warn by fixed rules, let an admin block an address.

- Counts only: kind, internet address, user id and a short code, per minute. Never a question, a text, a token or a key.
- Rules are plain numbers in RULES. No AI decides what is an attack, and nothing is blocked without an admin.
- A request only adds to a counter in memory and reads a list in memory. One background thread talks to the database, so a slow or
  broken database cannot slow a request (`kick`).
- A flood from many addresses is cut to MAX_IPS per minute and kind; the rest is counted under "many".
- What it cannot see: password guesses (Supabase handles those) and requests to the Core API.
"""
from __future__ import annotations

import hashlib
import ipaddress
import logging
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

log = logging.getLogger("atlas_ai.security")
KEEP_DAYS = 30
WINDOW_MIN = 10
FLUSH_EVERY_S = 3.0
MAX_BUFFER = 2_000
MAX_IPS = 15                     # different addresses kept per minute and kind
NOISY = ("token_refused", "limited", "chat_signature", "blocked")   # anyone on the internet can cause these: kept 7 days, without a route
NOISY_KEEP_DAYS = 7
MAX_ROWS_READ = 60_000
MAX_BLOCK_HOURS = 168
SEEN_DAYS = 31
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


def _address(raw: str):
    """The address in some text, without a port, brackets or an IPv4-in-IPv6 wrapper. None: it is not an address."""
    t = raw.strip().removesuffix("/64")
    if t.startswith("["):
        t = t[1:].partition("]")[0]
    elif t.count(":") == 1:
        t = t.partition(":")[0]
    try:
        ip = ipaddress.ip_address(t.partition("%")[0])
    except ValueError:
        return None
    return ip.ipv4_mapped if ip.version == 6 and ip.ipv4_mapped else ip


def clean_ip(raw: str) -> str | None:
    """One normal form per address. IPv6 becomes its /64 network, because one customer owns all of it and can change the rest."""
    ip = _address(raw)
    if ip is None:
        return None
    return str(ip) if ip.version == 4 else str(ipaddress.ip_network((ip, 64), strict=False))


def blockable(raw: str) -> bool:
    ip = _address(raw)
    return ip is not None and ip.is_global


Mark = tuple[datetime, str, datetime]                # until, by whom, since


class MemoryBackend:
    """Events and marks in memory (a restart loses them)."""
    source = "memory"

    def __init__(self) -> None:
        self._rows: dict[Key, int] = {}
        self._marks: dict[tuple[str, str], Mark] = {}
        self._lock = threading.Lock()

    def write(self, counts: dict[Key, int], now: datetime) -> None:
        with self._lock:
            for k, n in counts.items():
                self._rows[k] = self._rows.get(k, 0) + n
            old, noisy = now - timedelta(days=KEEP_DAYS), now - timedelta(days=NOISY_KEEP_DAYS)
            for k in [k for k in self._rows if k[0] < (noisy if k[1] in NOISY else old)]:
                del self._rows[k]
            while len(self._rows) > MAX_ROWS_READ:
                del self._rows[next(iter(self._rows))]

    def read(self, since: datetime) -> dict[Key, int]:
        with self._lock:
            return {k: n for k, n in self._rows.items() if k[0] >= since}

    def mark(self, kind: str, key: str, until: datetime, by: str, now: datetime) -> None:
        with self._lock:
            self._marks[(kind, key)] = (until, by, now)

    def unmark(self, kind: str, key: str) -> bool:
        with self._lock:
            return self._marks.pop((kind, key), None) is not None

    def marks(self, kind: str, now: datetime) -> dict[str, Mark]:
        with self._lock:
            return {k: v for (kd, k), v in self._marks.items() if kd == kind and v[0] > now}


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
            c.execute("delete from ai.security_events where minute < %s or (minute < %s and kind = any(%s))",
                      (now - timedelta(days=KEEP_DAYS), now - timedelta(days=NOISY_KEEP_DAYS), list(NOISY)))
            c.execute("delete from ai.security_marks where until < %s", (now,))

    def read(self, since: datetime) -> dict[Key, int]:
        # Two reads, so that a flood of refused sign-ins never pushes the rare, important rows out.
        rows = []
        with self.pool.connection() as c:
            for noisy in (False, True):
                rows += c.execute(f"select minute, kind, ip, user_id, detail, n from ai.security_events where minute >= %s "
                                  f"and {'' if noisy else 'not '}(kind = any(%s)) order by minute desc limit %s",
                                  (since, list(NOISY), MAX_ROWS_READ)).fetchall()
        return {(r[0].astimezone(timezone.utc), r[1], r[2], r[3], r[4]): int(r[5]) for r in rows}   # the server may answer in local time

    def mark(self, kind: str, key: str, until: datetime, by: str, now: datetime) -> None:
        with self.pool.connection() as c:
            c.execute("""insert into ai.security_marks (kind, key, until, created_by, created_at) values (%s, %s, %s, %s, %s)
                         on conflict (kind, key) do update set until = excluded.until, created_by = excluded.created_by,
                             created_at = excluded.created_at""", (kind, key, until, by, now))

    def unmark(self, kind: str, key: str) -> bool:
        with self.pool.connection() as c:
            return c.execute("delete from ai.security_marks where kind = %s and key = %s", (kind, key)).rowcount > 0

    def marks(self, kind: str, now: datetime) -> dict[str, Mark]:
        with self.pool.connection() as c:
            return {r[0]: (r[1].astimezone(timezone.utc), r[2], r[3].astimezone(timezone.utc))
                    for r in c.execute("select key, until, created_by, created_at from ai.security_marks where kind = %s and until > %s",
                                                          (kind, now)).fetchall()}


class SecurityWatch:
    def __init__(self, backend=None, now=None, clock=time.monotonic) -> None:
        self.backend = backend or MemoryBackend()
        self._now = now or (lambda: datetime.now(timezone.utc))
        self._clock = clock
        self._buffer: dict[Key, int] = {}
        self._ips: dict[tuple[datetime, str], set[str]] = {}
        self._lock = threading.Lock()
        self._db_lock = threading.Lock()
        self._busy = False
        self._last = float("-inf")
        self._blocked: dict[str, datetime] = {}

    # ---- recording: memory only, never raises, never waits ----
    def record(self, kind: str, *, ip: str = "", user_id: str = "", detail: str = "") -> None:
        minute = self._now().replace(second=0, microsecond=0)
        with self._lock:
            if ip:
                seen = self._ips.get((minute, kind))
                if seen is None:
                    for k in [k for k in self._ips if k[0] < minute]:
                        del self._ips[k]
                    seen = self._ips.setdefault((minute, kind), set())
                if ip not in seen:
                    if len(seen) >= MAX_IPS:
                        ip = "many"
                    else:
                        seen.add(ip)
            key = (minute, kind[:40], ip[:64], user_id[:120], "" if kind in NOISY else detail[:60])
            if key not in self._buffer and len(self._buffer) >= MAX_BUFFER:
                key = (minute, kind[:40], "", user_id[:120], "")      # never drop who did it
                if key not in self._buffer and len(self._buffer) >= 2 * MAX_BUFFER:
                    return
            self._buffer[key] = self._buffer.get(key, 0) + 1

    # ---- the background thread ----
    def kick(self) -> None:
        """Called after every request. Starts one short background run when it is time; returns at once."""
        with self._lock:
            now = self._clock()
            if self._busy or now - self._last < (FLUSH_EVERY_S if self._buffer else BLOCK_CACHE_S):
                return
            self._busy, self._last = True, now

        def run() -> None:
            try:
                self.flush()
                self.refresh()
            finally:
                self._busy = False
        try:
            threading.Thread(target=run, daemon=True, name="security-watch").start()
        except RuntimeError:
            self._busy = False

    def flush(self) -> None:
        with self._db_lock:
            with self._lock:
                counts, self._buffer = self._buffer, {}
            if not counts:
                return
            try:
                self.backend.write(counts, self._now())
            except Exception as exc:  # noqa: BLE001  counted again next time
                log.error("security write failed type=%s", type(exc).__name__)
                with self._lock:
                    for k, n in counts.items():
                        if k in self._buffer or len(self._buffer) < MAX_BUFFER:
                            self._buffer[k] = self._buffer.get(k, 0) + n

    def refresh(self) -> None:
        """Read the block list (another copy of the service may have changed it). On a failure the last known list stays."""
        try:
            self._blocked = {k: v[0] for k, v in self.backend.marks("block", self._now()).items()}
        except Exception as exc:  # noqa: BLE001
            log.error("block list not read type=%s", type(exc).__name__)

    # ---- blocking ----
    def is_blocked(self, ip: str) -> bool:
        """From the list in memory: no database here."""
        until = self._blocked.get(ip)
        return until is not None and until > self._now()

    def block(self, ip: str, hours: int, by: str) -> None:
        now = self._now()
        self.backend.mark("block", ip, now + timedelta(hours=hours), by, now)
        self.refresh()

    def unblock(self, ip: str) -> bool:
        done = self.backend.unmark("block", ip)
        self.refresh()
        return done

    def seen(self, alert_id: str, by: str, last_at: datetime | None = None) -> None:
        """`last_at`: up to where the admin saw it. What came while the page was open, or after the click, counts as new."""
        now = self._now()
        self.backend.mark("seen", alert_id[:16], now + timedelta(days=SEEN_DAYS), by, min(now, last_at or now).astimezone(timezone.utc))

    # ---- the report ----
    def report(self, hours: int = 24) -> dict:
        self.flush()
        now = self._now()
        rows = self.backend.read(now - timedelta(hours=hours))
        blocks = self.backend.marks("block", now)
        seen = {k: v[2] for k, v in self.backend.marks("seen", now).items()}
        totals: dict[str, int] = defaultdict(int)
        for (_, kind, _, _, _), n in rows.items():
            totals[kind] += n
        recent = sorted(rows.items(), key=lambda x: x[0][0], reverse=True)[:100]
        return {"source": self.backend.source, "hours": hours, "totals": dict(totals),
                "alerts": find_alerts(rows, seen),
                "events": [{"at": k[0].isoformat(), "kind": k[1], "ip": k[2], "user_id": k[3], "detail": k[4], "count": n} for k, n in recent],
                "blocks": [{"ip": ip, "until": until.isoformat(), "by": by} for ip, (until, by, _) in sorted(blocks.items())]}


def find_alerts(rows: dict[Key, int], seen: dict[str, datetime] | None = None) -> list[dict]:
    """Every rule that was over its limit in some 10 minutes, worst first. One alert per rule, address or person, and day.
    `seen`: when an admin said "I have seen it". Only what came AFTER that can raise the same alert again."""
    seen = seen or {}
    by_kind: dict[str, list[tuple[Key, int]]] = defaultdict(list)
    for k, n in rows.items():
        by_kind[k[1]].append((k, n))
    out = []
    for r in RULES:
        groups: dict[str, dict[datetime, int]] = defaultdict(lambda: defaultdict(int))
        for kind in r.kinds:
            for (minute, _, ip, user_id, _), n in by_kind.get(kind, ()):
                who = {"ip": ip, "user_id": user_id, "all": "all"}[r.by]
                if who and not (who == "many" and r.id == "token_guessing"):      # token_flood already tells that one
                    groups[who][minute] += n
        for who, minutes in groups.items():
            key = hashlib.sha256(f"{r.id}|{who}".encode()).hexdigest()[:16]
            after = seen.get(key)
            peak, last, total = 0, None, 0
            window: deque[tuple[datetime, int]] = deque()
            for minute in sorted(minutes):
                if after is not None and minute <= after:
                    continue
                window.append((minute, minutes[minute]))
                total += minutes[minute]
                while window[0][0] <= minute - timedelta(minutes=WINDOW_MIN):
                    total -= window.popleft()[1]
                if total >= r.limit:
                    peak, last = max(peak, total), minute
            if last is None:
                continue
            ip = who if r.by == "ip" and who != "many" else None
            words = _COUNTED.get(r.id)
            n_text = f"{peak} {words[peak != 1]}" if words else str(peak)
            part = hashlib.sha256(f"{last.date()}|{after}".encode()).hexdigest()[:6]
            out.append({"id": f"{key}-{part}", "rule": r.id, "level": r.level,
                        "text": r.text.replace("The address {who}" if who == "many" else "\0", "Many addresses").format(n=n_text, who="many addresses" if who == "many" else who) + ".", "count": peak, "last_at": last.isoformat(),
                        "ip": ip, "user_id": who if r.by == "user_id" else None})
    rank = {"high": 0, "medium": 1, "info": 2}
    out.sort(key=lambda a: a["last_at"], reverse=True)
    out.sort(key=lambda a: rank[a["level"]])
    return out
