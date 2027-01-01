"""Asking for leave."""
from datetime import date, timedelta


class Wrong(Exception):
    """A plain sentence for the person."""


def count_days(first, last):
    """Weekdays from first to last, both included."""
    days, day = 0, first
    while day <= last:
        if day.weekday() < 5:
            days += 1
        day += timedelta(days=1)
    return days


def days_left(store, person, year):
    """The days of the year minus every request that is approved or still waits."""
    used = store.row(
        "select coalesce(sum(days), 0) as n from leave where person = ? and status in ('waiting', 'approved') and substr(first, 1, 4) = ?",
        person["id"], str(year))
    return person["days_per_year"] - used["n"]


def overlaps(store, person_id, first, last):
    return store.row("select id from leave where person = ? and status in ('waiting', 'approved') and first <= ? and last >= ?",
                     person_id, last.isoformat(), first.isoformat()) is not None


def ask(store, person, first, last):
    """A new request. Gives its id."""
    if last < first:
        raise Wrong("The last day is before the first day.")
    if first.year != last.year:
        raise Wrong("Send one request for each year.")
    days = count_days(first, last)
    if days == 0:
        raise Wrong("There is no working day in this time.")
    if overlaps(store, person["id"], first, last):
        raise Wrong("You have a request for these days already.")
    if days > days_left(store, person, first.year):
        raise Wrong("You do not have so many days left.")
    return store.write("insert into leave (person, first, last, days, status) values (?, ?, ?, ?, 'waiting')",
                       person["id"], first.isoformat(), last.isoformat(), days)


def cancel(store, person, leave_id, today=None):
    """Only the own request, and only before it starts. The days come back, because only waiting and approved ones are counted."""
    r = store.row("select * from leave where id = ?", leave_id)
    if r is None or r["person"] != person["id"]:
        raise Wrong("This request was not found.")
    if r["status"] not in ("waiting", "approved"):
        raise Wrong("This request is finished already.")
    if date.fromisoformat(r["first"]) <= (today or date.today()):
        raise Wrong("This leave has started already.")
    store.write("update leave set status = 'cancelled' where id = ?", leave_id)
