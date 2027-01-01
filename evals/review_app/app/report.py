"""Lists and the file for Excel."""
import csv
import io

from .expenses import as_money
from .leave import days_left

PAGE = 20
_kept = {}


def page_of_claims(store, person_id, page=1):
    """One page, the newest first. Pages start at 1."""
    page = max(1, page)
    return store.rows("select * from claims where person = ? order by id desc limit ? offset ?", person_id, PAGE, (page - 1) * PAGE)


def safe(cell):
    """Excel runs a cell that starts with one of these. A quote in front makes it text."""
    cell = str(cell)
    return "'" + cell if cell[:1] in ("=", "+", "-", "@", "\t") else cell


def claims_csv(store, person_id):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["for", "amount", "status"])
    for c in store.rows("select * from claims where person = ? order by id", person_id):
        w.writerow([safe(c["words"]), as_money(c["cents"]), c["status"]])
    return out.getvalue()


def team_overview(store, boss, year):
    """Name and days left of each active person of the team."""
    team = store.rows("select * from people where manager = ? and active = 1 order by name", boss["id"])
    return [{"name": p["name"], "left": days_left(store, p, year)} for p in team]


def year_total(store, person_id, year):
    """The leave days of a finished year do not change any more, so they are kept."""
    key = (person_id, year)
    if key not in _kept:
        _kept[key] = store.row("select coalesce(sum(days), 0) as n from leave where person = ? and status = 'approved' and substr(first, 1, 4) = ?", person_id, str(year))["n"]
    return _kept[key]
