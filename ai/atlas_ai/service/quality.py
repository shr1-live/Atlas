"""Quality: every merged pull request is reviewed, QA hears of it, and a defect is followed until QA closes it (ADR-0081).

The code is never here. Atlas Fixer on the owner's computer has it: it looks for merges, reads the change with the owner's Claude, and
sends back what it found (the routes under /v1/fixer/quality, with the shared key of fix_jobs.py). This file keeps the results and the rules.

- A defect moves only along STEPS, and only for the people named there. No answer of a model closes a defect: that is QA.
- Nothing here merges. Atlas opens a pull request for a fix; a person merges it on GitHub, and the computer sees that it happened.
- What the computer sends was written by a model that has read foreign code. So it is checked like any input, and shown as plain text.
- The service names a project by its repository; the computer works only on repositories of its own list (chat.json).
- Who may see a project: its QA person, its members and the admins. For everybody else it does not exist.
"""
from __future__ import annotations

import logging
import re
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import Depends, FastAPI, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from .auth import Caller
from .errors import ApiError
from .people import Person
from .rows import Row, Rows, as_id, now, plain
from .team import Strict, Words, colleague, give, history, name_of, note, one_line, short, tell, text

log = logging.getLogger("atlas_ai.service")
MAX_BODY = 200_000                  # one answer of the computer
ONLINE_S = 90                      # the computer asks every 15 seconds
LEASE = timedelta(minutes=45)       # a job that was taken and never came back is given out again
MAX_TRIES = 3
MAX_WAIT = timedelta(days=7)        # a limit of Claude or a computer that is off: the work waits this long, then it has failed
FIXES_PER_HOUR = 10                 # a fix lets a model write code and run tests on the owner's computer
MAX_PROJECTS, MAX_MEMBERS, MAX_DEFECTS = 20, 50, 30
ASKS_PER_HOUR, MAX_WAITING_ASKS = 20, 10
REPO = re.compile(r"[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}")
PULL = re.compile(r"https://github\.com/[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}/pull/[0-9]{1,9}")
OPEN = ("found", "fixing", "fix_ready", "checking", "ready")

# step -> (from which states, who may). "qa": the QA person and admins. "fixer": the person who has the defect, and "qa".
STEPS: dict[str, tuple[tuple[str, ...], str]] = {
    "fix": (("found",), "qa"),                                              # Atlas writes the fix
    "assign": (("found", "fixing"), "qa"),                                  # a developer does
    "fixed": (("fixing", "fix_ready", "checking"), "fixer"),                # with a pull request: wait for its merge. Without: to QA
    "reject": (("found", "ready"), "qa"),                                   # not a defect
    "close": (("ready",), "qa"),
    "reopen": (("fixing", "fix_ready", "checking", "ready", "closed", "rejected"), "qa"),
}                                                                           # every open state has a step: nothing waits for the computer for ever


class Line(BaseModel):
    """What a model wrote on the computer. Too long is cut, not refused: one long sentence must not lose a whole review."""
    model_config = ConfigDict(extra="ignore")


def same_repo(url: str, repo: str) -> bool:
    return [x.lower() for x in url.split("/")[3:5]] == repo.lower().split("/")


def _cut(v: Any, most: int) -> str:
    return short(one_line(v), most) if isinstance(v, str) else ""


def _list(v: Any, most: int, size: int) -> list[str]:
    return [x for x in (_cut(i, size) for i in v[:most]) if x] if isinstance(v, list) else []


class FoundDefect(Line):
    title: str
    file: str = ""
    line: int | None = None
    severity: Literal["high", "medium", "low"] = "medium"
    sure: bool = False
    reason: str = ""
    steps: list[str] = []

    @field_validator("title", "file", "reason", "steps", "line", mode="before")
    @classmethod
    def _fit(cls, v, info):
        if info.field_name == "line":
            return v if isinstance(v, int) and not isinstance(v, bool) and 0 < v < 1_000_000 else None
        if info.field_name == "steps":
            return _list(v, 10, 300)
        return _cut(v, {"title": 200, "file": 300, "reason": 2000}[info.field_name])


class NewProject(Strict):
    name: str = Field(min_length=1, max_length=60)
    repo: str = Field(max_length=201)
    qa_user: str = Field(min_length=1, max_length=64)
    members: list[str] = Field(default=[], max_length=MAX_MEMBERS)


class ProjectChange(Strict):
    name: str = Field(default="", min_length=1, max_length=60)
    qa_user: str = Field(default="", min_length=1, max_length=64)
    members: list[str] = Field(default=[], max_length=MAX_MEMBERS)


class NewDefect(Strict):
    title: str = Field(min_length=1, max_length=200)
    severity: Literal["high", "medium", "low"] = "medium"
    reason: str = Field(default="", max_length=2000)
    steps: list[str] = Field(default=[], max_length=10)
    file: str = Field(default="", max_length=300)


class Step(Strict):
    rev: int = Field(ge=1)
    do: Literal["fix", "assign", "fixed", "reject", "close", "reopen"]
    note: str = Field(default="", max_length=1000)
    person: str | None = Field(default=None, max_length=64)
    due: date | None = None
    url: str | None = Field(default=None, max_length=300)


class Question(Strict):
    text: str = Field(min_length=5, max_length=500)


class Offer(Strict):
    repo: str = Field(max_length=201)
    branch: str = Field(min_length=1, max_length=200)
    fix: bool = False                                        # the owner of the computer allows Atlas to write fixes here


class Refused(Strict):
    """A repository of the computer's list that it cannot use, and why. For the admin, who would else wait for it for ever."""
    repo: str = Field(max_length=300)
    why: str = Field(max_length=300)


class AskWork(Strict):
    projects: list[Offer] = Field(default=[], max_length=50)
    refused: list[Refused] = Field(default=[], max_length=50)
    busy: bool = False
    state: Literal["ready", "busy", "limit", "claude"] = "ready"        # limit: the owner's budget for today is used up. claude: it gives no answers now
    run: str = Field(default="", max_length=64)              # changes when the program on the computer is started again


class Merged(Line):
    pr: int = Field(gt=0, lt=10**9)
    title: str
    url: str
    author: str = ""
    merge_sha: str = Field(pattern=r"^[0-9a-f]{7,64}$")
    merged_at: datetime


class Looked(Strict):
    project_id: str
    merged: list[dict] = Field(default=[], max_length=100)
    closed: list[str] = Field(default=[], max_length=50)      # pull requests with a fix that were closed without a merge
    elsewhere: list[str] = Field(default=[], max_length=50)   # and those that were merged into another branch
    more: bool = False                                       # another part of the same look follows


class Done(Strict):
    ok: bool
    later: Literal["", "wait", "retry"] = ""                 # wait: nobody's fault, do it later. retry: do it again, at most MAX_TRIES times
    note: str = Field(default="", max_length=1000)
    result: dict = {}


class Computer:
    """What the owner's computer said last: that it is there, and which repositories it may work on. In memory: it says so every 15 seconds."""

    def __init__(self, clock=time.monotonic) -> None:
        self._clock, self._lock, self._at, self._offers = clock, threading.Lock(), float("-inf"), {}
        self._state, self._run, self._fix, self._refused = "ready", "", set(), []

    def seen(self, w: AskWork) -> bool:
        """True when the program on the computer was started again since the last time: what it had in hand is lost."""
        good = {o.repo.lower(): (o.repo, o.branch) for o in w.projects if REPO.fullmatch(o.repo)}
        with self._lock:
            again = bool(self._run and w.run and w.run != self._run)
            self._at, self._offers, self._state, self._run = self._clock(), good, w.state, w.run or self._run
            self._fix = {o.repo.lower() for o in w.projects if o.fix}
            self._refused = [{"repo": _cut(r.repo, 200), "why": _cut(r.why, 300)} for r in w.refused]
        return again

    def may_fix(self, repo: str) -> str:
        """"yes", "no" (the owner of the computer did not allow it), or "off"."""
        return "off" if not self.online else "yes" if repo.lower() in self._fix else "no"

    @property
    def refused(self) -> list[dict]:
        return list(self._refused) if self.online else []

    @property
    def state(self) -> str:
        return self._state if self.online else "off"

    @property
    def online(self) -> bool:
        return self._clock() - self._at < ONLINE_S

    def offers(self) -> list[tuple[str, str]]:
        with self._lock:
            return sorted(self._offers.values()) if self.online else []


def defect_view(d: Row) -> dict:
    return plain(d, "id", "project_id", "review_id", "title", "file", "line", "severity", "sure", "reason", "steps", "status", "fixer", "fix_url", "note", "rev", "created_at", "updated_at")


def review_view(r: Row) -> dict:
    return plain(r, "id", "pr", "title", "url", "author", "merged_at", "status", "summary", "try_this", "partly", "finished_at")


class Quality:
    """The rules. The routes below only check who asks."""

    def __init__(self, rows: Rows, org: str) -> None:
        self.rows, self.org, self.computer = rows, org, Computer()

    # ---------- small helpers ----------
    def job(self, project: str, kind: str, ref: str | None = None, body: dict | None = None, by: str | None = None) -> Row:
        return self.rows.add("qa_jobs", {"org_id": self.org, "project_id": project, "kind": kind, "ref_id": ref, "body": body or {}, "by_user": by})  # type: ignore[return-value]

    def move(self, d: Row, to: str, what: str, by: str | None, words: str = "", **more) -> Row:
        """One step of a defect, only from the state the caller saw."""
        new = self.rows.change("qa_defects", self.org, d["id"], {"status": to, "rev": d["rev"] + 1, "updated_at": now(), **more}, rev=d["rev"], status=d["status"])
        if new is None:
            raise ApiError(409, "changed", "Somebody else changed this defect a moment ago. Look at it again.")
        note(self.rows, self.org, "defect", d["id"], by, what, words)
        return new

    def _task_done(self, d: Row) -> None:
        """The developer's task ends with the defect's own step, so nobody has to tick the same thing twice."""
        for t in self.rows.find("team_tasks", self.org, defect_id=d["id"], status=["todo", "doing"]):
            self.rows.change("team_tasks", self.org, t["id"], {"status": "done", "done_at": now(), "updated_at": now(), "rev": t["rev"] + 1})
            note(self.rows, self.org, "task", t["id"], None, "status", "done")

    def _stop_jobs(self, d: Row) -> None:
        for j in self.rows.find("qa_jobs", self.org, ref_id=d["id"], status=["waiting", "taken"]):
            self.rows.change("qa_jobs", self.org, j["id"], {"status": "failed", "finished_at": now()})

    def check_again(self, d: Row, project: Row) -> None:
        self.job(project["id"], "check", d["id"], {"title": d["title"], "file": d["file"], "line": d["line"], "reason": d["reason"], "steps": d["steps"], "fix_url": d["fix_url"]})

    def fixer_of(self, d: Row) -> str | None:
        return d["fixer"] if d["fixer"] not in (None, "atlas") else None

    def team(self, project: Row, *users: str | None) -> list[str]:
        """Those of them who are in the project now. Somebody who was taken out of it hears nothing more about it."""
        return [u for u in users if u and u in (project["qa_user"], project["created_by"], *project["members"])]

    def reporter(self, d: Row) -> str | None:
        """The person who reported the defect, when no review found it. They want to know what became of it."""
        if d["review_id"]:
            return None
        first = self.rows.find("team_events", self.org, item_kind="defect", item_id=d["id"], what="reported", oldest="id", limit=1)
        return first[0]["by_user"] if first else None

    def without(self, project: Row, left: set[str], by: str) -> None:
        """People were taken out of the project: what they were fixing waits for a decision again."""
        for d in self.rows.find("qa_defects", self.org, project_id=project["id"], status="fixing"):
            if d["fixer"] in left:
                self.move(d, "found", "left", by, fixer=None, note="The person who had it is not in the project any more.")
                self._task_done(d)
                tell(self.rows, self.org, [project["qa_user"]], f"Nobody fixes this any more: {short(d['title'])}", f"/quality/defect/{d['id']}", but=by)

    # ---------- a person's step ----------
    def step(self, project: Row, d: Row, s: Step, c: Caller, who: dict[str, Person]) -> Row:
        me, words = name_of(who, c.user_id), text(s.note)
        link, title = f"/quality/defect/{d['id']}", short(d["title"])
        allowed, role = STEPS[s.do]
        qa = c.is_admin or c.user_id == project["qa_user"]
        if not (qa or (role == "fixer" and c.user_id == self.fixer_of(d))):
            raise ApiError(403, "forbidden", "Only the QA person of this project can do this." if role == "qa" else "Only the person who fixes this defect, or QA, can do this.")
        if d["rev"] != s.rev:
            raise ApiError(409, "changed", "Somebody else changed this defect a moment ago. Look at it again.")
        if d["status"] not in allowed:
            raise ApiError(409, "wrong_state", "This step is not possible now. Look at the defect again.")
        if s.do in ("reject", "reopen") and not words:
            raise ApiError(422, "note_needed", "Write one sentence why.")
        if s.do == "fix" and (may := self.computer.may_fix(project["repo"])) != "yes":
            raise ApiError(409, "offline", "The computer with the code is not connected. Start Atlas Fixer, then try again.") if may == "off" else \
                ApiError(409, "fix_off", "Atlas may not write fixes for this project. The owner of the computer can allow it in the settings of Atlas Fixer.")
        had, reporter = self.team(project, self.fixer_of(d)), self.team(project, self.reporter(d))
        with self.rows.together():
            if s.do == "fix":
                new = self.move(d, "fixing", "fix", c.user_id, words, fixer="atlas", fix_url=None, note="")
                self.job(project["id"], "fix", d["id"], {"title": d["title"], "file": d["file"], "line": d["line"], "reason": d["reason"], "steps": d["steps"], "note": words}, c.user_id)
            elif s.do == "assign":
                p = colleague(who, s.person or "")
                if p.id not in (project["qa_user"], *project["members"]):
                    raise ApiError(422, "not_a_member", "This person is not in the project yet. Add them to the project first.")
                self._stop_jobs(d)
                self._task_done(d)
                new = self.move(d, "fixing", "assign", c.user_id, p.name, fixer=p.id, fix_url=None, note=words)
                # Managers see tasks too and are not always in the project: where and why stays on the page of the defect
                give(self.rows, self.org, c.user_id, me, {"title": short(f"Fix: {d['title']}", 200), "details": f"A defect in {project['name']}. Open it to see where it is and how to see it.",
                                                          "due": s.due, "assignee": p.id, "defect_id": d["id"]})
                tell(self.rows, self.org, [u for u in had if u != p.id], f"{me} gave this fix to somebody else: {title}", link, but=c.user_id)
            elif s.do == "fixed":
                if s.url is not None and not PULL.fullmatch(s.url):
                    raise ApiError(422, "validation_error", "The address must be a pull request on github.com.")
                if s.url and not same_repo(s.url, project["repo"]):
                    raise ApiError(422, "validation_error", "This pull request belongs to another repository.")
                self._stop_jobs(d)
                if s.url:
                    new = self.move(d, "fix_ready", "fix_url", c.user_id, s.url, fix_url=s.url, note=words)
                    tell(self.rows, self.org, [project["qa_user"]], f"A fix waits for its merge: {title}", link, but=c.user_id)
                else:
                    new = self.move(d, "ready", "fixed", c.user_id, words, note=words)
                    self._task_done(d)
                    tell(self.rows, self.org, [project["qa_user"]], f"{me} fixed it, please test: {title}", link, but=c.user_id)
            elif s.do == "reject":
                new = self.move(d, "rejected", "reject", c.user_id, words, note=words)
                self._task_done(d)
                tell(self.rows, self.org, [*had, *reporter], f"{me} says that this is not a defect: {title}", link, but=c.user_id)
            elif s.do == "close":
                new = self.move(d, "closed", "close", c.user_id, words, note=words)
                self._task_done(d)
                tell(self.rows, self.org, had, f"{me} tested your fix and closed it: {title}", link, but=c.user_id)
                tell(self.rows, self.org, [u for u in reporter if u not in had], f"{me} tested the fix of what you reported and closed it: {title}", link, but=c.user_id)
            else:
                self._stop_jobs(d)
                new = self.move(d, "found", "reopen", c.user_id, words, note=words, fixer=None, fix_url=None)
                self._task_done(d)
                tell(self.rows, self.org, had, f"{me} opened this defect again: {title}", link, but=c.user_id)
        return new

    # ---------- the computer ----------
    def _again(self, j: Row, *, count: bool = True) -> bool:
        """Back to the jobs that wait. False when it was taken back in the meantime."""
        if self.rows.change("qa_jobs", self.org, j["id"], {"status": "waiting", "tries": j["tries"] - (not count)}, status="taken", tries=j["tries"]) is None:
            return False
        if j["kind"] == "review":
            self.rows.change("qa_reviews", self.org, j["ref_id"], {"status": "waiting"}, status="reviewing")
        return True

    def lost(self, j: Row) -> None:
        """The computer will not answer this one any more. A fix is not started twice: the first one may have opened a pull request."""
        if j["kind"] == "fix":
            self.finish(j, Done(ok=False, note="The computer stopped while it wrote the fix. Look on GitHub whether there is a pull request already."))
        elif j["tries"] >= MAX_TRIES:
            self.finish(j, Done(ok=False, note="The computer did not finish this."))
        else:
            self._again(j)

    def started_again(self) -> None:
        for j in self.rows.find("qa_jobs", self.org, status="taken", oldest="taken_at", limit=50):
            self.lost(j)

    def next_job(self) -> Row | None:
        """The oldest job that waits. One that was taken and never came back is given out again, and after the third time it has failed."""
        line = now() - LEASE
        for j in self.rows.find("qa_jobs", self.org, status="taken", oldest="taken_at", limit=50):
            if j["taken_at"] < line:
                self.lost(j)
        waiting = self.rows.find("qa_jobs", self.org, status="waiting", oldest="created_at", limit=100)
        for j in sorted(waiting, key=lambda j: j["kind"] != "ask"):            # a person waits for an answer: before the reviews
            got = self.rows.change("qa_jobs", self.org, j["id"], {"status": "taken", "taken_at": now(), "tries": j["tries"] + 1}, status="waiting")
            if got:
                if got["kind"] == "review":
                    self.rows.change("qa_reviews", self.org, got["ref_id"], {"status": "reviewing"})
                return got
        return None

    def looked(self, project: Row, merged: list[dict], closed: list[str], elsewhere: list[str] = [], more: bool = False) -> int:  # noqa: B006
        """New merges become a review. A merge that carries a fix also starts the second look at its defect."""
        new = 0
        waiting = self.rows.find("qa_defects", self.org, project_id=project["id"], status="fix_ready")
        by_url = {}
        for d in waiting:
            by_url.setdefault((d["fix_url"] or "").lower(), []).append(d)
        for raw in merged:
            try:
                m = Merged.model_validate(raw)
            except ValidationError:
                continue
            at = m.merged_at if m.merged_at.tzinfo else m.merged_at.replace(tzinfo=timezone.utc)
            if not PULL.fullmatch(m.url) or not same_repo(m.url, project["repo"]) or int(m.url.rsplit("/", 1)[1]) != m.pr:
                continue
            with self.rows.together():
                for d in by_url.pop(m.url.lower(), []):
                    self.move(d, "checking", "merged", None, f"#{m.pr}")
                    self.check_again(d, project)
                if at < project["since"]:
                    continue
                r = self.rows.add("qa_reviews", {"org_id": self.org, "project_id": project["id"], "pr": m.pr, "title": _cut(m.title, 300) or f"Pull request {m.pr}", "url": m.url,
                                                 "author": _cut(m.author, 80), "merge_sha": m.merge_sha, "merged_at": at})
                if r:
                    self.job(project["id"], "review", r["id"], {"pr": m.pr, "merge_sha": m.merge_sha, "title": r["title"]})
                    new += 1
        other = f"The fix was merged, but not into {project['branch']}"
        for url, what, short_why, why in [*((u, "fix_closed", "The fix was closed without a merge", "The pull request with the fix was closed without a merge.") for u in closed),
                                          *((u, "fix_elsewhere", other, other + ".") for u in elsewhere)]:
            for d in by_url.pop(url.lower(), []):
                with self.rows.together():
                    self.move(d, "found", what, None, why, fixer=None, fix_url=None, note=why)
                    self._task_done(d)
                    tell(self.rows, self.org, self.team(project, project["qa_user"], self.fixer_of(d)), f"{short_why}: {short(d['title'])}", f"/quality/defect/{d['id']}")
        if not more:
            self.rows.change("qa_projects", self.org, project["id"], {"looked_at": now()})
        return new

    def finish(self, j: Row, done: Done) -> None:
        """What the computer sends back for one job. Everything in one go: a defect is never kept without the notice to QA."""
        project = self.rows.get("qa_projects", self.org, j["project_id"])
        if project is None:
            return
        with self.rows.together():
            if not done.ok and ((done.later == "wait" and now() - j["created_at"] < MAX_WAIT) or (done.later == "retry" and j["tries"] < MAX_TRIES)):
                self._again(j, count=done.later == "retry")
                return
            ended = self.rows.change("qa_jobs", self.org, j["id"], {"status": "done" if done.ok else "failed", "finished_at": now()}, status="taken")
            if ended is None:                # the same answer twice, or the step was taken back in the meantime
                return
            answer = getattr(self, "_" + j["kind"])(project, j, done) or {}
            self.rows.change("qa_jobs", self.org, j["id"], {"answer": {**answer, **({} if done.ok else {"trouble": _cut(done.note, 400) or "It did not work."})}})
        log.info("quality kind=%s ok=%s", j["kind"], done.ok)          # never a title or a word of the code

    def _read(self, project: Row, j: Row, done: Done) -> None:
        if not done.ok:
            return
        r = done.result
        areas = [{"name": _cut(a.get("name"), 80), "what": _cut(a.get("what"), 400), "files": _list(a.get("files"), 8, 200)} for a in (r.get("areas") or [])[:20] if isinstance(a, dict)]
        notes = {"about": _cut(r.get("about"), 1200), "areas": [a for a in areas if a["name"]], "stack": _list(r.get("stack"), 20, 80), "tests": _cut(r.get("tests"), 400),
                 "risks": _list(r.get("risks"), 10, 300), "files": r.get("files") if isinstance(r.get("files"), int) else None, "commit": _cut(r.get("commit"), 40)}
        self.rows.change("qa_projects", self.org, project["id"], {"notes": notes, "notes_at": now()})

    def _review(self, project: Row, j: Row, done: Done) -> dict | None:
        r = self.rows.get("qa_reviews", self.org, j["ref_id"])
        if r is None:
            return None
        link, what = f"/quality/review/{r['id']}", f"#{r['pr']} {short(r['title'], 70)}"
        if not done.ok:
            self.rows.change("qa_reviews", self.org, r["id"], {"status": "failed", "finished_at": now(), "summary": _cut(done.note, 400)})
            tell(self.rows, self.org, [project["qa_user"]], f"{project['name']}: {what} was merged, but Atlas could not review it. Please look at it yourself.", link)
            return None
        found, lost = [], 0
        for raw in (done.result.get("defects") or [])[:MAX_DEFECTS]:
            try:
                f = FoundDefect.model_validate(raw)
                if not f.title:
                    raise ValueError
                found.append(f)
            except (ValidationError, ValueError):
                lost += 1
        more = len(done.result.get("defects") or []) - MAX_DEFECTS
        for f in found:
            d = self.rows.add("qa_defects", {"org_id": self.org, "project_id": project["id"], "review_id": r["id"], **f.model_dump()})
            note(self.rows, self.org, "defect", d["id"], None, "found", f"#{r['pr']}")  # type: ignore[index]
        partly = done.result.get("partly") is True or lost > 0 or more > 0
        self.rows.change("qa_reviews", self.org, r["id"], {"status": "done", "finished_at": now(), "summary": _cut(done.result.get("summary"), 1000),
                                                          "try_this": _list(done.result.get("try_this"), 10, 300), "partly": partly})
        n = len(found)
        said = "nothing found. See what to try." if not n else f"{n} possible defect{'s' if n > 1 else ''}."
        tell(self.rows, self.org, [project["qa_user"]], f"{project['name']}: {what} was merged, {said}{' Only a part could be read.' if partly else ''}", link)
        return {"found": n}

    def _fix(self, project: Row, j: Row, done: Done) -> None:
        d = self.rows.get("qa_defects", self.org, j["ref_id"])
        if d is None or d["status"] != "fixing" or d["fixer"] != "atlas":      # taken back, or given to somebody in the meantime
            return
        link, url = f"/quality/defect/{d['id']}", str(done.result.get("url") or "")
        if done.ok and PULL.fullmatch(url):
            self.move(d, "fix_ready", "fix_url", None, url, fix_url=url, note=_cut(done.note, 1000))
            tell(self.rows, self.org, [project["qa_user"], j["by_user"]], f"Atlas wrote a fix. Please review and merge it on GitHub: {short(d['title'])}", link)
        else:
            self.move(d, "found", "fix_failed", None, _cut(done.note, 400), fixer=None, note=_cut(done.note, 1000) or "Atlas could not write a fix.")
            tell(self.rows, self.org, [project["qa_user"], j["by_user"]], f"Atlas could not fix this, please give it to a person: {short(d['title'])}", link)

    def _check(self, project: Row, j: Row, done: Done) -> None:
        d = self.rows.get("qa_defects", self.org, j["ref_id"])
        if d is None or d["status"] != "checking":
            return
        link, title, why = f"/quality/defect/{d['id']}", short(d["title"]), _cut(done.result.get("why") or done.note, 1000)
        gone = done.result.get("gone") if done.ok else None
        if gone == "no":
            self.move(d, "found", "still_there", None, why, fixer=None, fix_url=None, note=why)
            self._task_done(d)
            tell(self.rows, self.org, self.team(project, project["qa_user"], self.fixer_of(d)), f"The fix was merged, but the defect is still there: {title}", link)
            return
        self.move(d, "ready", "looks_gone" if gone == "yes" else "not_checked", None, why, note=why)
        self._task_done(d)
        tell(self.rows, self.org, [project["qa_user"]], f"{'Fixed and merged' if gone == 'yes' else 'The fix was merged, Atlas is not sure that it helps'}, ready for your test: {title}", link)

    def _ask(self, project: Row, j: Row, done: Done) -> dict | None:
        if not done.ok:
            return None
        places = [{"file": _cut(p.get("file"), 300), "line": p.get("line") if isinstance(p.get("line"), int) else None} for p in (done.result.get("places") or [])[:12] if isinstance(p, dict)]
        return {"answer": short(text(str(done.result.get("answer") or "")), 6000), "places": [p for p in places if p["file"]], "commit": _cut(done.result.get("commit"), 40)}


def install(app: FastAPI, svc, *, caller_of, limited, check) -> Quality:
    """`check` is the key check of the computer (fix_jobs.py), None when no key is set: then the pages say that the computer is not connected."""
    rows: Rows = svc.rows
    org = svc.settings.org_id
    q = Quality(rows, org)

    def known(request: Request, c: Caller) -> dict[str, Person]:
        return svc.people.of(c.user_id, request.headers.get("authorization", "")[7:].strip())

    def sees(p: Row, c: Caller) -> bool:
        return c.org_id in (None, org) and (c.is_admin or c.user_id == p["qa_user"] or c.user_id in p["members"])

    def project_of(raw: str, c: Caller) -> Row:
        p = rows.get("qa_projects", org, as_id(raw, "The project"))
        if p is None or not sees(p, c):
            raise ApiError(404, "not_found", "The project was not found.")
        return p

    def defect_of(raw: str, c: Caller) -> tuple[Row, Row]:
        d = rows.get("qa_defects", org, as_id(raw, "The defect"))
        p = rows.get("qa_projects", org, d["project_id"]) if d else None
        if d is None or p is None or not sees(p, c):
            raise ApiError(404, "not_found", "The defect was not found.")
        return p, d

    def admin_only(c: Caller) -> None:
        if not c.is_admin or c.org_id not in (None, org):
            raise ApiError(403, "forbidden", "Only an admin can do this.")

    def team_of(who: dict[str, Person], qa: str, members: list[str], before: Row | None = None) -> list[str]:
        """The members without doubles. Somebody who was in the project and has no account any more just drops out: they must not block every change."""
        was = (before["qa_user"], *before["members"]) if before else ()
        if before is None or qa != before["qa_user"]:
            colleague(who, qa)
        out = [m for m in dict.fromkeys(members) if m != qa and not (m in was and (m not in who or not who[m].active))]
        for m in out:
            colleague(who, m)
        return out

    def project_view(p: Row, c: Caller) -> dict:
        defects = rows.find("qa_defects", org, project_id=p["id"], status=list(OPEN))
        reviews = rows.find("qa_reviews", org, project_id=p["id"], status=["waiting", "reviewing"])
        reading = rows.find("qa_jobs", org, project_id=p["id"], kind="read", newest="created_at", limit=1)
        state = "reading" if reading and reading[0]["status"] in ("waiting", "taken") else "ready" if p["notes"] else "failed"
        return {**plain(p, "id", "name", "repo", "branch", "qa_user", "members", "notes", "notes_at", "looked_at", "created_at"), "state": state,
                "trouble": (reading[0]["answer"] or {}).get("trouble") if reading and state == "failed" else None,
                "counts": {s: sum(d["status"] == s for d in defects) for s in OPEN}, "high": sum(d["severity"] == "high" for d in defects), "to_review": len(reviews),
                "watched": not q.computer.online or p["repo"].lower() in {r.lower() for r, _ in q.computer.offers()},
                "my_role": "admin" if c.is_admin else "qa" if c.user_id == p["qa_user"] else "member"}

    # ---------- projects ----------
    @app.get("/v1/quality")
    def overview(c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        mine = [p for p in rows.find("qa_projects", org, oldest="created_at") if sees(p, c)]
        taken = {p["repo"].lower() for p in rows.find("qa_projects", org)} if c.is_admin else set()
        return {"computer": q.computer.state, "connected": check is not None, "projects": [project_view(p, c) for p in mine],
                "offers": [r for r, _ in q.computer.offers() if r.lower() not in taken] if c.is_admin else [], "refused": q.computer.refused if c.is_admin else []}

    @app.post("/v1/quality/projects", status_code=201)
    def add_project(body: NewProject, request: Request, c: Caller = Depends(caller_of)):
        """Only a repository that the computer itself offers: a name in a request never decides what the computer opens."""
        limited(c, "quality_add", 20)
        admin_only(c)
        offers = {r.lower(): (r, b) for r, b in q.computer.offers()}
        if body.repo.lower() not in offers:
            raise ApiError(409, "not_offered", "Atlas Fixer does not offer this repository. Start it on your computer and add the project there first." if q.computer.online
                           else "Your computer is not connected. Start Atlas Fixer, then try again.")
        members = team_of(known(request, c), body.qa_user, body.members)
        if len(rows.find("qa_projects", org)) >= MAX_PROJECTS:
            raise ApiError(409, "full", f"At most {MAX_PROJECTS} projects.")
        repo, branch = offers[body.repo.lower()]
        with rows.together():
            p = rows.add("qa_projects", {"org_id": org, "name": one_line(body.name) or repo, "repo": repo, "branch": branch, "qa_user": body.qa_user, "members": members, "created_by": c.user_id})
            if p is None:
                raise ApiError(409, "exists", "This project is in Quality already.")
            q.job(p["id"], "read", by=c.user_id)
            tell(rows, org, [body.qa_user], f"You are the QA person of {p['name']}. Atlas tells you about every merged pull request.", f"/quality/project/{p['id']}", but=c.user_id)
            welcome(p, members, c)
        return project_view(p, c)

    def welcome(p: Row, people: list[str], c: Caller) -> None:
        tell(rows, org, people, f"You are in the project {p['name']} now. You can ask about its code and report defects.", f"/quality/project/{p['id']}", but=c.user_id)

    @app.get("/v1/quality/projects/{project_id}")
    def one_project(project_id: str, c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        p = project_of(project_id, c)
        reviews = rows.find("qa_reviews", org, project_id=p["id"], newest="merged_at", limit=60)
        defects = [*rows.find("qa_defects", org, project_id=p["id"], status=list(OPEN), newest="created_at", limit=500),       # an old open one is never cut off
                   *rows.find("qa_defects", org, project_id=p["id"], status=["closed", "rejected"], newest="updated_at", limit=200)]
        per = {r["id"]: sum(d["review_id"] == r["id"] for d in defects) for r in reviews}
        return {**project_view(p, c), "computer": q.computer.state, "reviews": [{**review_view(r), "defects": per[r["id"]]} for r in reviews], "defects": [defect_view(d) for d in defects]}

    @app.patch("/v1/quality/projects/{project_id}")
    def change_project(project_id: str, body: ProjectChange, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "quality_add", 20)
        admin_only(c)
        p = project_of(project_id, c)
        given = body.model_fields_set
        qa = body.qa_user if "qa_user" in given else p["qa_user"]
        changes: Row = {}
        if "name" in given:
            changes["name"] = one_line(body.name) or p["name"]
        if given & {"qa_user", "members"}:
            changes |= {"qa_user": qa, "members": team_of(known(request, c), qa, body.members if "members" in given else p["members"], p)}
        if not changes:
            return project_view(p, c)
        with rows.together():
            new = rows.change("qa_projects", org, p["id"], changes)
            if new is None:
                raise ApiError(404, "not_found", "The project was not found.")
            if qa != p["qa_user"]:
                tell(rows, org, [qa], f"You are now the QA person of {new['name']}.", f"/quality/project/{p['id']}", but=c.user_id)
            was, are = {p["qa_user"], *p["members"]}, {new["qa_user"], *new["members"]}
            welcome(new, [m for m in new["members"] if m not in was], c)
            q.without(new, was - are, c.user_id)
        return project_view(new, c)

    @app.delete("/v1/quality/projects/{project_id}", status_code=204)
    def drop_project(project_id: str, c: Caller = Depends(caller_of)):
        limited(c, "quality_add", 20)
        admin_only(c)
        rows.drop("qa_projects", org, project_of(project_id, c)["id"])
        return Response(status_code=204)

    @app.post("/v1/quality/projects/{project_id}/read", status_code=202)
    def read_again(project_id: str, c: Caller = Depends(caller_of)):
        limited(c, "quality_add", 20)
        p = project_of(project_id, c)
        if not (c.is_admin or c.user_id == p["qa_user"]):
            raise ApiError(403, "forbidden", "Only the QA person of this project can do this.")
        if not rows.find("qa_jobs", org, project_id=p["id"], kind="read", status=["waiting", "taken"]):
            q.job(p["id"], "read", by=c.user_id)
        return project_view(p, c)

    # ---------- questions about the project ----------
    @app.get("/v1/quality/projects/{project_id}/questions")
    def questions(project_id: str, c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        found = rows.find("qa_jobs", org, project_id=project_of(project_id, c)["id"], kind="ask", newest="created_at", limit=20)
        return [{**plain(j, "id", "status", "by_user", "created_at", "finished_at"), "question": j["body"]["text"], **(j["answer"] or {})} for j in found]

    @app.post("/v1/quality/projects/{project_id}/questions", status_code=202)
    def ask_project(project_id: str, body: Question, c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        p, said = project_of(project_id, c), one_line(body.text)
        if len(said) < 5:
            raise ApiError(422, "validation_error", "The question is too short.")
        if not q.computer.online:
            raise ApiError(409, "offline", "The computer with the code is not connected. Start Atlas Fixer, then ask again.")
        if q.computer.state == "limit":
            raise ApiError(409, "limit", "The limit for today is reached on the computer. Ask again tomorrow, or change the limit under Memory and cost.")
        if q.computer.state == "claude":
            raise ApiError(409, "limit", "Claude gives no answers on the computer right now: its limit is reached, or it is not signed in. Ask again later.")
        if len(rows.find("qa_jobs", org, kind="ask", status=["waiting", "taken"], limit=MAX_WAITING_ASKS)) >= MAX_WAITING_ASKS:
            raise ApiError(429, "rate_limited", "Many questions are waiting already. Try again in a few minutes.", headers={"Retry-After": "120"})
        if svc.limiter.hit(f"quality_ask:{c.user_id}", ASKS_PER_HOUR, 3600.0) is not None:
            raise ApiError(429, "rate_limited", f"At most {ASKS_PER_HOUR} questions an hour.", headers={"Retry-After": "600"})
        j = q.job(p["id"], "ask", body={"text": said}, by=c.user_id)
        return {**plain(j, "id", "status", "by_user", "created_at", "finished_at"), "question": said}

    # ---------- reviews and defects ----------
    @app.get("/v1/quality/reviews/{review_id}")
    def one_review(review_id: str, c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        r = rows.get("qa_reviews", org, as_id(review_id, "The review"))
        if r is None:
            raise ApiError(404, "not_found", "The review was not found.")
        p = project_of(r["project_id"], c)
        return {**review_view(r), "project": plain(p, "id", "name", "repo", "qa_user"), "defects": [defect_view(d) for d in rows.find("qa_defects", org, review_id=r["id"], oldest="created_at")]}

    @app.post("/v1/quality/reviews/{review_id}/again", status_code=202)
    def review_again(review_id: str, c: Caller = Depends(caller_of)):
        """Only a review that failed: a second one of the same change would bring every defect twice."""
        limited(c, "quality_add", 20)
        r = rows.get("qa_reviews", org, as_id(review_id, "The review"))
        if r is None:
            raise ApiError(404, "not_found", "The review was not found.")
        p = project_of(r["project_id"], c)
        if not (c.is_admin or c.user_id == p["qa_user"]):
            raise ApiError(403, "forbidden", "Only the QA person of this project can do this.")
        with rows.together():
            new = rows.change("qa_reviews", org, r["id"], {"status": "waiting", "summary": "", "finished_at": None}, status="failed")
            if new is None:
                raise ApiError(409, "wrong_state", "Only a review that did not work can be started again.")
            q.job(p["id"], "review", r["id"], {"pr": r["pr"], "merge_sha": r["merge_sha"], "title": r["title"]}, c.user_id)
        return review_view(new)

    @app.post("/v1/quality/projects/{project_id}/defects", status_code=201)
    def report(project_id: str, body: NewDefect, request: Request, c: Caller = Depends(caller_of)):
        """A defect that a person saw. A person is sure of it."""
        limited(c, "quality_add", 20)
        p = project_of(project_id, c)
        me = name_of(known(request, c), c.user_id)
        with rows.together():
            d = rows.add("qa_defects", {"org_id": org, "project_id": p["id"], "title": body.title, "severity": body.severity, "reason": text(body.reason),
                                        "steps": _list(body.steps, 10, 300), "file": one_line(body.file), "sure": True})
            assert d is not None
            note(rows, org, "defect", d["id"], c.user_id, "reported")
            tell(rows, org, [p["qa_user"]], f"{me} reported a defect in {p['name']}: {short(d['title'])}", f"/quality/defect/{d['id']}", but=c.user_id)
        return defect_view(d)

    @app.get("/v1/quality/defects/{defect_id}")
    def one_defect(defect_id: str, c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        p, d = defect_of(defect_id, c)
        r = rows.get("qa_reviews", org, d["review_id"]) if d["review_id"] else None
        role, mine = c.is_admin or c.user_id == p["qa_user"], c.user_id == q.fixer_of(d)
        may = q.computer.may_fix(p["repo"])
        steps = [s for s, (states, who) in STEPS.items() if d["status"] in states and (role or (who == "fixer" and mine))
                 and not (s == "fixed" and d["fixer"] == "atlas" and d["status"] != "checking") and not (s == "fix" and may != "yes")]
        return {**defect_view(d), "atlas_fix": may, "project": plain(p, "id", "name", "repo", "branch", "qa_user", "members"), "review": review_view(r) if r else None,
                "history": history(rows, org, "defect", d["id"]), "can": steps, "computer": q.computer.state}

    @app.post("/v1/quality/defects/{defect_id}/step")
    def step(defect_id: str, body: Step, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "quality", 120)
        p, d = defect_of(defect_id, c)
        if body.do == "fix" and (c.is_admin or c.user_id == p["qa_user"]) and svc.limiter.hit("quality_fix", FIXES_PER_HOUR, 3600.0) is not None:
            raise ApiError(429, "rate_limited", f"Atlas writes at most {FIXES_PER_HOUR} fixes an hour. Try again later, or give it to a person.", headers={"Retry-After": "600"})
        return defect_view(q.step(p, d, body, c, known(request, c)))

    @app.post("/v1/quality/defects/{defect_id}/comments", status_code=201)
    def comment(defect_id: str, body: Words, request: Request, c: Caller = Depends(caller_of)):
        limited(c, "quality_add", 20)
        p, d = defect_of(defect_id, c)
        said = text(body.text)
        if not said:
            raise ApiError(422, "validation_error", "The comment is empty.")
        me = name_of(known(request, c), c.user_id)            # asked before the transaction: a slow Core must not hold a connection
        with rows.together():
            note(rows, org, "defect", d["id"], c.user_id, "comment", said)
            tell(rows, org, q.team(p, p["qa_user"], q.fixer_of(d), q.reporter(d)), f"{me} wrote on \"{short(d['title'], 60)}\": {short(one_line(said), 120)}",
                 f"/quality/defect/{d['id']}", but=c.user_id)
        return {"history": history(rows, org, "defect", d["id"])}

    # ---------- the computer ----------
    if check is None:
        return q

    @app.post("/v1/fixer/quality/next")
    def computer_next(body: AskWork, request: Request):
        check(request)
        if q.computer.seen(body):
            q.started_again()
        mine = {o.repo.lower() for o in body.projects}
        watch = []
        for p in rows.find("qa_projects", org):
            if p["repo"].lower() in mine:
                fixes = [d["fix_url"] for d in rows.find("qa_defects", org, project_id=p["id"], status="fix_ready") if d["fix_url"]]
                watch.append({**plain(p, "id", "repo", "branch", "since", "looked_at"), "fixes": fixes[:50], "known": [r["pr"] for r in rows.find("qa_reviews", org, project_id=p["id"], newest="merged_at", limit=200)]})
        j = None if body.busy else q.next_job()
        if j is None:
            return {"watch": watch, "job": None}
        p = rows.get("qa_projects", org, j["project_id"])
        notes = p["notes"] if p and j["kind"] in ("review", "check", "ask") else None
        return {"watch": watch, "job": {**plain(j, "id", "kind", "body"), "repo": p["repo"], "branch": p["branch"], "notes": notes} if p else None}

    @app.post("/v1/fixer/quality/looked")
    def computer_looked(body: Looked, request: Request):
        check(request)
        p = rows.get("qa_projects", org, as_id(body.project_id, "The project"))
        if p is None:
            raise ApiError(404, "not_found", "The project was not found.")
        return {"new": q.looked(p, body.merged, body.closed, body.elsewhere, body.more)}

    @app.post("/v1/fixer/quality/jobs/{job_id}", status_code=204)
    def computer_done(job_id: str, body: Done, request: Request):
        check(request)
        j = rows.get("qa_jobs", org, as_id(job_id, "The job"))
        if j is None:
            raise ApiError(404, "not_found", "The job was not found.")
        q.finish(j, body)
        return Response(status_code=204)

    return q
