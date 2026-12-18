"""Rate limits behind interfaces (D-037). In memory now; Postgres counters later."""
from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Callable, Protocol


class RateLimiter(Protocol):
    def hit(self, key: str, limit: int, window_s: float) -> float | None:
        """Count one call. Return None if allowed, else seconds until the next call is allowed."""
        ...


class DailyCounter(Protocol):
    def try_take(self, key: str, cap: int) -> bool:
        """Take one unit of today's budget for key. False when the cap is used up."""
        ...


class InMemoryRateLimiter:
    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def hit(self, key: str, limit: int, window_s: float) -> float | None:
        now = self._clock()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] >= window_s:
                q.popleft()
            if len(q) >= limit:
                return max(0.1, window_s - (now - q[0])) if q else window_s  # limit 0: q is empty
            q.append(now)
            return None


class InMemoryDailyCounter:
    def __init__(self, today: Callable[[], str] | None = None):
        self._today = today or (lambda: datetime.now(timezone.utc).strftime("%Y-%m-%d"))
        self._used: dict[tuple[str, str], int] = {}
        self._lock = threading.Lock()

    def try_take(self, key: str, cap: int) -> bool:
        day = self._today()
        with self._lock:
            k = (day, key)
            if self._used.get(k, 0) >= cap:
                return False
            self._used[k] = self._used.get(k, 0) + 1
            return True

    def used(self, key: str) -> int:
        """Units taken today for key (read only; the admin list shows it)."""
        with self._lock:
            return self._used.get((self._today(), key), 0)


class FailureLimiter:
    """Counts failed attempts per key (for example a client IP). `blocked` is checked BEFORE the
    attempt is authenticated; `record` is called after a failure."""

    def __init__(self, limit: int, window_s: float = 60.0,
                 clock: Callable[[], float] = time.monotonic, max_keys: int = 10_000):
        self._limit, self._window, self._clock, self._max = limit, window_s, clock, max_keys
        self._fails: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def _trim(self, q: deque, now: float) -> None:
        while q and now - q[0] >= self._window:
            q.popleft()

    def blocked(self, key: str) -> float | None:
        """Seconds to wait if the key is over the limit, else None."""
        now = self._clock()
        with self._lock:
            q = self._fails.get(key)
            if not q:
                return None
            self._trim(q, now)
            if not q:
                del self._fails[key]
                return None
            return max(0.1, self._window - (now - q[0])) if len(q) >= self._limit else None

    def record(self, key: str) -> None:
        now = self._clock()
        with self._lock:
            if key not in self._fails and len(self._fails) >= self._max:
                for k in [k for k, q in self._fails.items() if not q or now - q[-1] >= self._window]:
                    del self._fails[k]
                if len(self._fails) >= self._max:
                    return  # table full of live offenders: do not grow
            q = self._fails.setdefault(key, deque())
            self._trim(q, now)
            q.append(now)
