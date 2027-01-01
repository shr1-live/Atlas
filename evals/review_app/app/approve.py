"""A manager decides."""
from .auth import Refused
from .leave import Wrong
from .notify import tell


def may_decide(store, boss, person_id):
    """The manager of this person, or an admin. Never about oneself."""
    if boss["id"] == person_id:
        return False
    return boss["role"] == "admin" or store.person(person_id)["manager"] == boss["id"]


def waiting_for(store, boss):
    """The open requests that this person can decide about, the oldest first."""
    found = store.rows("select leave.*, people.name from leave join people on people.id = leave.person where leave.status = 'waiting' order by leave.id")
    return [r for r in found if may_decide(store, boss, r["person"])]


def decide(store, boss, leave_id, yes):
    r = store.row("select * from leave where id = ?", leave_id)
    if r is None:
        raise Wrong("This request was not found.")
    if not may_decide(store, boss, r["person"]):
        raise Refused("Only the manager of this person can decide.")
    if r["status"] != "waiting":
        raise Wrong("Somebody decided about this already.")
    status = "approved" if yes else "refused"
    store.write("update leave set status = ?, decided_by = ? where id = ?", status, boss["id"], leave_id)
    tell(store, r["person"], f"Your leave from {r['first']} was {status}.")
    return status
