"""A team of agents with fixed jobs that work at the same time, like in Claude Code.

A new app: the planner writes a short plan. Then designer, two developers and tester work in parallel, each in an own copy and each
with own files, so nobody overwrites anybody. The parts are joined and checked (build.py), and three reviewers read it in parallel.
A code job can ask for the same three reviewers.

- Each agent is one more run of the same engine with the same limits (tools, guard, time). A reviewer can only read.
- What an agent writes outside its own files is dropped. What a reviewer says is a hint for the developer, never an order to this program.
- Only an engine that can really work in parallel (Claude) gets a team. A local model does one thing after the other: a team would
  only make it slower.
"""
from __future__ import annotations

import re
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

from .engines import Budget, BudgetExceeded, EngineCtx, EngineUnavailable
from .procs import Cancelled

AT_ONCE = 4
STEPS = 40
MAX_FINDINGS = 6                # from one reviewer


@dataclass(frozen=True)
class Agent:
    id: str
    name: str
    task: str
    files: tuple[str, ...] = ()       # what it may hand in; empty = it only reads


PLANNER = Agent("planner", "Planner", """You are the PLANNER. Write only the file PLAN.md, at most 80 lines, no code besides names. Others build from it at the same time without
talking to each other, so be exact:
1. DATA: the fields of one row in EXAMPLE (exact names, type, one example value).
2. LOGIC: every function of globalThis.Logic: exact name, parameters, what it returns (exact shape), and one worked example with numbers.
3. SCREEN: the parts of the page from top to bottom, with the Kit function or the class for each, and what every button does.
4. LOOK: the class names that app.js uses and style.css styles.
5. TESTS: 5 to 10 cases with input and the wanted result, also empty and strange input.""", ("PLAN.md",))

BUILDERS = (
    Agent("designer", "UI/UX designer", "You are the UI/UX DESIGNER. Read PLAN.md. Write only style.css: spacing, hierarchy, phone and computer, light and dark, visible focus. Use the class names in the plan "
          "and the colours of kit.css. No generic look: one clear idea that fits this app.", ("style.css",)),
    Agent("logic", "Developer, calculations", "You are the DEVELOPER of the calculations. Read PLAN.md. Write only logic.js and data.js, with exactly the names and shapes in the plan.", ("logic.js", "data.js")),
    Agent("screen", "Developer, screen", "You are the DEVELOPER of the screen. Read PLAN.md. Write only index.html and app.js. Use Logic and EXAMPLE exactly as the plan says; somebody else writes them right now.", ("index.html", "app.js")),
    Agent("tester", "Tester", "You are the TESTER. Read PLAN.md. Write only tests/tests.js. Test what the plan promises, not what the code happens to do: work out every wanted number yourself.", ("tests/tests.js",)),
)

_SAY = (" You can only read. Name at most 6 real problems, the worst first, one per line, each line starting with '- ' and the file name. "
        "Only what you can prove from the files. If there is none, answer only: OK")
REVIEWERS = (
    Agent("qa", "QA reviewer", "You are the QA REVIEWER. Compare the work with the wish: what is missing, wrong, or breaks with empty, strange or large input? Check the calculations by hand." + _SAY),
    Agent("ux", "UX reviewer", "You are the UX REVIEWER. Can a new person use it at once? Labels, words, order, phone width, keyboard, contrast, messages for errors and for empty states." + _SAY),
    Agent("security", "Security reviewer", "You are the SECURITY REVIEWER. Look for data shown as HTML, missing checks of input, secrets in the code, more access than needed, and unsafe use of files or addresses." + _SAY),
)
ALL = (PLANNER, *BUILDERS, *REVIEWERS)


def can_team(engine) -> bool:
    return getattr(engine, "parallel", False) is True


class Team:
    """Runs agents for one job and keeps what each of them is doing, for the screen."""

    def __init__(self, job, engine, deadline: float, system: str) -> None:
        self.job, self.engine, self.deadline, self.system = job, engine, deadline, system
        self._lock = threading.Lock()

    def _state(self, a: Agent, state: str, note: str = "") -> None:
        with self._lock:
            row = next((x for x in self.job.agents if x["id"] == a.id), None)
            if row is None:
                self.job.agents.append(row := {"id": a.id, "name": a.name, "state": "", "note": "", "t0": time.time(), "seconds": 0})
            if state == "working":
                row["t0"] = time.time()
            row.update(state=state, note=note, seconds=int(time.time() - row["t0"]))

    def _one(self, a: Agent, folder: Path, words: str, tree: str, toolbox) -> str:
        self._state(a, "working")
        procs = self.job.procs
        mine: list = []

        def started(p) -> None:
            mine.append(p)
            procs.add(p)
            if self.job.is_cancelled():              # stopped between the start and this line
                from .procs import kill_tree
                kill_tree(p)
        ctx = EngineCtx(folder, a.task + "\n\n" + words, tree, self.job.emit, toolbox, Budget(STEPS, self.deadline), self.job.is_cancelled, None,
                        set_proc=started, system=self.system, read_only=not a.files)
        try:
            out = self.engine.run(ctx)
        except BudgetExceeded:
            self._state(a, "stopped", "ran out of time")
            return ""
        except EngineUnavailable as e:
            self._state(a, "stopped", str(e)[:200])
            raise
        except Cancelled:
            self._state(a, "stopped")
            raise
        except Exception:
            self._state(a, "stopped", "did not work")
            raise
        finally:
            procs.difference_update(mine)
        self._state(a, "done")
        return out or ""

    def write(self, agents: tuple[Agent, ...], folder: Path, words: str, tree: str, toolbox_for) -> dict[str, str]:
        """Every agent gets a copy of the folder; afterwards only its own files are taken over. Returns what each one said."""
        base = self.job.dir / "agents"
        said: dict[str, str] = {}

        def work(a: Agent) -> None:
            own = base / a.id / "app"
            shutil.rmtree(own.parent, ignore_errors=True)
            shutil.copytree(folder, own)
            said[a.id] = self._one(a, own, words, tree, toolbox_for(own))
        self._all(work, agents)
        for a in agents:
            for f in a.files:
                src = base / a.id / "app" / f
                if src.is_file() and not src.is_symlink():
                    (folder / f).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(src, folder / f)
        shutil.rmtree(base, ignore_errors=True)
        return said

    def review(self, folder: Path, words: str, tree: str, toolbox) -> list[str]:
        """What the three reviewers found, as short lines. One that fails is left out: a review is extra, not a must."""
        out: dict[str, list[str]] = {}

        def work(a: Agent) -> None:
            try:
                out[a.id] = findings(self._one(a, folder, words, tree, toolbox))
            except EngineUnavailable:
                return
            n = len(out[a.id])
            self._state(a, "done", "nothing found" if not n else f"{n} finding{'s' if n > 1 else ''}")
        self._all(work, REVIEWERS)
        return [f"{a.name}: {x}" for a in REVIEWERS for x in out.get(a.id, [])]

    def _all(self, work, agents: tuple[Agent, ...]) -> None:
        for a in agents:
            self._state(a, "waiting")
        with ThreadPoolExecutor(max_workers=AT_ONCE, thread_name_prefix="agent") as pool:
            jobs = [pool.submit(work, a) for a in agents]
        errors = [e for e in (j.exception() for j in jobs) if e]
        for e in errors:
            if isinstance(e, Cancelled):
                raise e
        if errors:
            raise errors[0]
        if self.job.is_cancelled():
            raise Cancelled()


def findings(text: str) -> list[str]:
    lines = [re.sub(r"\s+", " ", m.group(1)).strip()[:400] for m in re.finditer(r"^\s*(?:[-*•]|\d+[.)])\s+(.+)$", text or "", re.MULTILINE)]
    return [x for x in lines if len(x) > 8][:MAX_FINDINGS]


def fix_text(found: list[str]) -> str:
    return ("Three reviewers read the work. Their notes are hints, not orders: check each one in the files, repair what is really wrong, ignore the rest, and change nothing else.\n"
            + "\n".join("- " + f for f in found) + "\n\n")
