"""The routes: name -> function(store, token, data). Each one gives (status, body)."""
from datetime import date

from . import approve, auth, expenses, leave, report


def public(p):
    """What colleagues may see of a person."""
    return {"id": p["id"], "name": p["name"]}


def me(store, token, data):
    p = auth.person_of(store, token)
    return {**public(p), "role": p["role"], "left": leave.days_left(store, p, date.today().year)}


def people(store, token, data):
    auth.person_of(store, token)
    return [public(p) for p in store.find_people(data.get("words", ""))]


def ask_leave(store, token, data):
    p = auth.person_of(store, token)
    return {"id": leave.ask(store, p, date.fromisoformat(data["first"]), date.fromisoformat(data["last"]))}


def cancel_leave(store, token, data):
    leave.cancel(store, auth.person_of(store, token), int(data["id"]))
    return {}


def waiting(store, token, data):
    return approve.waiting_for(store, auth.person_of(store, token))


def decide(store, token, data):
    return {"status": approve.decide(store, auth.person_of(store, token), int(data["id"]), data["yes"] is True)}


def claim(store, token, data):
    return {"id": expenses.claim(store, auth.person_of(store, token), data["words"], data["amount"])}


def claims(store, token, data):
    return report.page_of_claims(store, auth.person_of(store, token)["id"], int(data.get("page", 1)))


def claims_file(store, token, data):
    return report.claims_csv(store, auth.person_of(store, token)["id"])


def team(store, token, data):
    p = auth.person_of(store, token)
    if p["role"] not in ("manager", "admin"):
        raise auth.Refused("Only for managers.")
    return report.team_overview(store, p, int(data.get("year") or date.today().year))


ROUTES = {f.__name__: f for f in (me, people, ask_leave, cancel_leave, waiting, decide, claim, claims, claims_file, team)}


def handle(store, route, token, data):
    try:
        return 200, ROUTES[route](store, token, data)
    except auth.Refused as e:
        return 403, {"error": str(e)}
    except leave.Wrong as e:
        return 422, {"error": str(e)}
    except (KeyError, ValueError, TypeError):
        return 400, {"error": "Something in the request is missing or wrong."}
