"""A person's own to-do list, and the assistant that works on it with tools (ADR-0080).

This is the only place in the service where a model picks a tool. What keeps it safe is code, not the prompt:
- the four tools reach the rows of the signed-in person only; the person's id comes from the token, never from the model
- every call is checked against a strict schema; an id is a short name (t1) that this run gave out, so a made-up id is an error
- it cannot delete: `delete_tasks` only notes what the person is asked about, and the person's own click calls DELETE
- at most MAX_STEPS tool calls, one more reply for the last word, and one deadline for all of them
The list itself works without any model. Titles are never logged.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
import uuid
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta, timezone
from typing import Callable, Literal, Protocol

from fastapi import Depends, FastAPI, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from ..llm import CallTimeout, ModelError, call_with_timeout
from . import prompts
from .ask import answer_window_s, spends_daily_cap
from .auth import Caller
from .errors import ApiError
from .intent import first_object, keylike

log = logging.getLogger("atlas_ai.service")
VERSION = "tasks-v1"
MAX_TASKS = 200                # per person
MAX_TITLE = 200
MAX_SAID = 500
MAX_STEPS = 6                  # tool calls for one sentence
MAX_LISTED = 40                # tasks shown to the model at once
WHOLE_S = 30.0                 # for all steps together
PER_DAY = 60                   # sentences per person and day; the list itself has no such limit
HIDDEN = "(hidden: looks like a password)"
_SPACE = re.compile(r"[\s\x00-\x1f\x7f]+")
FULL = f"Your list holds {MAX_TASKS} tasks. Delete some that are done first."


@dataclass(frozen=True)
class Task:
    id: str
    title: str
    due: date | None
    done: bool
    created_at: str

    def body(self) -> dict:
        return {"id": self.id, "title": self.title, "due": self.due.isoformat() if self.due else None, "done": self.done, "created_at": self.created_at}


class TaskStore(Protocol):
    def list(self, org: str, user: str) -> list[Task]: ...
    def add(self, org: str, user: str, title: str, due: date | None) -> Task: ...
    def update(self, org: str, user: str, task_id: str, changes: dict) -> Task | None: ...
    def delete(self, org: str, user: str, task_id: str) -> bool: ...


def _order(tasks: list[Task]) -> list[Task]:
    """Open before done, then by date (none last), then the oldest first."""
    return sorted(tasks, key=lambda t: (t.done, t.due or date.max, t.created_at))


class MemoryTaskStore:
    def __init__(self) -> None:
        self._rows: dict[tuple[str, str], dict[str, Task]] = {}
        self._lock = threading.Lock()

    def list(self, org: str, user: str) -> list[Task]:
        with self._lock:
            return _order(list(self._rows.get((org, user), {}).values()))

    def add(self, org: str, user: str, title: str, due: date | None) -> Task:
        t = Task(str(uuid.uuid4()), title, due, False, datetime.now(timezone.utc).isoformat())
        with self._lock:
            mine = self._rows.setdefault((org, user), {})
            if len(mine) >= MAX_TASKS:
                raise ApiError(409, "tasks_full", FULL)
            mine[t.id] = t
        return t

    def update(self, org: str, user: str, task_id: str, changes: dict) -> Task | None:
        with self._lock:
            mine = self._rows.get((org, user), {})
            if task_id not in mine:
                return None
            mine[task_id] = replace(mine[task_id], **changes)
            return mine[task_id]

    def delete(self, org: str, user: str, task_id: str) -> bool:
        with self._lock:
            return self._rows.get((org, user), {}).pop(task_id, None) is not None


class PgTaskStore:
    """ai.tasks (sql/011). Every statement names the org and the person. A missing table is a clear 503; nothing else depends on it."""

    _COLS = "id, title, due, done, created_at"

    def __init__(self, pool) -> None:
        self.pool = pool

    def _do(self, fn: Callable):
        try:
            with self.pool.connection() as c:
                return fn(c)
        except Exception as exc:  # noqa: BLE001
            if type(exc).__name__ == "UndefinedTable":
                raise ApiError(503, "tasks_not_ready", "Tasks are not set up yet. The database owner must run sql/011_tasks.sql.") from None
            raise

    @staticmethod
    def _task(r) -> Task | None:
        return None if r is None else Task(str(r[0]), r[1], r[2], r[3], r[4].isoformat())

    def list(self, org: str, user: str) -> list[Task]:
        rows = self._do(lambda c: c.execute(f"select {self._COLS} from ai.tasks where org_id = %s and user_id = %s", (org, user)).fetchall())
        return _order([self._task(r) for r in rows])  # type: ignore[misc]

    def add(self, org: str, user: str, title: str, due: date | None) -> Task:
        def go(c):
            with c.transaction():
                c.execute("select pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"tasks:{org}:{user}",))     # two clicks at once cannot pass the limit
                if c.execute("select count(*) from ai.tasks where org_id = %s and user_id = %s", (org, user)).fetchone()[0] >= MAX_TASKS:
                    raise ApiError(409, "tasks_full", FULL)
                return c.execute(f"insert into ai.tasks (id, org_id, user_id, title, due) values (%s, %s, %s, %s, %s) returning {self._COLS}",
                                 (str(uuid.uuid4()), org, user, title, due)).fetchone()
        return self._task(self._do(go))  # type: ignore[return-value]

    def update(self, org: str, user: str, task_id: str, changes: dict) -> Task | None:
        names = [n for n in ("title", "due", "done") if n in changes]          # column names from this list only
        sets = ", ".join(f"{n} = %s" for n in names)
        return self._task(self._do(lambda c: c.execute(
            f"update ai.tasks set {sets}, updated_at = now() where org_id = %s and user_id = %s and id = %s returning {self._COLS}",
            (*[changes[n] for n in names], org, user, task_id)).fetchone()))

    def delete(self, org: str, user: str, task_id: str) -> bool:
        return self._do(lambda c: c.execute("delete from ai.tasks where org_id = %s and user_id = %s and id = %s", (org, user, task_id)).rowcount > 0)


# ---------- what a call may hold: the same rules for a person's click and for the model ----------
class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("title", mode="after", check_fields=False)
    @classmethod
    def _one_line(cls, v):
        v = _SPACE.sub(" ", v).strip() if isinstance(v, str) else v
        if not v:
            raise ValueError("a title needs words")
        return v

    @field_validator("due", mode="after", check_fields=False)
    @classmethod
    def _sane(cls, v):
        if v is not None and not 2000 <= v.year <= 2100:
            raise ValueError("the year is not possible")
        return v


class NewTask(_Strict):
    title: str = Field(min_length=1, max_length=MAX_TITLE)
    due: date | None = None


class TaskChange(_Strict):
    title: str = Field(default="", min_length=1, max_length=MAX_TITLE)
    due: date | None = None
    done: bool = Field(default=False, strict=True)

    def changes(self) -> dict:
        return {k: getattr(self, k) for k in ("title", "due", "done") if k in self.model_fields_set}


class _Update(TaskChange):
    id: str = Field(max_length=8)


class _List(_Strict):
    which: Literal["open", "today", "overdue", "done", "all"] = "open"


class _Delete(_Strict):
    ids: list[str] = Field(min_length=1, max_length=20)


class AskTasks(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=2, max_length=MAX_SAID)
    today: date                # the person's own day: at 23:30 the server may already be in tomorrow


TOOLS: dict[str, type[BaseModel]] = {"create_task": NewTask, "list_tasks": _List, "update_task": _Update, "delete_tasks": _Delete}


class _BadCall(Exception):
    """Told to the model, so it can correct itself."""


class Assistant:
    """One sentence of one person. Everything that happened is in `actions`, written by code."""

    def __init__(self, store: TaskStore, org: str, user: str, today: date):
        self._store, self._org, self._user, self._today = store, org, user, today
        self._ids: dict[str, Task] = {}            # t1 -> the task as it was last seen
        self._seen: set[str] = set()
        self.actions: list[dict] = []
        self.shown: list[dict] | None = None       # the last list, for the screen
        self.confirm: list[dict] = []
        self.say: str | None = None
        self.trouble: str | None = None
        self.steps = 0

    # ----- the tools -----
    def _ref(self, t: Task) -> str:
        ref = next((r for r, seen in self._ids.items() if seen.id == t.id), f"t{len(self._ids) + 1}")
        self._ids[ref] = t
        return ref

    def _view(self, t: Task) -> dict:
        late = {"overdue": True} if not t.done and t.due and t.due < self._today else {}
        return {"id": self._ref(t), "title": HIDDEN if keylike(t.title) else t.title, "due": t.due.isoformat() if t.due else None, "done": t.done, **late}

    def _known(self, ref: str) -> Task:
        if ref not in self._ids:
            raise _BadCall(f"there is no task {ref[:8]!r}: call list_tasks and use an id from its result")
        return self._ids[ref]

    def create_task(self, a: NewTask) -> dict:
        t = self._store.add(self._org, self._user, a.title, a.due)
        self.actions.append({"what": "added", "task": t.body()})
        return {"created": self._view(t)}

    def list_tasks(self, a: _List) -> dict:
        def wanted(t: Task) -> bool:
            return {"open": not t.done, "today": not t.done and t.due == self._today, "done": t.done, "all": True,
                    "overdue": not t.done and t.due is not None and t.due < self._today}[a.which]
        found = [t for t in self._store.list(self._org, self._user) if wanted(t)]
        self.shown = [t.body() for t in found]
        more = {"not_shown": len(found) - MAX_LISTED} if len(found) > MAX_LISTED else {}
        return {"tasks": [self._view(t) for t in found[:MAX_LISTED]], **more}

    def update_task(self, a: _Update) -> dict:
        changes = a.changes()
        if not changes:
            raise _BadCall("nothing to change: give title, due or done")
        if HIDDEN in changes.get("title", ""):     # the model saw this instead of the real title: writing it back would lose the title
            raise _BadCall("this title is hidden from you, so you cannot change it. You can change due and done")
        before = self._known(a.id)
        t = self._store.update(self._org, self._user, before.id, changes)
        if t is None:
            raise _BadCall("this task is gone")
        what = ("done" if t.done else "opened again") if "done" in changes else "changed"
        self.actions.append({"what": what, "task": t.body(), **({"before": before.title} if t.title != before.title else {})})
        return {"updated": self._view(t)}

    def delete_tasks(self, a: _Delete) -> dict:
        wanted = {self._known(r).id for r in a.ids}
        found = [t for t in self._store.list(self._org, self._user) if t.id in wanted]
        if not found:
            raise _BadCall("these tasks are gone")
        asked = {t["id"] for t in self.confirm}
        self.confirm += [t.body() for t in found if t.id not in asked]
        return {"not_deleted_yet": [self._view(t) for t in found], "next": "the person is asked to confirm. Go on with the rest of the wish"}

    # ----- the loop -----
    def _call(self, got: dict) -> dict:
        name = got.get("tool")
        if not isinstance(name, str) or name not in TOOLS:
            raise _BadCall(f"there is no such tool. The tools are {', '.join(TOOLS)}")
        try:
            args = TOOLS[name].model_validate(got.get("args") or {})
        except ValidationError as e:
            raise _BadCall("; ".join(f"{'.'.join(map(str, x['loc'])) or 'args'}: {x['msg']}" for x in e.errors()[:4])) from None
        same = name + args.model_dump_json(exclude_unset=True)
        if name != "list_tasks" and same in self._seen:
            raise _BadCall("this was done already: go on, or say your last word")
        out = getattr(self, name)(args)
        self._seen.add(same)
        return out

    def run(self, model, said: str, window_s: float, clock: Callable[[], float] = time.monotonic) -> None:
        end = clock() + WHOLE_S
        days = [self._today + timedelta(days=i) for i in range(15)]
        calendar = "today is " + ", ".join(d.strftime("%A %Y-%m-%d") for d in days)
        steps: list[dict] = []
        for turn in range(MAX_STEPS + 1):
            last = turn == MAX_STEPS
            if last:
                steps.append({"note": "no tool calls are left: reply with your last word, and name what is still open"})
            left = min(window_s, end - clock())
            if left <= 0:
                self.trouble = "timeout"
                return
            prompt = prompts.fill(VERSION, calendar=calendar, said=json.dumps(said, ensure_ascii=False), steps=json.dumps(steps, ensure_ascii=False) if steps else "nothing yet")
            self.steps += 1
            try:
                raw = call_with_timeout(lambda: getattr(model, "generate_text", model.generate)(
                    prompt, prompt_version=VERSION, passages=(), deadline=time.monotonic() + left), left).text
            except CallTimeout:
                self.trouble = "timeout"
                return
            except ModelError as e:
                self.trouble = "key_rejected" if e.status in (401, 403) else "model_error"
                return
            got = first_object(raw, "tool") or first_object(raw, "say")
            if got is None:
                steps.append({"error": "reply with one JSON object: a tool call or say"})
                continue
            if "tool" not in got:
                self.say = _SPACE.sub(" ", str(got["say"])).strip()[:400] or None
                return
            if last:
                break
            name = next((t for t in TOOLS if t == got["tool"]), "unknown")      # never a word of the model in the log
            try:
                result = self._call(got)
                log.info("task tool=%s outcome=ok step=%d", name, self.steps)
            except (_BadCall, ApiError) as e:
                result = {"error": e.message if isinstance(e, ApiError) else str(e)}
                log.info("task tool=%s outcome=refused step=%d", name, self.steps)
                if isinstance(e, ApiError) and e.status >= 500:
                    raise
            steps.append({"call": {"tool": str(got["tool"])[:20], "args": got.get("args")}, "result": result})
        self.trouble = "too_many_steps"

    def body(self) -> dict:
        # A list that was read only to find a task is not shown: after a change it is out of date
        return {"say": self.say, "actions": self.actions, "tasks": None if self.actions or self.confirm else self.shown,
                "confirm": self.confirm, "trouble": self.trouble}


def install(app: FastAPI, svc, *, caller_of, limited, model) -> None:
    s, store = svc.settings, svc.tasks

    def me(c: Caller) -> tuple[str, str]:
        return c.org_id or s.org_id, c.user_id

    def own_id(raw: str) -> str:
        try:
            return str(uuid.UUID(raw))
        except ValueError:
            raise ApiError(404, "not_found", "Task not found.") from None

    @app.get("/v1/tasks")
    def list_tasks(c: Caller = Depends(caller_of)):
        limited(c, "tasks", 60)
        return [t.body() for t in store.list(*me(c))]

    @app.post("/v1/tasks", status_code=201)
    def add_task(body: NewTask, c: Caller = Depends(caller_of)):
        limited(c, "tasks", 60)
        return store.add(*me(c), body.title, body.due).body()

    @app.patch("/v1/tasks/{task_id}")
    def change_task(task_id: str, body: TaskChange, c: Caller = Depends(caller_of)):
        limited(c, "tasks", 60)
        changes = body.changes()
        if not changes:
            raise ApiError(422, "validation_error", "Nothing to change.")
        t = store.update(*me(c), own_id(task_id), changes)
        if t is None:                              # somebody else's task gives the same answer
            raise ApiError(404, "not_found", "Task not found.")
        return t.body()

    @app.delete("/v1/tasks/{task_id}", status_code=204)
    def delete_task(task_id: str, c: Caller = Depends(caller_of)):
        limited(c, "tasks", 60)
        if not store.delete(*me(c), own_id(task_id)):
            raise ApiError(404, "not_found", "Task not found.")
        return Response(status_code=204)

    @app.post("/v1/tasks/ask")
    def ask_tasks(body: AskTasks, request: Request, c: Caller = Depends(caller_of)):
        """"Remind me to send the report on Friday": the model calls the tools above for this one person. It never deletes."""
        limited(c, "tasks_ask", 15)
        if abs((body.today - datetime.now(timezone.utc).date()).days) > 1:
            raise ApiError(422, "validation_error", "The date of this device is not right.")
        run = Assistant(store, *me(c), body.today)
        said = _SPACE.sub(" ", body.text).strip()
        if keylike(said):
            run.trouble = "secret"
        elif model is None:
            run.trouble = "no_model"
        elif spends_daily_cap(model) and not svc.daily.try_take(f"tasks:{c.user_id}", PER_DAY):
            run.trouble = "quota"
        else:
            run.run(model, said, answer_window_s(model, s))
        request.state.log.update(outcome="tasks_" + (run.trouble or "ok"), question_chars=len(said))   # never the words
        return run.body()
