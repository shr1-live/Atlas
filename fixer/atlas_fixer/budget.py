"""What the AI work on this computer uses: which model, how many tokens, what it would cost. And a hard limit for a day.

The numbers come from Claude Code itself. With a Claude plan you do not pay them; they still show how much of your plan a job took. A model
on this computer costs nothing. When the limit of the day is reached, no new job starts until tomorrow, and a running one stops at its
next step. A small task goes to the small, cheap model first; when the tests do not pass, the normal model takes over.
"""
from __future__ import annotations

import json
import os
import re
import statistics
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

FILE = "spend.json"
SMALL_MODEL = "haiku"
KEEP_DAYS, MAX_ROWS = 60, 3000
_BIG = re.compile(r"\b(?:architect\w*|security|auth\w*|login|password|payment\w*|migrat\w*|database|refactor\w*|redesign|rewrite|concurren\w*|performance|encrypt\w*|permission\w*|race|deadlock|whole|entire|every(?:where)?|all (?:pages|files|tests))\b", re.IGNORECASE)
_SMALL = re.compile(r"\b(?:typo|spelling|rename|wording|text|label|comment|readme|docs?|documentation|colou?r|title|translation|changelog|link|padding|margin|log message)\b", re.IGNORECASE)


class BudgetError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def is_small(task: str) -> bool:
    """Only when it clearly is: a wrong yes costs a second run."""
    return len(task) <= 600 and bool(_SMALL.search(task)) and not _BIG.search(task)


class Budget:
    def __init__(self, home: Path) -> None:
        self.file = home / FILE
        self._lock = threading.RLock()

    def _read(self) -> dict:
        try:
            d = json.loads(self.file.read_text("utf-8-sig"))
            if isinstance(d, dict) and isinstance(d.get("rows"), list):
                return {"limit": d["limit"] if isinstance(d.get("limit"), (int, float)) and not isinstance(d.get("limit"), bool) and d["limit"] > 0 else None, "route": d.get("route") is not False,
                        "rows": [r for r in d["rows"] if isinstance(r, dict) and isinstance(r.get("at"), (int, float))]}
        except (OSError, ValueError):
            pass
        return {"limit": None, "route": True, "rows": []}

    def _write(self, d: dict) -> None:
        since = time.time() - KEEP_DAYS * 86400
        d["rows"] = [r for r in d["rows"] if r["at"] >= since][-MAX_ROWS:]
        self.file.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".new")
        tmp.write_text(json.dumps(d), "utf-8")
        os.replace(tmp, self.file)

    def set(self, limit, route) -> None:
        if limit is not None and (not isinstance(limit, (int, float)) or isinstance(limit, bool) or not 0.1 <= limit <= 1000):
            raise BudgetError(400, "bad_limit", "The limit is a number of dollars from 0.1 to 1000, or empty for no limit.")
        if not isinstance(route, bool):
            raise BudgetError(400, "bad_limit", "route must be true or false")
        with self._lock:
            self._write({**self._read(), "limit": limit, "route": route})

    def add(self, job: str, kind: str, model: str, tokens_in: int, tokens_out: int, cost: float | None, seconds: float) -> None:
        try:
            with self._lock:
                d = self._read()
                d["rows"].append({"at": time.time(), "job": job, "kind": kind, "model": str(model)[:60], "in": int(tokens_in), "out": int(tokens_out), "cost": round(float(cost), 5) if cost is not None else None, "s": round(seconds, 1)})
                self._write(d)
        except (OSError, ValueError, TypeError):
            pass                                       # a number that is lost must not stop the work

    @staticmethod
    def _day(rows: list[dict], day) -> list[dict]:
        return [r for r in rows if datetime.fromtimestamp(r["at"]).date() == day]

    def left(self) -> float | None:
        """Dollars left today. None: no limit."""
        d = self._read()
        return None if d["limit"] is None else d["limit"] - sum(r["cost"] or 0 for r in self._day(d["rows"], datetime.now().date()))

    def over(self) -> bool:
        left = self.left()
        return left is not None and left <= 0

    @property
    def route(self) -> bool:
        return self._read()["route"]

    def guess(self, kind: str) -> dict | None:
        """What such a job took before (the middle one of the last 10). None: there was none yet, so there is no honest guess."""
        jobs: dict[str, dict] = {}
        for r in self._read()["rows"]:
            if r.get("kind") == kind:
                j = jobs.setdefault(r["job"], {"tokens": 0, "cost": 0.0, "s": 0.0})
                j["tokens"] += r["in"] + r["out"]
                j["cost"] += r["cost"] or 0
                j["s"] += r["s"]
        last = list(jobs.values())[-10:]
        return {"jobs": len(last), **{k: round(statistics.median(j[k] for j in last), 3) for k in ("tokens", "cost", "s")}} if last else None

    def view(self) -> dict:
        d = self._read()
        today = datetime.now().date()

        def sum_up(rows: list[dict]) -> dict:
            return {"jobs": len({r["job"] for r in rows}), "tokens": sum(r["in"] + r["out"] for r in rows), "cost": round(sum(r["cost"] or 0 for r in rows), 3)}
        models: dict[str, list[dict]] = {}
        for r in d["rows"]:
            if datetime.fromtimestamp(r["at"]).date() > today - timedelta(days=30):
                models.setdefault(r["model"], []).append(r)
        return {"limit": d["limit"], "route": d["route"], "today": sum_up(self._day(d["rows"], today)),
                "days": [{"day": str(x), **sum_up(self._day(d["rows"], x))} for x in (today - timedelta(days=n) for n in range(13, -1, -1))],
                "models": sorted(({"model": m, **sum_up(r)} for m, r in models.items()), key=lambda x: -x["tokens"])[:8],
                "guess": {k: self.guess(k) for k in ("small", "code", "build")}}
