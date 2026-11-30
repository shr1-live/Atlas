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
                return max(0.1, window_s - (now - q[0]))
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
