"""Team tasks and notices: who sees a task, who may change it, who hears of it. Through the real routes, without any model."""
import io
import json
import re
from datetime import timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError

import pytest
from atlas_ai.service import rows as rows_module
from atlas_ai.service.errors import ApiError
from atlas_ai.service.people import CorePeople, FakePeople
from atlas_ai.service.rows import TABLES, MemoryRows, now
from test_service_support import make_env

PEOPLE = {"u-eng": ("Eva", True, "u-mgr"), "u-hr": ("Hana", True, None), "u-mgr": ("Max", True, None), "u-admin": ("Ada", True, None), "u-off": ("Olaf", False, None)}


@pytest.fixture
def t():
    return make_env(seed=False, people=FakePeople(PEOPLE))


def add(t, by="u-hr", to="u-eng", code=201, **more):
    r = t.client.post("/v1/team/tasks", json={"title": "Send the report", "assignee": to, **more}, headers=t.h(by))
    assert r.status_code == code, r.text
    return r.json()


def change(t, task, by, code=200, **more):
    r = t.client.patch(f"/v1/team/tasks/{task['id']}", json={"rev": task["rev"], **more}, headers=t.h(by))
    assert r.status_code == code, r.text
    return r.json()


def listed(t, who):
    return [x["title"] for x in t.client.get("/v1/team/tasks", headers=t.h(who)).json()]


def notices(t, who):
    return t.client.get("/v1/notices", headers=t.h(who)).json()


def test_a_colleague_gets_the_task_and_a_notice(t):
    task = add(t, due="2026-03-04", details="With the numbers\nof March")
    assert task["status"] == "todo" and task["due"] == "2026-03-04" and task["created_by"] == "u-hr" and task["details"] == "With the numbers\nof March"
    assert listed(t, "u-eng") == listed(t, "u-hr") == ["Send the report"]
    got = notices(t, "u-eng")
    assert got["unseen"] == 1 and got["items"][0]["words"] == "Hana gave you a task: Send the report" and got["items"][0]["link"] == f"/team/{task['id']}"
    assert notices(t, "u-hr")["items"] == []


def test_a_task_for_oneself_makes_no_notice(t):
    add(t, by="u-eng", to="u-eng")
    assert notices(t, "u-eng")["items"] == []


def test_who_sees_a_task(t):
    task = add(t)
    assert listed(t, "u-mgr") == ["Send the report"]           # Eva reports to Max
    assert listed(t, "u-admin") == ["Send the report"]
    other = add(t, by="u-admin", to="u-hr", title="Only for Hana")
    assert listed(t, "u-eng") == ["Send the report"] and listed(t, "u-mgr") == ["Send the report"]
    for call in (t.client.get, t.client.delete):
        assert call(f"/v1/team/tasks/{other['id']}", headers=t.h("u-eng")).status_code == 404
    change(t, other, "u-eng", 404, status="done")
    assert t.client.post(f"/v1/team/tasks/{other['id']}/comments", json={"text": "hello"}, headers=t.h("u-eng")).status_code == 404
    assert t.client.get("/v1/team/tasks/nonsense", headers=t.h("u-eng")).status_code == 404
    assert t.client.get(f"/v1/team/tasks/{task['id']}").status_code == 401


def test_the_manager_of_the_giver_sees_nothing(t):
    add(t, by="u-eng", to="u-hr", title="From Eva to Hana")           # Max is Eva's manager, not Hana's
    assert listed(t, "u-hr") == ["From Eva to Hana"] and listed(t, "u-mgr") == []


def test_the_person_who_has_it_changes_only_how_far_it_is(t):
    task = add(t)
    change(t, task, "u-eng", 403, title="Something easier")
    change(t, task, "u-eng", 403, due="2030-01-01", status="done")
    done = change(t, task, "u-eng", status="done")
    assert done["status"] == "done" and done["done_at"] and done["rev"] == 2
    assert notices(t, "u-hr")["items"][0]["words"] == "Eva finished: Send the report"
    assert change(t, done, "u-eng", status="doing")["done_at"] is None


def test_a_manager_reads_but_does_not_change(t):
    task = add(t)
    change(t, task, "u-mgr", 403, status="done")
    assert t.client.delete(f"/v1/team/tasks/{task['id']}", headers=t.h("u-mgr")).status_code == 403
    assert t.client.delete(f"/v1/team/tasks/{task['id']}", headers=t.h("u-eng")).status_code == 403


def test_giving_it_to_somebody_else_tells_both(t):
    task = add(t)
    new = change(t, task, "u-hr", assignee="u-admin", due="2026-05-01")
    assert new["assignee"] == "u-admin" and listed(t, "u-eng") == []
    assert "gave your task to somebody else" in notices(t, "u-eng")["items"][0]["words"]
    assert notices(t, "u-eng")["items"][0]["link"] == "/team"            # the task itself is not theirs to open any more
    assert len(notices(t, "u-admin")["items"]) == 1


@pytest.mark.parametrize("who", ["u-off", "u-nobody", ""])
def test_only_a_colleague_with_an_account_can_get_a_task(t, who):
    r = t.client.post("/v1/team/tasks", json={"title": "x", "assignee": who}, headers=t.h("u-hr"))
    assert r.status_code == 422
    task = add(t)
    change(t, task, "u-hr", 422, assignee=who)


def test_two_people_cannot_overwrite_each_other(t):
    task = add(t)
    change(t, task, "u-hr", title="New words")
    change(t, task, "u-eng", 409, status="done")
    assert t.client.get(f"/v1/team/tasks/{task['id']}", headers=t.h("u-eng")).json()["status"] == "todo"


def test_a_change_that_changes_nothing_says_nothing(t):
    task = add(t)
    assert change(t, task, "u-eng", status="todo")["rev"] == 1
    assert notices(t, "u-hr")["items"] == []


@pytest.mark.parametrize("body", [{"title": "   "}, {"title": "x" * 201}, {"due": "1999-01-01"}, {"due": "soon"}, {"created_by": "u-admin"}, {"details": "x" * 2001}])
def test_wrong_input_is_refused(t, body):
    add(t, code=422, **body)


def test_comments_and_history(t):
    task = add(t)
    r = t.client.post(f"/v1/team/tasks/{task['id']}/comments", json={"text": "Which\nmonth?"}, headers=t.h("u-eng"))
    assert r.status_code == 201
    change(t, task, "u-hr", due="2026-04-01")
    got = t.client.get(f"/v1/team/tasks/{task['id']}", headers=t.h("u-hr")).json()["history"]
    assert [(h["by_user"], h["what"], h["note"]) for h in got] == [("u-hr", "created", ""), ("u-eng", "comment", "Which\nmonth?"), ("u-hr", "due", "2026-04-01")]
    assert notices(t, "u-hr")["items"][0]["words"] == 'Eva wrote on "Send the report": Which month?'
    assert t.client.post(f"/v1/team/tasks/{task['id']}/comments", json={"text": " \n "}, headers=t.h("u-eng")).status_code == 422


def test_deleting_tells_the_person_who_had_it(t):
    task = add(t)
    assert t.client.delete(f"/v1/team/tasks/{task['id']}", headers=t.h("u-hr")).status_code == 204
    assert listed(t, "u-eng") == [] and "deleted a task you had" in notices(t, "u-eng")["items"][0]["words"]


def test_an_old_finished_task_leaves_the_list(t):
    task = add(t)
    change(t, task, "u-eng", status="done")
    assert listed(t, "u-eng") == ["Send the report"]
    t.svc.rows.change("team_tasks", t.svc.settings.org_id, task["id"], {"done_at": now() - timedelta(days=31)})
    assert listed(t, "u-eng") == []


def test_a_list_has_an_end(t, monkeypatch):
    monkeypatch.setattr("atlas_ai.service.team.MAX_OPEN", 2)
    add(t), add(t)
    assert add(t, code=409)["error"]["code"] == "tasks_full"


def test_notices_are_private_and_can_be_marked(t):
    add(t), add(t, title="Second")
    items = notices(t, "u-eng")["items"]
    assert [n["words"][-6:] for n in items] == ["Second", "report"]
    seen = lambda who, body: t.client.post("/v1/notices/seen", json=body, headers=t.h(who)).status_code  # noqa: E731
    assert seen("u-hr", {"ids": [items[0]["id"]]}) == 204 and notices(t, "u-eng")["unseen"] == 2      # somebody else's
    assert seen("u-eng", {"ids": [items[0]["id"]]}) == 204 and notices(t, "u-eng")["unseen"] == 1
    assert seen("u-eng", {}) == 204 and notices(t, "u-eng")["unseen"] == 0


def test_people_list(t):
    got = {p["id"]: p for p in t.client.get("/v1/people", headers=t.h("u-mgr")).json()}
    assert got["u-eng"] == {"id": "u-eng", "name": "Eva", "active": True, "reports_to_me": True}
    assert got["u-off"]["active"] is False and got["u-hr"]["reports_to_me"] is False
    assert t.client.get("/v1/people").status_code == 401


# ---------- the list of colleagues from Core ----------
class Opener:
    def __init__(self, reply):
        self.reply, self.asked = reply, []

    def open(self, req, timeout):
        self.asked.append((req.full_url, req.get_header("Authorization")))
        if isinstance(self.reply, Exception):
            raise self.reply
        return io.BytesIO(json.dumps(self.reply).encode())


def test_core_is_asked_with_the_callers_own_token_and_once():
    o = Opener([{"id": "a", "name": "Asha", "active": True, "reports_to_me": False}])
    core = CorePeople("https://core.example.com/api/v1", opener=o)
    assert core.of("a", "tok")["a"].name == "Asha" and core.of("a", "tok")
    assert o.asked == [("https://core.example.com/api/v1/people", "Bearer tok")]
    core.of("b", "other")
    assert len(o.asked) == 2


@pytest.mark.parametrize("reply", [URLError("down"), HTTPError("u", 404, "no", {}, None), TimeoutError(), {"items": []}, [{"id": "a"}], [{"id": "a", "name": "A", "active": "yes", "reports_to_me": False}]])
def test_when_core_does_not_answer_nobody_is_guessed(reply):
    with pytest.raises(ApiError) as e:
        CorePeople("https://core.example.com/api/v1", opener=Opener(reply)).of("a", "tok")
    assert e.value.status == 503


def test_core_needs_https():
    with pytest.raises(ValueError):
        CorePeople("http://core.example.com/api/v1")


# ---------- the storage ----------
SQL = (Path(rows_module.__file__).with_name("sql") / "012_team_quality.sql").read_text("utf-8")


@pytest.mark.parametrize("table", TABLES)
def test_the_columns_in_the_code_are_the_columns_in_the_database(table):
    body = re.search(rf"create table if not exists ai\.{table} \((.*?)\n\);", SQL, re.DOTALL).group(1)
    assert tuple(re.findall(r"^  ([a-z_]+) +(?:uuid|text|integer|date|bool|boolean|jsonb|timestamptz|bigint)\b", body, re.MULTILINE)) == TABLES[table]
    assert f"'{table}'" in SQL.split("foreach t in array")[1]            # row level security and the rights of the service role


def test_old_rights_are_taken_away_before_new_ones_are_given():
    """Found on the live database: the default rights of the schema let the service change its own history."""
    assert 0 < SQL.index("'revoke all on ai.%I from atlas_ai'") < SQL.index("'grant select, insert%s on ai.%I to atlas_ai'")


def test_together_is_all_or_nothing():
    r = MemoryRows()
    with pytest.raises(RuntimeError), r.together():
        r.add("notices", {"org_id": "o", "user_id": "u", "words": "x", "link": "/team"})
        raise RuntimeError
    assert r.find("notices", "o") == []


def test_a_wrong_column_is_an_error_not_sql():
    r = MemoryRows()
    with pytest.raises(ValueError):
        r.find("notices", "o", **{"seen = true or 1": 1})
    with pytest.raises(ValueError):
        r.change("notices", "o", "x", {"seen = true, user_id": "u"})
