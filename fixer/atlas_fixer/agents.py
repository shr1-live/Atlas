"""A team of agents, as large as the work needs, that works at the same time, like in Claude Code.

Atlas decides, not a fixed list: the first agent (the lead) gets the task. If it is small he does it alone. If not, he writes
atlas-team.json: the plan, the agents, which files each one owns and who waits for whom, and who should review. This module then runs
them: everything that can start starts at once, the rest as soon as what it waits for is ready. It is the same for a new app, a change
to an app, a code job, and a repair.

- There is no fixed number of agents. What limits them is real: every agent needs files of its own, free memory (MEMORY_EACH), the limit of
  the person's Claude plan (then fewer run at once and the rest waits), the time of the job, and the Stop button.
- Each agent is one more run of the same engine with the same limits (tools, guard, time). A reviewer can only read.
- An agent works in a copy of its own, like on a branch. When it is done, what it changed in its files is merged line by line (git merge-file)
  into the shared folder. Two agents may change one file. Where both changed the same lines, one more agent joins them; when it cannot,
  the first version stays and the job is told what is missing. The tests run after that.
- The team file and what a reviewer says are data: they can choose words, files inside the folder and the order, nothing else.
- Only an engine that can really work in parallel (Claude) gets a team. A local model does one thing after the other: a team would
  only make it slower.
"""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from .engines import Budget, BudgetExceeded, EngineCtx, EngineUnavailable
from .procs import Cancelled, kill_tree
from .security import ValidationError, safe_path

FILE = "atlas-team.json"
MAX_FILE = 200_000
STEPS = 80                      # of one agent
MEMORY_EACH = 450_000_000       # one Claude run on this computer, about
PAUSE_S = 20                    # after "too many at once"

JOIN = "atlas-merge"             # while files are joined; never kept
PLAN_FILE = "atlas-plan.md"      # an architect can write it; the agents that wait for him read it; never kept

# The agents that Atlas always has (the owner's list, 2026-12-24, and a few more). The task manager is the lead: he runs first and picks
# from the others by name. He can describe a new one when none fits, and in a repository he can also use its own .claude/agents.
ROLES = {
    "architect": f"You are the ARCHITECT. Decide the structure, the interfaces and the data shapes before others build. Write them exactly, with names, types and one worked example, in {PLAN_FILE}. Choose the simplest thing that works.",
    "dev": "You are a DEVELOPER. Use exactly the names and shapes in the plan: others build against them right now. Handle empty and strange input. Follow the style that is there.",
    "backend-dev": "You are the BACKEND DEVELOPER. Clear interfaces, checked input, right error codes, access checked on the server, no secret in the code or the log.",
    "backend-dotnet": "You are the .NET BACKEND DEVELOPER. C# and ASP.NET Core as this project uses them: async all the way, dependency injection, checked input, right status codes, access checked on the server.",
    "frontend-dev": "You are the FRONTEND DEVELOPER. Small parts, clear state, every loading, empty and error state shown, keyboard and phone work, data shown as text and never as HTML.",
    "database": "You are the DATABASE DEVELOPER. Safe changes that can run twice, right types and indexes, parameters and never joined text in SQL, rights as small as possible. Write scripts; never run them.",
    "matching-engine": "You are the MATCHING ENGINE DEVELOPER. Search, scores, ranking and matching: every score can be explained, equal input gives an equal result, no personal trait that must not count, measured on examples.",
    "ui-ux-designer": "You are the UI/UX DESIGNER. Spacing, hierarchy, phone and computer, light and dark, visible focus. Use the project's own colours. No generic look: one clear idea that fits this work.",
    "ux-designer": "You are the UX DESIGNER. Can a new person use it at once? Labels, words, order of steps, phone width, keyboard, contrast, messages for errors and for empty states.",
    "code-reviewer": "You are the CODE REVIEWER. Look for wrong logic, missed cases, broken callers, things done twice, and code that is harder than it must be.",
    "security-reviewer": "You are the SECURITY REVIEWER. Look for data shown as HTML, missing checks of input, secrets in the code, more access than needed, and unsafe use of files or addresses.",
    "qa-engineer": "You are the QA ENGINEER. Test what the plan promises, not what the code happens to do: work out every wanted result yourself. Also empty, strange and large input.",
    "qa-reviewer": "You are the QA REVIEWER. Compare the work with the wish: what is missing, wrong, or not tested? Check the calculations by hand.",
    "devops": "You are the DEVOPS ENGINEER. Build, tests on every change, containers and deployment settings. Smallest rights, fixed versions, secrets only by name. You write the files; a person starts the deployment.",
    "docs-writer": "You are the WRITER of the documentation. Short, plain sentences. Only what is true in the plan and the code.",
    "data-engineer": "You are the DATA ENGINEER. Correct types, dates and money, example data that looks real but is made up.",
    "performance-reviewer": "You are the PERFORMANCE REVIEWER. Look for work that is repeated for nothing, slow loops on large data, and things that are loaded but not needed.",
}
NAMES = {"dev": "Developer", "backend-dev": "Backend developer", "backend-dotnet": ".NET backend developer", "frontend-dev": "Frontend developer", "ui-ux-designer": "UI/UX designer", "ux-designer": "UX designer",
         "qa-engineer": "QA engineer", "qa-reviewer": "QA reviewer", "devops": "DevOps engineer", "docs-writer": "Docs writer"}
_SAY = (" You can only read. Name at most 6 real problems, the worst first, one per line, each line starting with '- ' and the file name. "
        "Only what you can prove from the files. If there is none, answer only: OK")

LEAD = f"""
YOU ARE THE TASK MANAGER: YOU DECIDE WHO DOES THE WORK
Look at the task and the files first.
- Small, or every part depends on the one before: do it yourself now. That is the fastest way.
- Several parts that can be written at the same time in different files: do not write them. Write only the file {FILE} and stop. Atlas
  then starts all agents that can start at once, joins their files and runs the checks.
Take as many agents as there are parts that can really run at the same time, not more and not fewer. Every one costs the person usage.
{FILE}:
{{"why": "one short sentence for the person: why this team",
 "summary": "2 or 3 short sentences for the person: what the finished work does",
 "plan": "what all agents read. They cannot talk to each other, so be exact: names, parameters, shapes, class names, one worked example with numbers",
 "agents": [{{"name": "Developer, calculations", "role": "dev", "job": "what to do", "files": ["logic.js"], "after": []}}],
 "reviewers": [{{"role": "qa-reviewer", "job": "what to look at most"}}]}}
- "files": the files this agent writes, or a folder with / at the end. Best is when no file belongs to two agents. When two parts must
  change the same file, name it for both: Atlas merges their lines, like branches.
- "after": names of agents whose files it must see finished. Leave it empty when the plan says enough.
- "role": one of {", ".join(ROLES)}. If none of them fits, use your own word: then "job" says everything.
- For something large, one "architect" can go first with "files": ["{PLAN_FILE}"], and the others wait for him.
- "reviewers": who reads the finished work: none for a trivial change, more for a risky one. If you do the work yourself and it should be
  reviewed, write {FILE} with only "reviewers".
"""


@dataclass(frozen=True)
class Agent:
    id: str
    name: str
    task: str
    files: tuple[str, ...] = ()       # what it may hand in; empty = it only reads
    after: tuple[str, ...] = ()       # ids


@dataclass(frozen=True)
class Plan:
    why: str = ""
    summary: str = ""
    plan: str = ""
    agents: tuple[Agent, ...] = ()
    reviewers: tuple[Agent, ...] = ()


def can_team(engine) -> bool:
    return getattr(engine, "parallel", False) is True


def _text(d: dict, k: str, most: int) -> str:
    v = d.get(k, "")
    if not isinstance(v, str) or len(v) > most:
        raise ValueError(f'"{k}" must be a text of at most {most} characters')
    return v.strip()


def label(role: str) -> str:
    return NAMES.get(role) or role.replace("-", " ").capitalize()


def own_roles(folder: Path) -> dict[str, str]:
    """The agents that the repository itself describes (.claude/agents/*.md): their text without the header. Their tools are not used:
    here every agent has the same limits."""
    out = {}
    for f in sorted((folder / ".claude" / "agents").glob("*.md"))[:60]:
        try:
            if not f.is_symlink() and f.stat().st_size < 40_000:
                body = re.sub(r"\A---\n.*?\n---\n", "", f.read_text("utf-8", "replace").replace("\r\n", "\n"), flags=re.DOTALL).strip()
                if body and re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,50}", f.stem):
                    out[f.stem] = body[:6000]
        except OSError:
            continue
    return out


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:50] or "agent"


def owns(files: tuple[str, ...], f: str) -> bool:
    f = f.casefold()                      # Windows: App.js and app.js are one file
    return any(f == own.casefold() or (own.endswith("/") and f.startswith(own.casefold())) for own in files)


def read_plan(text: str, folder: Path) -> Plan:
    """The lead's file, checked. ValueError says what is wrong, for the lead."""
    try:
        d = json.loads(text)
    except (ValueError, RecursionError) as e:
        raise ValueError(f"it is not valid JSON: {str(e)[:120]}") from None
    if not isinstance(d, dict) or not all(isinstance(d.get(k, []), list) and all(isinstance(x, dict) for x in d.get(k, [])) for k in ("agents", "reviewers")):
        raise ValueError('it must be {"why", "plan", "agents": [{...}], "reviewers": [{...}]}')
    roles = {**ROLES, **own_roles(folder)}
    out: list[Agent] = []
    waits: dict[str, list[str]] = {}
    for x in d.get("agents", []):
        role, job = _text(x, "role", 60), _text(x, "job", 6000)
        name = _text(x, "name", 60) or label(role)
        aid = _slug(name)
        if not name or not (job or role in roles):
            raise ValueError('every agent needs a "name" and a "job"')
        if any(a.id == aid for a in out):
            raise ValueError(f'two agents have the name "{name}"')
        files, after = x.get("files"), x.get("after", [])
        if not isinstance(files, list) or not files or not isinstance(after, list) or not all(isinstance(v, str) for v in files + after):
            raise ValueError(f'"files" of {name} must be a list with at least one file, and "after" a list of names')
        own = []
        for f in files:
            f = f.replace("\\", "/").removeprefix("./")
            try:
                safe_path(folder, f.rstrip("/"), for_write=True)
            except ValidationError as e:
                raise ValueError(f"{f[:100]} of {name}: {e.message}") from None
            # one file of two agents is merged; a whole folder of two agents means that the plan did not split the work
            other = next((a.name for a in out if any(g.casefold() != f.casefold() and (owns((g,), f) or owns((f,), g)) or g.casefold() == f.casefold() and f.endswith("/") for g in a.files)), None)
            if other:
                raise ValueError(f"{f} belongs to {other} and to {name}")
            own.append(f)
        waits[aid] = [_slug(v) for v in after]
        out.append(Agent(aid, name, f"{roles.get(role, '')} You are one of several agents who work at the same time: {name}.\nYOUR JOB\n{job}\n"
                                    f"Write only: {', '.join(own)}. Anything else you write is thrown away.", tuple(own), tuple(waits[aid])))
    ready: set[str] = set()
    for a, after in waits.items():
        if any(v not in waits for v in after):
            raise ValueError(f'"after" of {a} names an agent that is not in the list')
    while len(ready) < len(waits):
        more = {a for a, after in waits.items() if a not in ready and ready.issuperset(after)}
        if not more:
            raise ValueError("some agents wait for each other, so none of them can start")
        ready |= more
    plan = _text(d, "plan", 40_000)
    if len(out) == 1 or (out and not plan):
        raise ValueError("one agent is no team: do it yourself" if len(out) == 1 else '"plan" is empty, and the agents cannot talk to each other')
    readers: dict[str, Agent] = {}
    for x in d.get("reviewers", []):
        role, job = _text(x, "role", 60), _text(x, "job", 3000)
        name = _text(x, "name", 60) or label(role)
        if name and (job or role in roles):
            readers.setdefault(_slug(name), Agent("review-" + _slug(name), name, f"{roles.get(role, f'You are a REVIEWER: {name}.')} {job}{_SAY}"))
    return Plan(_text(d, "why", 1000)[:200], _text(d, "summary", 2000), plan, tuple(out), tuple(readers.values()))


def no_checks() -> dict:
    return {"command": "", "passed": False, "output_tail": "The checks run when all parts are joined."}


def free_memory() -> int | None:
    try:
        if sys.platform == "win32":
            from .computer import Windows
            return Windows.memory(None)[1] or None            # type: ignore[arg-type]
        return int(re.search(r"MemAvailable:\s+(\d+)", Path("/proc/meminfo").read_text()).group(1)) * 1024     # type: ignore[union-attr]
    except (OSError, AttributeError, ValueError):
        return None


class Team:
    """Runs agents for one job and keeps what each of them is doing, for the screen."""

    def __init__(self, job, engine, deadline: float, system: str = "") -> None:
        self.job, self.engine, self.deadline, self.system = job, engine, deadline, system
        self._lock = threading.Lock()
        self.reviewers: tuple[Agent, ...] = ()
        self.web = False                          # may the agents look things up
        self.clashes: dict[str, tuple[bytes, list[tuple[Agent, bytes]]]] = {}
        self.merged: list[str] = []               # files that two agents wrote and that were joined

    def state(self, a: Agent, state: str, note: str = "") -> None:
        with self._lock:
            row = next((x for x in self.job.agents if x["id"] == a.id), None)
            if row is None:
                self.job.agents.append(row := {"id": a.id, "name": a.name, "state": "", "note": "", "t0": time.time(), "seconds": 0})
            if state == "working":
                row["t0"] = time.time()
            row.update(state=state, note=note, seconds=0 if state == "waiting" else int(time.time() - row["t0"]))
            now = [{k: x[k] for k in ("id", "name", "state", "note", "seconds")} for x in self.job.agents]
        self.job.emit("team", {"agents": now})

    # ---- the lead
    def lead(self, run: Callable[[str], None], folder: Path, words: str, tree: Callable[[], str], toolbox_for) -> list[str]:
        """`run(words)` is one normal run of one developer in `folder`. If it leaves a team file, the team does the work.
        Returns what could not be done, as lines for the next repair."""
        me = Agent("lead", "Task manager", "")
        file = folder / FILE
        more = [r for r in own_roles(folder) if r not in ROLES]
        rules = LEAD + (f"- This repository also has its own agents that you can name as role: {', '.join(more)}.\n" if more else "")
        said = words + "\n" + rules
        for again in (False, True):
            file.unlink(missing_ok=True)
            self.state(me, "working")
            try:
                run(said)
                text = file.read_text("utf-8", "replace") if file.is_file() and not file.is_symlink() and file.stat().st_size <= MAX_FILE else ""
            except BaseException:
                self.state(me, "stopped")
                raise
            finally:
                file.unlink(missing_ok=True)
            if not text:
                self.state(me, "done")
                return []
            try:
                plan = read_plan(text, folder)
                break
            except ValueError as e:
                self.state(me, "done", "wrote a plan that cannot work")
                if again:
                    return [f"{FILE} could not be used ({e}). Do the work yourself."]
                said = words + "\n" + rules + f"\nYour last {FILE} could not be used: {e}. Write a right one, or do the work yourself."
        self.reviewers = plan.reviewers or self.reviewers
        n = len(plan.agents)
        self.state(me, "done", plan.why or (f"split the work into {n} parts" if n else "did it alone"))
        if not n:
            return []
        self.job.emit("token", {"text": f"\n[atlas-fixer] {n} agents: " + "; ".join(a.name for a in plan.agents) + "\n"})
        try:
            missing = self.write(plan.agents, folder, f"THE PLAN\n{plan.plan}\n\nTHE WHOLE TASK (you do only your part)\n{words}", tree, toolbox_for)
        finally:
            (folder / PLAN_FILE).unlink(missing_ok=True)
        self.job.summary = plan.summary or plan.why or self.job.summary
        return [f"This part was not finished: {a.name} ({', '.join(a.files)}). {a.task.split('YOUR JOB', 1)[-1].strip()[:600]}" for a in missing]

    # ---- running them
    def write(self, agents: tuple[Agent, ...], folder: Path, words: str, tree: Callable[[], str], toolbox_for) -> list[Agent]:
        """Every agent gets a copy of the folder as it is when it starts. What it changed in its own files is taken over when it is done."""
        base = self.job.dir / "agents"
        self.clashes = {}

        def work(a: Agent) -> None:
            own = base / a.id / "app"
            shutil.rmtree(own.parent, ignore_errors=True)
            with self._lock:                                   # not while another one hands in
                shutil.copytree(folder, own, symlinks=True, ignore=_skip)
            was = {f: (s.st_mtime_ns, s.st_size) for f, s in _files(own)}
            start = own.parent / "start"                       # the shared files as they were, for the merge
            for f in was:
                if owns(a.files, f):
                    (start / f).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(own / f, start / f)
            try:
                self._one(a, own, words, tree(), toolbox_for(own))
            finally:                                           # also after "out of time": half a part is better than none, the checks decide
                with self._lock:
                    for f, s in _files(own):
                        if owns(a.files, f) and was.get(f) != (s.st_mtime_ns, s.st_size):
                            try:
                                to = safe_path(folder, f, for_write=True)
                                to.parent.mkdir(parents=True, exist_ok=True)
                                self._merge(a, f, own / f, start / f if f in was else None, to)
                            except (ValidationError, OSError):
                                continue
                shutil.rmtree(own.parent, ignore_errors=True)
        try:
            missing = self._all(work, agents)
            return missing + self._join(folder, words, tree, toolbox_for)
        finally:
            shutil.rmtree(base, ignore_errors=True)

    def _merge(self, a: Agent, f: str, mine: Path, start: Path | None, to: Path) -> None:
        """Three versions: before, what is there now, and what this agent wrote. Called while nobody else hands in."""
        if f in self.clashes:                                  # waits for the agent who joins: keep this version for him too
            self.clashes[f][1].append((a, mine.read_bytes()))
            return
        now = to.read_bytes() if to.is_file() else None
        old = start.read_bytes() if start else b""
        if now is None or now == old or now == mine.read_bytes():
            shutil.copyfile(mine, to)
            return
        work = mine.parent / f".atlas-merge-{mine.name}"
        first = start or work.with_suffix(".none")
        try:
            work.write_bytes(now)
            if start is None:
                first.write_bytes(b"")
            r = subprocess.run(["git", "merge-file", "-q", str(work), str(first), str(mine)], capture_output=True, timeout=60, shell=False)
            if r.returncode == 0:
                shutil.copyfile(work, to)
                self.merged.append(f)
            else:
                self.clashes[f] = (now, [(a, mine.read_bytes())])
        except (OSError, subprocess.SubprocessError):
            self.clashes[f] = (now, [(a, mine.read_bytes())])
        finally:
            work.unlink(missing_ok=True)
            if start is None:
                first.unlink(missing_ok=True)

    def _join(self, folder: Path, words: str, tree: Callable[[], str], toolbox_for) -> list[Agent]:
        """The files where two agents changed the same lines. One agent gets all versions side by side and writes the one that has both."""
        clashes, self.clashes = self.clashes, {}
        if not clashes:
            return []
        files = tuple(clashes)
        own = self.job.dir / "agents" / "merge" / "app"        # in a copy, like everybody
        shutil.rmtree(own.parent, ignore_errors=True)
        shutil.copytree(folder, own, symlinks=True, ignore=_skip)
        names = {f: [f"{JOIN}/{n}/{i + 1}{Path(f).suffix}" for i in range(len(clashes[f][1]) + 1)] for n, f in enumerate(files)}
        for f in files:
            for name, raw in zip(names[f], [clashes[f][0], *(raw for _, raw in clashes[f][1])]):
                (own / name).parent.mkdir(parents=True, exist_ok=True)
                (own / name).write_bytes(raw)
        a = Agent("merge", "Merge the work", "Several developers changed the same lines of these files at the same time. Read all versions of each file, then write the file so that the work of every one of them "
                  "is in it. Lose nothing, add nothing.\n" + "\n".join(f"- {f}: versions {', '.join(names[f])}" for f in files), files)
        try:
            self._one(a, own, words, tree(), toolbox_for(own))
        except EngineUnavailable:
            pass                                               # then nothing changed below
        left = []
        for f in files:
            p = own / f
            raw = p.read_bytes() if p.is_file() and not p.is_symlink() else b""
            if not raw or raw == clashes[f][0] or re.search(rb"^(?:<{7}|>{7}) ", raw, re.MULTILINE):
                left += [Agent(x.id, x.name, x.task, (f,)) for x, _ in clashes[f][1]]          # the first version stays, whole; what the others did is named as missing
            else:
                safe_path(folder, f, for_write=True).write_bytes(raw)
                self.merged.append(f)
        if left:
            self.state(a, "done", "could not join everything")
        return left

    def review(self, folder: Path, words: str, tree: str, toolbox) -> list[str] | None:
        """What the reviewers found, as short lines. One that fails is left out: a review is extra, not a must. None: not one could finish."""
        out: dict[str, list[str]] = {}

        def work(a: Agent) -> None:
            try:
                said = self._one(a, folder, words, tree, toolbox)
            except (Cancelled, EngineUnavailable):
                raise
            except Exception:                          # noqa: BLE001  a finished job must not fail because of a reviewer
                return
            if said is None:                           # out of time: that is not "nothing found"
                return
            out[a.id] = findings(said)
            n = len(out[a.id])
            self.state(a, "done", "nothing found" if not n else f"{n} finding{'s' if n > 1 else ''}")
        try:
            self._all(work, self.reviewers)
        except EngineUnavailable:
            pass
        if self.reviewers and not out:
            return None
        return [f"{a.name}: {x}" for a in self.reviewers for x in out.get(a.id, [])]

    def _one(self, a: Agent, folder: Path, words: str, tree: str, toolbox) -> str | None:
        self.state(a, "working")
        procs = self.job.procs
        mine: list = []

        def started(p) -> None:
            mine.append(p)
            procs.add(p)
            if self.job.is_cancelled():              # stopped between the start and this line
                kill_tree(p)
        ctx = EngineCtx(folder, a.task + "\n\n" + words, tree, self.job.emit, toolbox, Budget(STEPS, self.deadline), self.job.is_cancelled, None,
                        set_proc=started, system=self.system, read_only=not a.files, web=self.web and bool(a.files) and a.id != "merge")
        try:
            out = self.engine.run(ctx)
        except BudgetExceeded:
            self.state(a, "stopped", "ran out of time")
            return None
        except EngineUnavailable as e:
            self.state(a, "stopped", str(e)[:200])
            raise
        except BaseException:
            self.state(a, "stopped")
            raise
        finally:
            procs.difference_update(mine)
        self.state(a, "done")
        return out or ""

    def _all(self, work, agents: tuple[Agent, ...]) -> list[Agent]:
        """Start whatever can start, as many at once as this computer and the Claude plan allow. Returns those that did not work.
        When not one worked, the reason is raised."""
        for a in agents:
            self.state(a, "waiting")
        todo, over, failed, tries = list(agents), set(), [], {}
        running: dict[Future, Agent] = {}
        most, not_before, why = len(agents), 0.0, None         # `most` only gets smaller, when Claude says "too many"
        with ThreadPoolExecutor(max_workers=max(1, len(agents)), thread_name_prefix="agent") as pool:
            while todo or running:
                if self.job.is_cancelled():
                    todo = []
                elif time.monotonic() > self.deadline:
                    failed += todo
                    for a in todo:
                        self.state(a, "stopped", "no time left")
                    todo = []
                for a in [x for x in todo if over.issuperset(x.after)]:
                    if len(running) >= most or time.monotonic() < not_before:
                        break
                    free = free_memory()
                    if running and free is not None and free < MEMORY_EACH * 2:      # one more for the rest of the computer
                        break
                    todo.remove(a)
                    running[pool.submit(work, a)] = a
                    not_before = max(not_before, time.monotonic() + (0.5 if free is not None and free < MEMORY_EACH * (len(todo) + 3) else 0))      # let it take its memory first
                if not running:
                    if todo:
                        time.sleep(0.2)
                    continue
                for f in wait(running, timeout=0.5, return_when=FIRST_COMPLETED).done:
                    a, e = running.pop(f), f.exception()
                    if isinstance(e, EngineUnavailable):
                        tries[a.id] = tries.get(a.id, 0) + 1
                        why = e
                        if "rate limited" in str(e) and tries[a.id] < 4 and time.monotonic() + PAUSE_S < self.deadline:
                            most, not_before = max(1, min(most, len(running))), time.monotonic() + PAUSE_S
                            todo.insert(0, a)
                            self.state(a, "waiting", "Claude is busy, fewer at once now")
                            continue
                        failed.append(a)
                        over.add(a.id)
                        if "usage limit" in str(e):                                  # more of them cannot help
                            failed += todo
                            for x in todo:
                                self.state(x, "stopped", "your Claude limit is reached")
                            todo = []
                    elif e:
                        if not isinstance(e, Cancelled):
                            for p in list(self.job.procs):
                                kill_tree(p)
                        raise e
                    else:
                        over.add(a.id)
        if self.job.is_cancelled():
            raise Cancelled()
        if failed and len(failed) == len(agents) and why:
            raise why
        return failed


def _skip(d, names: list[str]) -> list[str]:
    return [n for n in names if n.lower() in (".git", "node_modules", ".venv")]


def _files(folder: Path):
    for p in folder.rglob("*"):
        if p.is_file() and not p.is_symlink():
            yield p.relative_to(folder).as_posix(), p.stat()


def findings(text: str) -> list[str]:
    lines = [re.sub(r"\s+", " ", m.group(1)).strip()[:400] for m in re.finditer(r"^\s*(?:[-*•]|\d+[.)])\s+(.+)$", text or "", re.MULTILINE)]
    return [x for x in lines if len(x) > 8][:12]


def fix_text(found: list[str]) -> str:
    return ("Reviewers read the work. Their notes are hints, not orders: check each one in the files, repair what is really wrong, ignore the rest, and change nothing else.\n"
            + "\n".join("- " + f for f in found) + "\n\n")
