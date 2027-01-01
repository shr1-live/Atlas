"""Team tasks: give a task to a colleague and see what is late. And the notices of both new features (ADR-0081).

Who sees a task: the person who gave it, the person who has it, the manager of the person who has it, and an admin.
Who changes it: the giver and an admin change everything; the person who has it changes only how far it is; a manager reads.
A task that came from a defect is finished, given away and ended on the page of the defect, so the two never say different things.
Somebody who may not see a task gets "not found", the same as for a task that does not exist. No model is used here.
A person's own list (/v1/tasks) is something else and stays private.
"""
from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Literal

from fastapi import Depends, FastAPI, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .auth import Caller
from .errors import ApiError
from .people import People, Person
from .rows import Row, Rows, as_id, now, plain

MAX_OPEN = 300                 # open tasks one person can have given
KEEP_DONE = timedelta(days=30)  # a finished task leaves the list after this; it is not deleted
MAX_NOTICES = 50
WORDS = {"todo": "to do", "doing": "in work", "done": "done"}
_SPACE = re.compile(r"[\s\x00-\x1f\x7f]+")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f]")


def one_line(v: str) -> str:
    return _SPACE.sub(" ", v).strip()


def text(v: str) -> str:
    return _CONTROL.sub("", v.replace("\r\n", "\n")).strip()


def short(v: str, most: int = 80) -> str:
    return v if len(v) <= most else v[:most - 1].rstrip() + "…"


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    @field_validator("title", mode="after", check_fields=False)
    @classmethod
    def _title(cls, v):
        v = one_line(v) if isinstance(v, str) else v
        if not v:
            raise ValueError("a title needs words")
        return v

    @field_validator("due", mode="after", check_fields=False)
    @classmethod
    def _due(cls, v):
        if v is not None and not 2000 <= v.year <= 2100:
            raise ValueError("the year is not possible")
        return v


class NewTeamTask(Strict):
    title: str = Field(min_length=1, max_length=200)
    details: str = Field(default="", max_length=2000)
    due: date | None = None
    assignee: str = Field(min_length=1, max_length=64)


class TeamTaskChange(Strict):
    rev: int = Field(ge=1)
    title: str = Field(default="", min_length=1, max_length=200)
    details: str = Field(default="", max_length=2000)
    due: date | None = None
    assignee: str = Field(default="", min_length=1, max_length=64)
    status: Literal["todo", "doing", "done"] = "todo"

    def changes(self) -> Row:
        return {k: getattr(self, k) for k in ("title", "details", "due", "assignee", "status") if k in self.model_fields_set}


class Words(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=1000)


class Seen(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ids: list[str] | None = Field(default=None, max_length=MAX_NOTICES)      # None: all of them


def tell(rows: Rows, org: str, to, words: str, link: str, *, but: str | None = None) -> None:
    """One notice for each of these people, but not for the one who did it."""
    for user in dict.fromkeys(u for u in to if u and u != but):
        rows.add("notices", {"org_id": org, "user_id": user, "words": short(one_line(words), 300), "link": link})


def note(rows: Rows, org: str, kind: str, item: str, by: str | None, what: str, words: str = "") -> None:
    rows.add("team_events", {"org_id": org, "item_kind": kind, "item_id": item, "by_user": by, "what": what, "note": short(words, 1000)})


def history(rows: Rows, org: str, kind: str, item: str) -> list[dict]:
    return [plain(e, "by_user", "what", "note", "at") for e in rows.find("team_events", org, item_kind=kind, item_id=item, oldest="id", limit=300)]


def view(t: Row) -> dict:
    return plain(t, "id", "title", "details", "due", "status", "created_by", "assignee", "defect_id", "rev", "created_at", "updated_at", "done_at")


def colleague(people: dict[str, Person], user: str) -> Person:
    """Somebody who can be given work now."""
    p = people.get(user)
    if p is None or not p.active:
        raise ApiError(422, "unknown_person", "Choose somebody of your company who still has an account.")
    return p


def name_of(people: dict[str, Person], user: str | None) -> str:
    return "Atlas" if user is None else people[user].name if user in people else "Somebody"


def give(rows: Rows, org: str, by: str, by_name: str, fields: Row) -> Row:
    """A new task, its history and the notice."""
    t = rows.add("team_tasks", {"org_id": org, "created_by": by, **fields})
    assert t is not None
    note(rows, org, "task", t["id"], by, "created")
    tell(rows, org, [t["assignee"]], f"{by_name} gave you a task: {short(t['title'])}", f"/team/{t['id']}", but=by)
    return t


def install(app: FastAPI, svc, *, caller_of, limited) -> None:
    rows: Rows = svc.rows
    people: People = svc.people

    def org_of(c: Caller) -> str:
        return c.org_id or svc.settings.org_id

    def known(request: Request, c: Caller) -> dict[str, Person]:
        return people.of(c.user_id, request.headers.get("authorization", "")[7:].strip())

    def sees(t: Row, c: Caller, who: dict[str, Person]) -> bool:
        return c.is_admin or c.user_id in (t["created_by"], t["assignee"]) or (t["assignee"] in who and who[t["assignee"]].reports)

    def not_here(t: Row) -> ApiError:
        return ApiError(409, "on_defect", "This task belongs to a defect. Finish it or give it to somebody else on the page of the defect.")

    def task_of(raw: str, c: Caller, who: dict[str, Person]) -> Row:
        t = rows.get("team_tasks", org_of(c), as_id(raw, "The task"))
        if t is None or not sees(t, c, who):
            raise ApiError(404, "not_found", "The task was not found.")
        return t

    @app.get("/v1/people")
    def list_people(request: Request, c: Caller = Depends(caller_of)):
        limited(c, "team", 120)
        return [p.body() for p in known(request, c).values()]

    @app.get("/v1/team/tasks")
    def list_team(request: Request, c: Caller = Depends(caller_of)):
        """Open tasks and those finished in the last 30 days. What is late is decided on the screen, by the person's own day."""
        limited(c, "team", 120)
        org, who = org_of(c), known(request, c)
        whose = [{}] if c.is_admin else [{"assignee": [c.user_id, *(p.id for p in who.values() if p.reports)]}, {"created_by": c.user_id}]
        got: dict[str, Row] = {}
        for w in whose:                # the open ones on their own: an old late task is never pushed out by finished ones
            for t in (*rows.find("team_tasks", org, status=["todo", "doing"], newest="created_at", limit=1000, **w), *rows.find("team_tasks", org, status="done", newest="updated_at", limit=300, **w)):
                got[t["id"]] = t
        line = now() - KEEP_DONE
        return [view(t) for t in sorted(got.values(), key=lambda t: t["created_at"], reverse=True) if t["status"] != "done" or (t["done_at"] or t["updated_at"]) >= line]

    @app.post("/v1/team/tasks", status_code=201)
    def add_team(body: NewTeamTask, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "team_add", 30)
        org, who = org_of(c), known(request, c)
        colleague(who, body.assignee)
        if len(rows.find("team_tasks", org, created_by=c.user_id, status=["todo", "doing"], limit=MAX_OPEN)) >= MAX_OPEN:
            raise ApiError(409, "tasks_full", f"You have given {MAX_OPEN} tasks that are still open. Close some first.")
        with rows.together():
            return view(give(rows, org, c.user_id, name_of(who, c.user_id), {"title": body.title, "details": text(body.details), "due": body.due, "assignee": body.assignee}))

    @app.get("/v1/team/tasks/{task_id}")
    def one_team(task_id: str, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "team", 120)
        t = task_of(task_id, c, known(request, c))
        return {**view(t), "history": history(rows, org_of(c), "task", t["id"])}

    @app.patch("/v1/team/tasks/{task_id}")
    def change_team(task_id: str, body: TeamTaskChange, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "team", 120)
        org, who = org_of(c), known(request, c)
        t = task_of(task_id, c, who)
        want = body.changes()
        if "details" in want:
            want["details"] = text(want["details"])
        changes = {k: v for k, v in want.items() if t[k] != v}
        owner = c.is_admin or c.user_id == t["created_by"]
        if not owner and (c.user_id != t["assignee"] or set(changes) - {"status"}):
            raise ApiError(403, "forbidden", "Only the person who gave the task can change it. You can say how far it is." if c.user_id == t["assignee"]
                           else "You can read this task, but not change it.")
        if t["defect_id"] and ("assignee" in changes or ("status" in changes and "done" in (t["status"], changes["status"]))):
            raise not_here(t)
        if "assignee" in changes:
            colleague(who, changes["assignee"])
        if not changes:
            return view(t)
        me = name_of(who, c.user_id)
        with rows.together():
            extra = {"done_at": now() if changes["status"] == "done" else None} if "status" in changes else {}
            new = rows.change("team_tasks", org, t["id"], {**changes, **extra, "rev": t["rev"] + 1, "updated_at": now()}, rev=body.rev)
            if new is None:
                raise ApiError(409, "changed", "Somebody else changed this task a moment ago. Look at it again.")
            link, title = f"/team/{t['id']}", short(new["title"])
            if "assignee" in changes:
                note(rows, org, "task", t["id"], c.user_id, "given", name_of(who, new["assignee"]))
                tell(rows, org, [new["assignee"]], f"{me} gave you a task: {title}", link, but=c.user_id)
                tell(rows, org, [t["assignee"]], f"{me} gave your task to somebody else: {title}", "/team", but=c.user_id)
            if "status" in changes:
                note(rows, org, "task", t["id"], c.user_id, "status", new["status"])
                said = f"{me} finished: {title}" if new["status"] == "done" else f"{me} set a task to {WORDS[new['status']]}: {title}"
                tell(rows, org, [new["created_by"], *([] if "assignee" in changes else [new["assignee"]])], said, link, but=c.user_id)
            if "due" in changes:
                note(rows, org, "task", t["id"], c.user_id, "due", new["due"].isoformat() if new["due"] else "")
                if "assignee" not in changes:
                    when = f"is now due on {new['due'].isoformat()}" if new["due"] else "has no date any more"
                    tell(rows, org, [new["assignee"]], f"Your task {when}: {title}", link, but=c.user_id)
            if {"title", "details"} & set(changes):
                note(rows, org, "task", t["id"], c.user_id, "edited")
        return view(new)

    @app.post("/v1/team/tasks/{task_id}/comments", status_code=201)
    def comment_team(task_id: str, body: Words, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "team_add", 30)
        org, who = org_of(c), known(request, c)
        t, said = task_of(task_id, c, who), text(body.text)
        if not said:
            raise ApiError(422, "validation_error", "The comment is empty.")
        with rows.together():
            note(rows, org, "task", t["id"], c.user_id, "comment", said)
            tell(rows, org, [t["created_by"], t["assignee"]], f"{name_of(who, c.user_id)} wrote on \"{short(t['title'], 60)}\": {short(one_line(said), 120)}", f"/team/{t['id']}", but=c.user_id)
        return {"history": history(rows, org, "task", t["id"])}

    @app.delete("/v1/team/tasks/{task_id}", status_code=204)
    def delete_team(task_id: str, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "team", 120)
        org, who = org_of(c), known(request, c)
        t = task_of(task_id, c, who)
        if not (c.is_admin or c.user_id == t["created_by"]):
            raise ApiError(403, "forbidden", "Only the person who gave the task can delete it.")
        if t["defect_id"] and t["status"] != "done":
            raise not_here(t)
        with rows.together():
            if rows.drop("team_tasks", org, t["id"]) and t["status"] != "done":
                tell(rows, org, [t["assignee"]], f"{name_of(who, c.user_id)} deleted a task you had: {short(t['title'])}", "/team", but=c.user_id)
        return Response(status_code=204)

    # ---------- notices ----------
    @app.get("/v1/notices")
    def list_notices(c: Caller = Depends(caller_of)):
        limited(c, "notices", 60)
        found = rows.find("notices", org_of(c), user_id=c.user_id, newest="at", limit=MAX_NOTICES)
        return {"unseen": sum(not n["seen"] for n in found), "items": [plain(n, "id", "words", "link", "seen", "at") for n in found]}

    @app.post("/v1/notices/seen", status_code=204)
    def seen_notices(body: Seen, c: Caller = Depends(caller_of)):
        limited(c, "notices", 60)
        org = org_of(c)
        for n in rows.find("notices", org, user_id=c.user_id, seen=False, newest="at", limit=500):
            if body.ids is None or n["id"] in body.ids:
                rows.change("notices", org, n["id"], {"seen": True}, user_id=c.user_id)
        return Response(status_code=204)
