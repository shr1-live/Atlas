"""A small state machine with checkpoints, and the one workflow Atlas runs with it: "is this missing topic covered now?".

    find -> ask -+-> approve (waits for an admin) -+-> cover -> done
                 |                                 +-> rejected
                 +-> still_missing

Rules:
- After every node the whole run is saved. A run that stopped half-way goes on at the node that did not finish.
- A node with side effects must be safe to run twice (it can stop between doing and saving). `cover` sets a flag to true.
- Two requests never work on one run: every save checks the version it read (optimistic lock).
- The AI never closes a topic. Only `approve` leads to `cover`, and only a signed-in admin's decision leaves `approve`.
- The answer is kept only while the run waits; the trace holds node names, times and outcomes, never text.
"""
from __future__ import annotations

import contextvars
import json
import threading
import time
import uuid
from collections.abc import Callable
from copy import deepcopy
from dataclasses import dataclass, field, replace
from typing import Protocol

from ..llm.base import call_with_timeout
from .errors import ApiError

MAX_NODES = 20                 # a loop in the graph ends here
ASK_S = 200.0                  # longer than the longest answer window (a slow model on a laptop)
STALE_S = 300.0                # a run nobody touched for this long was left by a crash. Longer than any step
RESUME_S = 900.0               # an old yes is not carried out later than this: the topic is asked again
KEEP_DAYS = 180
TRANSIENT = (TimeoutError, ConnectionError)   # not CallTimeout: that step may still be running, a second one beside it helps nobody
_TRANSIENT_NAMES = frozenset({"OperationalError", "PoolTimeout", "InterfaceError"})   # psycopg, imported only with Postgres


def is_transient(exc: Exception) -> bool:
    return isinstance(exc, TRANSIENT) or type(exc).__name__ in _TRANSIENT_NAMES


@dataclass
class Run:
    org_id: str
    key: str
    node: str
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    status: str = "running"    # running | waiting | done | failed
    state: dict = field(default_factory=dict)
    trace: list[dict] = field(default_factory=list)
    version: int = 0
    updated: float = field(default_factory=time.time)


@dataclass(frozen=True)
class Node:
    run: Callable[[dict], dict]            # state in, changes out
    next: Callable[[dict], str | None]     # the branch; None ends the run
    attempts: int = 1                      # more than one only for work that is safe to repeat
    timeout_s: float = 30.0
    waits: bool = False                    # stop here until a person decides


class RunStore(Protocol):
    def add(self, run: Run) -> None: ...
    def get(self, org_id: str, run_id: str) -> Run | None: ...
    def latest(self, org_id: str, key: str) -> Run | None: ...
    def save(self, run: Run) -> bool: ...
    def forget(self, org_id: str, key: str) -> None: ...


class MemoryRunStore:
    MAX = 1000

    def __init__(self) -> None:
        self._rows: dict[str, Run] = {}
        self._lock = threading.Lock()

    def add(self, run: Run) -> None:
        with self._lock:
            while len(self._rows) >= self.MAX:
                self._rows.pop(next(iter(self._rows)))
            self._rows[run.id] = deepcopy(run)

    def get(self, org_id: str, run_id: str) -> Run | None:
        with self._lock:
            r = self._rows.get(run_id)
            return deepcopy(r) if r is not None and r.org_id == org_id else None

    def latest(self, org_id: str, key: str) -> Run | None:
        with self._lock:
            mine = [r for r in self._rows.values() if (r.org_id, r.key) == (org_id, key)]
            return deepcopy(mine[-1]) if mine else None

    def save(self, run: Run) -> bool:
        with self._lock:
            old = self._rows.get(run.id)
            if old is None or old.version != run.version:
                return False
            run.version, run.updated = run.version + 1, time.time()
            self._rows[run.id] = deepcopy(run)
            return True

    def forget(self, org_id: str, key: str) -> None:
        with self._lock:
            for k in [k for k, r in self._rows.items() if (r.org_id, r.key) == (org_id, key)]:
                del self._rows[k]


class PgRunStore:
    """ai.workflow_runs (sql/010). A missing table is a clear 503; nothing else depends on it."""

    _COLS = "id, org_id, run_key, node, status, state, trace, version, extract(epoch from updated_at)"

    def __init__(self, pool) -> None:
        self.pool = pool

    def _do(self, fn):
        try:
            with self.pool.connection() as c:
                return fn(c)
        except Exception as exc:  # noqa: BLE001
            if type(exc).__name__ == "UndefinedTable":
                raise ApiError(503, "workflow_not_ready", "Checking a topic is not set up yet. The database owner must run "
                               "sql/010_workflow_runs.sql.") from None
            raise

    @staticmethod
    def _run(r) -> Run | None:
        return None if r is None else Run(id=str(r[0]), org_id=r[1], key=r[2], node=r[3], status=r[4], state=r[5], trace=r[6],
                                          version=r[7], updated=float(r[8]))

    def add(self, run: Run) -> None:
        def go(c):
            c.execute("delete from ai.workflow_runs where updated_at < now() - make_interval(days => %s)", (KEEP_DAYS,))
            c.execute("insert into ai.workflow_runs (id, org_id, run_key, node, status, state, trace) values (%s,%s,%s,%s,%s,%s,%s)",
                      (run.id, run.org_id, run.key, run.node, run.status, json.dumps(run.state), json.dumps(run.trace)))
        self._do(go)

    def get(self, org_id: str, run_id: str) -> Run | None:
        return self._run(self._do(lambda c: c.execute(
            f"select {self._COLS} from ai.workflow_runs where org_id = %s and id = %s", (org_id, run_id)).fetchone()))

    def latest(self, org_id: str, key: str) -> Run | None:
        return self._run(self._do(lambda c: c.execute(
            f"select {self._COLS} from ai.workflow_runs where org_id = %s and run_key = %s order by created_at desc limit 1",
            (org_id, key)).fetchone()))

    def save(self, run: Run) -> bool:
        n = self._do(lambda c: c.execute(
            """update ai.workflow_runs set node = %s, status = %s, state = %s, trace = %s, version = version + 1, updated_at = now()
               where id = %s and version = %s""",
            (run.node, run.status, json.dumps(run.state), json.dumps(run.trace), run.id, run.version)).rowcount)
        if n:
            run.version, run.updated = run.version + 1, time.time()
        return bool(n)


    def forget(self, org_id: str, key: str) -> None:
        self._do(lambda c: c.execute("delete from ai.workflow_runs where org_id = %s and run_key = %s", (org_id, key)))


class Lost(Exception):
    """Another request saved this run first."""


def drive(run: Run, nodes: dict[str, Node], store: RunStore, *, sleep=time.sleep, backoff_s: float = 0.3) -> Run:
    """Go on from run.node until the run ends, waits for a person, or a node fails. Saved after every node."""
    def save() -> None:
        if not store.save(run):
            raise Lost()

    run.status = "running"
    save()                                                     # takes the run: a second request loses here
    for _ in range(MAX_NODES):
        name, node = run.node, nodes[run.node]
        if node.waits and "decision" not in run.state:
            run.status = "waiting"
            save()
            return run
        for attempt in range(1, node.attempts + 1):
            t0 = time.perf_counter()
            step = {"node": name, "attempt": attempt}
            try:
                here = contextvars.copy_context()              # the request's trace goes with it into the worker thread
                changes = call_with_timeout(lambda: here.run(node.run, dict(run.state)), node.timeout_s)  # noqa: B023 - runs now
            except Exception as exc:  # noqa: BLE001
                step.update(outcome="error", error=type(exc).__name__, ms=round((time.perf_counter() - t0) * 1000, 1))
                run.trace.append(step)
                if is_transient(exc) and attempt < node.attempts:
                    sleep(backoff_s * 2 ** (attempt - 1))
                    continue
                run.status = "failed"                          # the node stays: the next try starts here, not at the beginning
                save()
                return run
            step.update(outcome="ok", ms=round((time.perf_counter() - t0) * 1000, 1))
            run.trace.append(step)
            break
        run.state = {**run.state, **changes}
        after = node.next(run.state)
        if after is None:
            run.status = "done"
            run.state = {k: v for k, v in run.state.items() if k in ("result", "by", "titles")}   # no text stays
            save()
            return run
        run.node = after
        save()
    run.status = "failed"
    run.trace.append({"node": run.node, "outcome": "error", "error": "too_many_steps"})
    save()
    return run


class TopicCheck:
    """Asks a missing topic again and, when the documents answer it now, lets an admin close it."""

    def __init__(self, gaps, runs: RunStore, ask: Callable[[str], object], org_id: str, *, sleep=time.sleep) -> None:
        self._gaps, self._runs, self._org, self._sleep = gaps, runs, org_id, sleep
        self._ask = ask

    def _nodes(self, key: str) -> dict[str, Node]:
        def find(_s):
            g = next((g for g in self._gaps.list(self._org) if g.key == key), None)
            return {"result": "gone"} if g is None else {"question": g.question}

        def ask(s):
            out = self._ask(s["question"])
            sources = getattr(out, "sources", None) or []
            if out.refused or not sources:                     # an answer without a source does not close a topic
                return {"result": "still_missing"}
            return {"answer": out.answer[:1200], "titles": list(dict.fromkeys(x["title"] for x in sources))[:5]}

        def cover(_s):
            return {"result": "covered" if self._gaps.set_done(self._org, key, True) else "gone"}

        return {
            "find": Node(find, lambda s: None if s.get("result") else "ask", attempts=3),
            "ask": Node(ask, lambda s: None if s.get("result") else "approve", attempts=2, timeout_s=ASK_S),
            "approve": Node(lambda s: {} if s["decision"] else {"result": "rejected"},
                            lambda s: None if s.get("result") else "cover", waits=True),
            "cover": Node(cover, lambda s: None, attempts=3),
        }

    def _drive(self, run: Run) -> Run:
        try:
            return drive(run, self._nodes(run.key), self._runs, sleep=self._sleep)
        except Lost:
            raise ApiError(409, "conflict", "This topic is being checked right now. Try again in a moment.") from None

    @staticmethod
    def _may_go_on(run: Run, by: str) -> bool:
        """Before the yes: only the admin who started it, because the answer was made with that person's access.
        After the yes: for a short time, for every admin, because nothing is shown any more."""
        if run.node == "cover":
            return time.time() - run.updated < RESUME_S
        return run.state.get("starter") == by

    def check(self, key: str, by: str = "") -> Run:
        """Start a check, or go on with one that stopped half-way."""
        last = self._runs.latest(self._org, key)
        if last is not None and last.status == "running" and time.time() - last.updated < STALE_S:
            raise ApiError(409, "conflict", "This topic is being checked right now. Try again in a moment.")
        if last is not None and last.status in ("running", "failed") and self._may_go_on(last, by):
            return self._drive(last)
        if last is not None and last.status != "done":         # the documents may have changed: the old answer must not be approved
            last.status, last.state = "done", {"result": "replaced"}
            if not self._runs.save(last):
                raise ApiError(409, "conflict", "Somebody else just decided this. Load the list again.")
        run = Run(self._org, key, "find", state={"starter": by})
        self._runs.add(run)
        return self._drive(run)

    def decide(self, run_id: str, yes: bool, by: str) -> Run:
        run = self._runs.get(self._org, run_id)
        if run is None:
            raise ApiError(404, "not_found", "Not found.")
        if run.status != "waiting":                            # a second click, or an old window: nothing happens twice
            raise ApiError(409, "conflict", "This check was already decided or replaced.")
        run.state = {**run.state, "decision": yes, "by": by}
        run.trace.append({"node": "approve", "outcome": "approved" if yes else "rejected", "by": by})
        return self._drive(replace(run))


def body(run: Run) -> dict:
    """What the admin sees. `result` is there when the run is over."""
    out = {"id": run.id, "status": run.status, "step": run.node, "result": run.state.get("result"),
           "titles": run.state.get("titles", []), "trace": run.trace}
    if run.status == "waiting":
        out["answer"] = run.state.get("answer", "")
    return out
