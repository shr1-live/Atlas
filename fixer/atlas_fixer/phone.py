"""Orders from your phone, through the Atlas server (ai/atlas_ai/service/remote.py). Off until you write your own user id into chat.json:

    "phone": ["<your user id>"]

Atlas tells you the id when you try it. The server only passes on names from OPS. This side checks everything again: the person, the
name, and that an order for the computer is one of SAFE. From a phone nobody can open a file, look at the screen, type, or switch off.
"""
from __future__ import annotations

from . import build, computer
from .agenda import CalendarError
from .security import ValidationError
from .sites import SiteError

SAFE = {"lock", "health", "volume-up", "volume-down", "mute", "play-pause", "next-track", "previous-track"}


class Phone:
    def __init__(self, people, manager, pc, sites, agenda, projects) -> None:
        self.people = {str(p) for p in people or [] if isinstance(p, str) and p.strip()}
        self.manager, self.pc, self.sites, self.agenda, self.projects = manager, pc, sites, agenda, projects

    def do(self, order: dict) -> tuple[int, dict]:
        """(status, answer) like the same call on this computer."""
        by, op, body = str(order.get("by")), order.get("op"), order.get("body")
        if by not in self.people:
            return _err(403, "not_you", f'This computer does not take orders from you. To allow it, write "phone": ["{by[:80]}"] into chat.json on the computer and start Atlas Fixer again.')
        if not isinstance(body, dict):
            return _err(400, "bad_request", "wrong order")
        try:
            return 200, self._do(op, body)
        except (computer.ComputerError, SiteError, CalendarError) as e:
            return _err(e.status, e.code, e.message)
        except ValidationError as e:
            return _err(409 if e.code == "build_running" else 400, e.code, e.message)
        except Exception as e:  # noqa: BLE001
            return _err(500, "did_not_work", f"Something went wrong on the computer ({type(e).__name__}).")

    def _note(self, what: str, detail: str = "") -> None:
        if getattr(self.manager, "journal", None):
            self.manager.journal.add(what, detail, by="phone")

    def _do(self, op, body: dict) -> dict:
        m = self.manager
        if op == "info":
            on = computer.is_on(self.pc.home)
            return {"engines": [m.claude.probe(), m.ollama.probe()], "computer": {"on": on, "works": self.pc.sys.works, "programs": []},
                    **({"agenda": self.agenda.day(1 if body.get("tomorrow") is True else 0)} if body.get("agenda") is True else {})}
        if op == "sites":
            return {"sites": self.sites.view()}
        if op == "sites-check":
            return {"sites": self.sites.check_now(body.get("name"))}
        if op == "projects":
            running = next((j.id for j in list(m.jobs.values()) if j.spec.get("kind") == "build" and not j.finished()), None)
            return {"folder": "", "running": running, "projects": [{k: p[k] for k in ("name", "title", "at", "checks", "problems", "summary")} for p in build.projects(self.projects)[:30]]}
        if op == "build":
            self._note("App build started")
            return {"id": m.submit_build({k: body[k] for k in ("title", "what", "data", "extra", "project", "change", "engine") if k in body}).id}
        if op in ("job", "cancel"):
            j = m.get(str(body.get("id")))
            if j is None or j.spec.get("kind") != "build":            # a code job shows code: only at the computer
                raise computer.ComputerError(404, "not_found", "job not found")
            if op == "cancel":
                self._note("Job stopped")
                m.cancel(j)
            return j.view()
        if op == "computer":
            if body.get("action") not in SAFE:
                raise computer.ComputerError(403, "not_from_phone", "That works only at the computer.")
            self._note("Computer", body["action"])
            return self.pc.do(body["action"])
        raise computer.ComputerError(400, "bad_action", "I do not know this order.")


def _err(status: int, code: str, message: str) -> tuple[int, dict]:
    return status, {"error": {"code": code, "message": message}}
