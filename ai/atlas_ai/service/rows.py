"""Small, strict storage for Team tasks and Quality (ADR-0081): the tables of sql/012, in Postgres or in memory.

The rules of both features are written once, above this file. Here are only five things: add, get, find, change, drop.
- Every call names the org. Table and column names come from TABLES, never from a request.
- `change(..., where=...)` changes a row only while it still looks as the caller saw it. So two people cannot overwrite each other.
- `together()` makes several calls one: all of them happen, or none. A defect without the notice to QA would be a defect nobody hears of.
"""
from __future__ import annotations

import contextlib
import copy
import threading
import uuid
from datetime import date, datetime, timezone
from typing import Any, Callable, Iterator, Protocol

from .errors import ApiError

# The columns of each table, the same as in sql/012_team_quality.sql (a test compares them).
TABLES: dict[str, tuple[str, ...]] = {
    "qa_projects": ("id", "org_id", "name", "repo", "branch", "qa_user", "members", "notes", "notes_at", "since", "looked_at", "created_by", "created_at"),
    "qa_reviews": ("id", "org_id", "project_id", "pr", "title", "url", "author", "merge_sha", "merged_at", "status", "summary", "try_this", "partly", "created_at", "finished_at"),
    "qa_defects": ("id", "org_id", "project_id", "review_id", "title", "file", "line", "severity", "sure", "reason", "steps", "status", "fixer", "fix_url", "note", "rev",
                   "created_at", "updated_at"),
    "qa_jobs": ("id", "org_id", "project_id", "kind", "ref_id", "body", "status", "tries", "answer", "by_user", "created_at", "taken_at", "finished_at"),
    "team_tasks": ("id", "org_id", "title", "details", "due", "status", "created_by", "assignee", "defect_id", "rev", "created_at", "updated_at", "done_at"),
    "team_events": ("id", "org_id", "item_kind", "item_id", "by_user", "what", "note", "at"),
    "notices": ("id", "org_id", "user_id", "words", "link", "seen", "at"),
}
JSON = {"notes", "try_this", "steps", "body", "answer"}
_UNIQUE = {"qa_projects": lambda r: (r["org_id"], r["repo"].lower()), "qa_reviews": lambda r: (r["project_id"], r["pr"])}
_PARENT = {"qa_reviews": ("project_id", "qa_projects"), "qa_jobs": ("project_id", "qa_projects"), "qa_defects": ("project_id", "qa_projects")}
NOT_READY = "Team tasks and Quality are not set up yet. The database owner must run sql/012_team_quality.sql."
Row = dict[str, Any]


def now() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return str(uuid.uuid4())


def as_id(raw: str, what: str = "This") -> str:
    """A wrong id and a row that is not there give the same answer."""
    try:
        return str(uuid.UUID(raw))
    except (ValueError, AttributeError, TypeError):
        raise ApiError(404, "not_found", f"{what} was not found.") from None


def plain(row: Row, *names: str) -> Row:
    """These columns as JSON values."""
    return {n: row[n].isoformat() if isinstance(row[n], (date, datetime)) else row[n] for n in names}


def _check(table: str, names) -> None:
    wrong = set(names) - set(TABLES[table])
    if wrong:
        raise ValueError(f"no such column in {table}: {sorted(wrong)}")


class Rows(Protocol):
    def add(self, table: str, row: Row) -> Row | None: ...
    def get(self, table: str, org: str, row_id: str) -> Row | None: ...
    def find(self, table: str, org: str, *, newest: str | None = None, oldest: str | None = None, limit: int = 1000, **where) -> list[Row]: ...
    def change(self, table: str, org: str, row_id: str, changes: Row, **where) -> Row | None: ...
    def drop(self, table: str, org: str, row_id: str) -> bool: ...
    def together(self) -> contextlib.AbstractContextManager: ...


class MemoryRows:
    """For tests and the demo. Behaves as the tables do: defaults, unique rows, and a project takes its rows with it."""

    _DEFAULTS: dict[str, Callable[[], Row]] = {
        "qa_projects": lambda: {"members": [], "notes": None, "notes_at": None, "since": now(), "looked_at": None, "created_at": now()},
        "qa_reviews": lambda: {"author": "", "status": "waiting", "summary": "", "try_this": [], "partly": False, "created_at": now(), "finished_at": None},
        "qa_defects": lambda: {"review_id": None, "file": "", "line": None, "sure": False, "reason": "", "steps": [], "status": "found", "fixer": None, "fix_url": None,
                               "note": "", "rev": 1, "created_at": now(), "updated_at": now()},
        "qa_jobs": lambda: {"ref_id": None, "body": {}, "status": "waiting", "tries": 0, "answer": None, "by_user": None, "created_at": now(), "taken_at": None, "finished_at": None},
        "team_tasks": lambda: {"details": "", "due": None, "status": "todo", "defect_id": None, "rev": 1, "created_at": now(), "updated_at": now(), "done_at": None},
        "team_events": lambda: {"by_user": None, "note": "", "at": now()},
        "notices": lambda: {"seen": False, "at": now()},
    }

    def __init__(self) -> None:
        self._t: dict[str, dict[Any, Row]] = {t: {} for t in TABLES}
        self._lock, self._n = threading.RLock(), 0

    @contextlib.contextmanager
    def together(self) -> Iterator[None]:
        with self._lock:
            before = copy.deepcopy(self._t)
            try:
                yield
            except BaseException:
                self._t = before
                raise

    def add(self, table: str, row: Row) -> Row | None:
        _check(table, row)
        with self._lock:
            self._n += 1
            full = {**self._DEFAULTS[table](), "id": self._n if table == "team_events" else new_id(), **copy.deepcopy(row)}
            missing = set(TABLES[table]) - set(full)
            if missing:
                raise ValueError(f"{table} needs {sorted(missing)}")
            key = _UNIQUE.get(table)
            if key and any(key(r) == key(full) for r in self._t[table].values()):
                return None
            if table in _PARENT and full[_PARENT[table][0]] not in self._t[_PARENT[table][1]]:
                raise ValueError(f"{table}: the project is gone")
            self._t[table][full["id"]] = full
            return copy.deepcopy(full)

    @staticmethod
    def _fits(row: Row, where: Row) -> bool:
        return all(row[k] in v if isinstance(v, (list, tuple, set)) else row[k] == v for k, v in where.items())

    def get(self, table: str, org: str, row_id: str) -> Row | None:
        with self._lock:
            r = self._t[table].get(row_id)
            return copy.deepcopy(r) if r and r["org_id"] == org else None

    def find(self, table: str, org: str, *, newest: str | None = None, oldest: str | None = None, limit: int = 1000, **where) -> list[Row]:
        _check(table, [*where, *filter(None, (newest, oldest))])
        with self._lock:
            out = [r for r in self._t[table].values() if r["org_id"] == org and self._fits(r, where)]
            by = newest or oldest
            if by:
                out.sort(key=lambda r: r[by], reverse=bool(newest))
            return copy.deepcopy(out[:limit])

    def change(self, table: str, org: str, row_id: str, changes: Row, **where) -> Row | None:
        _check(table, [*changes, *where])
        with self._lock:
            r = self._t[table].get(row_id)
            if r is None or r["org_id"] != org or not self._fits(r, where):
                return None
            r.update(copy.deepcopy(changes))
            return copy.deepcopy(r)

    def drop(self, table: str, org: str, row_id: str) -> bool:
        with self._lock:
            r = self._t[table].get(row_id)
            if r is None or r["org_id"] != org:
                return False
            del self._t[table][row_id]
            gone = {row_id} if table == "qa_defects" else set()
            if table in ("qa_projects", "qa_reviews"):
                column = "project_id" if table == "qa_projects" else "review_id"
                for t in ("qa_reviews", "qa_jobs", "qa_defects"):
                    if column not in TABLES[t]:
                        continue
                    for k in [k for k, x in self._t[t].items() if x[column] == row_id]:
                        if t == "qa_defects":
                            gone.add(k)
                        del self._t[t][k]
            for x in self._t["team_tasks"].values():
                if x["defect_id"] in gone:
                    x["defect_id"] = None
            return True


class PgRows:
    """The tables of sql/012. A missing table is a clear 503; nothing else depends on it."""

    def __init__(self, pool) -> None:
        self.pool, self._own = pool, threading.local()

    @contextlib.contextmanager
    def _connection(self):
        c = getattr(self._own, "c", None)
        if c is not None:                              # inside together(): the same connection, so the same transaction
            yield c
            return
        with self.pool.connection() as c:
            yield c

    @contextlib.contextmanager
    def together(self) -> Iterator[None]:
        if getattr(self._own, "c", None) is not None:
            yield
            return
        with self.pool.connection() as c, c.transaction():
            self._own.c = c
            try:
                yield
            finally:
                self._own.c = None

    def _run(self, sql: str, values: list):
        try:
            with self._connection() as c:
                cur = c.execute(sql, values)
                return cur.fetchall() if cur.description else cur.rowcount
        except Exception as exc:  # noqa: BLE001
            if type(exc).__name__ == "UndefinedTable":
                raise ApiError(503, "team_not_ready", NOT_READY) from None
            raise

    @staticmethod
    def _value(name: str, v):
        if name in JSON and v is not None:
            from psycopg.types.json import Jsonb
            return Jsonb(v)
        return v

    @staticmethod
    def _rows(table: str, got) -> list[Row]:
        return [{n: str(v) if isinstance(v, uuid.UUID) else v for n, v in zip(TABLES[table], r)} for r in got]

    @staticmethod
    def _where(where: Row) -> tuple[str, list]:
        """Column names were checked against TABLES before this. Everything is compared as text, because ids come as text."""
        sql, values = "", []
        for k, v in where.items():
            if v is None:
                sql += f" and {k} is null"
            elif isinstance(v, (list, tuple, set)):
                sql += f" and {k}::text = any(%s::text[])"
                values.append([str(x) for x in v])
            else:
                sql += f" and {k} = %s"
                values.append(v)
        return sql, values

    def add(self, table: str, row: Row) -> Row | None:
        _check(table, row)
        row = row if table == "team_events" else {"id": new_id(), **row}
        names = list(row)
        got = self._run(f"insert into ai.{table} ({', '.join(names)}) values ({', '.join(['%s'] * len(names))}) on conflict do nothing returning {', '.join(TABLES[table])}",
                        [self._value(n, row[n]) for n in names])
        return self._rows(table, got)[0] if got else None

    def get(self, table: str, org: str, row_id: str) -> Row | None:
        got = self._run(f"select {', '.join(TABLES[table])} from ai.{table} where org_id = %s and id = %s", [org, row_id])
        return self._rows(table, got)[0] if got else None

    def find(self, table: str, org: str, *, newest: str | None = None, oldest: str | None = None, limit: int = 1000, **where) -> list[Row]:
        _check(table, [*where, *filter(None, (newest, oldest))])
        sql, values = self._where(where)
        order = f" order by {newest or oldest}{' desc' if newest else ''}" if newest or oldest else ""
        return self._rows(table, self._run(f"select {', '.join(TABLES[table])} from ai.{table} where org_id = %s{sql}{order} limit %s", [org, *values, limit]))

    def change(self, table: str, org: str, row_id: str, changes: Row, **where) -> Row | None:
        _check(table, [*changes, *where])
        sql, values = self._where(where)
        got = self._run(f"update ai.{table} set {', '.join(f'{n} = %s' for n in changes)} where org_id = %s and id = %s{sql} returning {', '.join(TABLES[table])}",
                        [*[self._value(n, v) for n, v in changes.items()], org, row_id, *values])
        return self._rows(table, got)[0] if got else None

    def drop(self, table: str, org: str, row_id: str) -> bool:
        return self._run(f"delete from ai.{table} where org_id = %s and id = %s", [org, row_id]) > 0
