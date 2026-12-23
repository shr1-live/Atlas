"""Knowledge gaps: questions Atlas refused and that a person asked to have covered.

Privacy: nothing is stored by itself. A row is written only when the person presses "Ask for this to be added".
The person is kept as a one-way code, only so that asking twice counts once. Rows are deleted after KEEP_DAYS.
Questions that use the same topic words are one gap (gap_key).
"""
from __future__ import annotations

import hashlib
import re
import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Protocol

from .errors import ApiError

KEEP_DAYS = 180
MAX_ROWS = 5_000
MAX_PER_PERSON = 50               # one person cannot fill the list for everyone
_WORD = re.compile(r"[^\W_]+")    # letters of every language
_SMALL = frozenset("a an and are as at be can do does for from has have how i if in is it me my of on or our please that the there this to we what when where which who why will with you your".split())


TOO_MANY = f"You have asked for {MAX_PER_PERSON} topics already. Tell an admin instead."


def gap_key(question: str) -> str:
    words = " ".join(sorted({w for w in _WORD.findall(question.lower()) if w not in _SMALL})) or question.strip().lower()
    return hashlib.sha256(words.encode()).hexdigest()[:24]


def person_code(org_id: str, user_id: str) -> str:
    return hashlib.sha256(f"gap:{org_id}:{user_id}".encode()).hexdigest()[:24]


@dataclass(frozen=True)
class Gap:
    key: str
    question: str        # the newest wording
    people: int
    last_asked: str
    done: bool

    def body(self) -> dict:
        return {"key": self.key, "question": self.question, "people": self.people,
                "last_asked": self.last_asked, "done": self.done}


class GapStore(Protocol):
    def add(self, org_id: str, question: str, user_id: str) -> None: ...
    def list(self, org_id: str) -> list[Gap]: ...
    def set_done(self, org_id: str, key: str, done: bool) -> bool: ...
    def delete(self, org_id: str, key: str) -> bool: ...


def _order(gaps: list[Gap]) -> list[Gap]:
    return sorted(sorted(gaps, key=lambda g: g.last_asked, reverse=True), key=lambda g: (g.done, -g.people))


class MemoryGapStore:
    def __init__(self, now=None) -> None:
        self._now = now or (lambda: datetime.now(timezone.utc))
        self._rows: dict[tuple[str, str, str], dict] = {}
        self._lock = threading.Lock()

    def _prune(self) -> None:
        cut = self._now() - timedelta(days=KEEP_DAYS)
        for k in [k for k, r in self._rows.items() if r["at"] < cut]:
            del self._rows[k]

    def add(self, org_id: str, question: str, user_id: str) -> None:
        with self._lock:
            self._prune()
            k = (org_id, gap_key(question), person_code(org_id, user_id))
            if k not in self._rows and len(self._rows) >= MAX_ROWS:
                raise ApiError(429, "gaps_full", "The list of missing topics is full. Tell an admin.")
            if k not in self._rows and sum(1 for o, _, w in self._rows if (o, w) == (k[0], k[2])) >= MAX_PER_PERSON:
                raise ApiError(429, "gaps_full", TOO_MANY)
            self._rows[k] = {"q": question, "at": self._now(), "done": False}
            for (o, g, _), r in self._rows.items():      # asked again: the topic is open again
                if (o, g) == k[:2]:
                    r["done"] = False

    def list(self, org_id: str) -> list[Gap]:
        with self._lock:
            self._prune()
            groups: dict[str, list[dict]] = {}
            for (o, g, _), r in self._rows.items():
                if o == org_id:
                    groups.setdefault(g, []).append(r)
        out = []
        for key, rows in groups.items():
            newest = max(rows, key=lambda r: r["at"])
            out.append(Gap(key, newest["q"], len(rows), newest["at"].isoformat(), all(r["done"] for r in rows)))
        return _order(out)

    def set_done(self, org_id: str, key: str, done: bool) -> bool:
        with self._lock:
            rows = [r for (o, g, _), r in self._rows.items() if (o, g) == (org_id, key)]
            for r in rows:
                r["done"] = done
        return bool(rows)

    def delete(self, org_id: str, key: str) -> bool:
        with self._lock:
            gone = [k for k in self._rows if k[:2] == (org_id, key)]
            for k in gone:
                del self._rows[k]
        return bool(gone)


class PgGapStore:
    """ai.knowledge_gaps (sql/005). A missing table is a clear 503; nothing else in the service depends on it."""

    def __init__(self, pool) -> None:
        self.pool = pool

    def _run(self, fn):
        try:
            with self.pool.connection() as c:
                return fn(c)
        except ApiError:
            raise
        except Exception as exc:  # noqa: BLE001
            if type(exc).__name__ == "UndefinedTable":
                raise ApiError(503, "gaps_not_ready", "The list of missing topics is not set up yet. The database owner must "
                               "run sql/005_knowledge.sql.") from None
            raise

    def add(self, org_id: str, question: str, user_id: str) -> None:
        def go(c):
            with c.transaction():
                c.execute("delete from ai.knowledge_gaps where asked_at < now() - make_interval(days => %s)", (KEEP_DAYS,))
                key, who = gap_key(question), person_code(org_id, user_id)
                mine = c.execute("select count(*) from ai.knowledge_gaps where org_id = %s and asked_by = %s and gap_key <> %s",
                                 (org_id, who, key)).fetchone()[0]
                if mine >= MAX_PER_PERSON:
                    raise ApiError(429, "gaps_full", TOO_MANY)
                n = c.execute("select count(*) from ai.knowledge_gaps where not (org_id = %s and gap_key = %s and asked_by = %s)",
                              (org_id, key, who)).fetchone()[0]
                if n >= MAX_ROWS:
                    raise ApiError(429, "gaps_full", "The list of missing topics is full. Tell an admin.")
                c.execute("""insert into ai.knowledge_gaps (org_id, gap_key, question, asked_by) values (%s, %s, %s, %s)
                             on conflict (org_id, gap_key, asked_by) do update set question = excluded.question, asked_at = now()""",
                          (org_id, key, question, who))
                c.execute("update ai.knowledge_gaps set done = false where org_id = %s and gap_key = %s and done", (org_id, key))
        self._run(go)

    def list(self, org_id: str) -> list[Gap]:
        rows = self._run(lambda c: c.execute(
            """select gap_key, (array_agg(question order by asked_at desc))[1], count(*), max(asked_at), bool_and(done)
               from ai.knowledge_gaps where org_id = %s and asked_at >= now() - make_interval(days => %s)
               group by gap_key""", (org_id, KEEP_DAYS)).fetchall())
        return _order([Gap(r[0], r[1], int(r[2]), r[3].isoformat(), bool(r[4])) for r in rows])

    def set_done(self, org_id: str, key: str, done: bool) -> bool:
        return self._run(lambda c: c.execute("update ai.knowledge_gaps set done = %s where org_id = %s and gap_key = %s",
                                             (done, org_id, key)).rowcount > 0)

    def delete(self, org_id: str, key: str) -> bool:
        return self._run(lambda c: c.execute("delete from ai.knowledge_gaps where org_id = %s and gap_key = %s",
                                             (org_id, key)).rowcount > 0)
