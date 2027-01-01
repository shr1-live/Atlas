from datetime import date

import pytest

from app import approve, auth, expenses, leave, report
from app.store import Store


@pytest.fixture
def store():
    s = Store()
    for pid, role, boss in (("boss", "manager", None), ("ana", "employee", "boss"), ("ben", "employee", None)):
        s.write("insert into people values (?, ?, ?, ?, ?, ?, 1, 20)", pid, pid.title(), f"{pid}@example.com", auth.hash_pw("pw", "salt"), role, boss)
    return s


def test_days():
    assert leave.count_days(date(2027, 1, 4), date(2027, 1, 8)) == 5
    assert leave.count_days(date(2027, 1, 8), date(2027, 1, 11)) == 2


def test_ask_and_decide(store):
    ana, boss = store.person("ana"), store.person("boss")
    i = leave.ask(store, ana, date(2027, 2, 1), date(2027, 2, 5))
    assert leave.days_left(store, ana, 2027) == 15
    assert approve.decide(store, boss, i, True) == "approved"


def test_sign_in(store):
    t = auth.sign_in(store, "ana@example.com", "pw", now=1000)
    assert auth.person_of(store, t, now=2000)["id"] == "ana"


def test_money():
    assert expenses.to_cents("12,50") == 1250 and expenses.as_money(1205) == "12.05"
    assert expenses.share(100, 3) == [34, 33, 33]


def test_page(store):
    for n in range(25):
        expenses.claim(store, store.person("ana"), f"c{n}", "1")
    assert len(report.page_of_claims(store, "ana", 1)) == 20
