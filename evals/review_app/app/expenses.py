"""Expense claims. Money is a whole number of cents."""
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from .leave import Wrong

MOST_CENTS = 500_000


def to_cents(text):
    """"12.50" -> 1250. Half a cent is rounded up."""
    try:
        cents = int((Decimal(text.strip().replace(",", ".")) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    except (InvalidOperation, ValueError, OverflowError):
        raise Wrong("Write the amount like 12.50.") from None
    if not 0 < cents <= MOST_CENTS:
        raise Wrong("The amount must be between 0.01 and 5000.00.")
    return cents


def claim(store, person, words, amount):
    words = words.strip()
    if not words:
        raise Wrong("Write what it was for.")
    return store.write("insert into claims (person, words, cents, status) values (?, ?, ?, 'waiting')", person["id"], words[:200], to_cents(amount))


def total(store, person_id, status="approved"):
    return store.row("select coalesce(sum(cents), 0) as n from claims where person = ? and status = ?", person_id, status)["n"]


def share(cents, people):
    """Split an amount over people. The first ones get the cents that are left over, so that the sum stays the same."""
    each, rest = divmod(cents, people)
    return [each + 1] * rest + [each] * (people - rest)


def as_money(cents):
    return f"{cents // 100}.{cents % 100:02d}"
