"""Cost: the small model only for clearly small tasks, honest estimates, and a limit that holds."""
import json
import time

import pytest

from atlas_fixer import budget
from atlas_fixer.budget import Budget, BudgetError, is_small


@pytest.mark.parametrize("task,small", [("Fix the typo in the readme", True), ("Change the colour of the title", True), ("Rename the label Save to Keep", True), ("Fix the login text", False), ("Refactor the docs service", False),
                                        ("Add a filter to the sales page", False), ("Fix the typo on all pages", False), ("typo " * 200, False), ("The total is wrong", False)])
def test_small_only_when_it_clearly_is(task, small):
    assert is_small(task) is small


def test_limit_and_left(tmp_path):
    b = Budget(tmp_path)
    assert b.left() is None and not b.over() and b.route is True
    b.set(2, True)
    b.add("j1", "code", "opus", 1000, 200, 1.5, 30)
    assert b.left() == 0.5 and not b.over()
    b.add("j1", "code", "opus", 1000, 200, 0.5, 30)
    assert b.over() and Budget(tmp_path).over()
    b.set(None, False)
    assert not b.over() and b.route is False


@pytest.mark.parametrize("limit,route", [(0, True), (-1, True), ("5", True), (True, True), (5000, True), (1, "x")])
def test_odd_limits_are_refused(tmp_path, limit, route):
    with pytest.raises(BudgetError):
        Budget(tmp_path).set(limit, route)


def test_no_guess_without_experience_then_the_middle_one(tmp_path):
    b = Budget(tmp_path)
    assert b.guess("code") is None
    for n, c in enumerate((0.1, 9, 0.3)):
        b.add(f"j{n}", "code", "opus", 100, 0, c, 10)
        b.add(f"j{n}", "code", "opus", 100, 0, 0, 10)
    assert b.guess("code") == {"jobs": 3, "tokens": 200, "cost": 0.3, "s": 20}


def test_view_and_old_rows_go(tmp_path):
    b = Budget(tmp_path)
    b.file.write_text(json.dumps({"rows": [{"at": time.time() - 100 * 86400, "job": "a", "kind": "code", "model": "m", "in": 1, "out": 1, "cost": 1, "s": 1}]}))
    b.add("j", "build", "sonnet", 10, 5, None, 3)
    v = b.view()
    assert v["today"]["tokens"] == 15 and v["today"]["jobs"] == 1 and len(v["days"]) == 14 and v["models"][0]["model"] == "sonnet" and len(b._read()["rows"]) == 1


def test_a_reached_limit_stops_new_work(make_api):
    api = make_api()
    assert api.call("POST", "/v1/budget", {"limit": 1, "route": True})[0] == 200
    api.srv.manager.budget.add("x", "code", "opus", 1, 1, 1.2, 1)
    st, body, _ = api.call("POST", "/v1/jobs", {"task": "x", "repo": "https://github.com/acme/demo", "trust_repo": True})
    assert st == 402 and "limit for today" in body["error"]["message"]
    assert api.call("GET", "/v1/budget")[1]["today"]["cost"] == 1.2 and api.call("POST", "/v1/budget", {"limit": "x"})[0] == 400


def test_a_damaged_file_never_means_no_limit(tmp_path):
    b = Budget(tmp_path)
    b.set(2, True)
    raw = b.file.read_text()
    b.file.write_text("{oh")
    assert b.over()
    b.add("j", "code", "opus", 1, 1, 1, 1)
    assert b.file.read_text() == "{oh"
    with pytest.raises(BudgetError):
        b.view()
    (tmp_path / "good").mkdir()
    (tmp_path / "good" / budget.FILE).write_text(raw)
    assert b.view()["limit"] == 2 and not b.over()
