"""Follow-up questions, and the briefing."""
import json
from datetime import datetime, timedelta, timezone

import pytest
from atlas_ai.llm import FakeModel
from atlas_ai.service.ask import follow_up
from test_service_support import env, make_env  # noqa: F401

PREV = "How many annual leave days do I get?"


@pytest.mark.parametrize("q", ["and for part-time staff?", "what about sick leave?", "Ok, and in London?", "does it carry over?",
                               "why?", "how long is it?", "And can I use them next year?", "what if I am ill?"])
def test_these_lean_on_the_question_before(q):
    assert follow_up(q, PREV) == f"How many annual leave days do I get? {q}"


@pytest.mark.parametrize("q", ["Is there a dress code?", "Is there parking?", "How long must my password be?", "And what is the dress code?",
                               "What is this document about?", "Summarise it", "I lost my phone", "Compare the travel and laptop policies", PREV])
def test_these_stand_alone(q):
    assert follow_up(q, PREV) is None


def test_nothing_before_means_nothing_to_join():
    assert follow_up("and for part-time staff?", None) is None and follow_up("and that?", " ") is None


def test_the_answer_says_how_it_was_read(env):
    b = env.ask("and sick leave?", previous=PREV).json()
    assert b["standalone_question"] == f"{PREV} and sick leave?" and b["sources"][0]["title"] == "Leave policy" and "searches" not in b
    assert "standalone_question" not in env.ask("How many sick leave days do I get?", previous=PREV).json()
    raw = env.client.post("/v1/ask/stream", json={"question": "and sick leave?", "previous": PREV}, headers=env.h()).text
    done = json.loads(raw.split("event: done\ndata: ")[1].split("\n")[0])
    assert (done["standalone_question"], done["answer"]) == (b["standalone_question"], b["answer"])
    c = env.client.post("/v1/ask/context", json={"question": "and sick leave?", "previous": PREV}, headers=env.h()).json()
    assert c["standalone_question"] == b["standalone_question"] and PREV in c["prompt"]


def test_the_model_sees_both_questions():
    seen = []
    m = FakeModel(["Sick leave is 10 paid days [1]."])
    real = m.generate
    m.generate = lambda p, **k: seen.append(p) or real(p, **k)
    make_env(model=m).ask("and sick leave?", previous=PREV)
    assert f"Question: {PREV} and sick leave?" in seen[0]


def test_the_question_before_opens_no_other_document(env):
    b = env.ask("and for managers?", sub="u-eng", previous="What are the salary bands assistant specialist lead").json()
    assert "Salary bands" not in json.dumps(b["sources"]) and "Specialist" not in (b["answer"] or "")
    assert env.ask("and that?", previous="x" * 1101).status_code == 422


# ---- briefing ----
def briefing(env, sub):
    r = env.client.get("/v1/briefing", headers=env.h(sub))
    assert r.status_code == 200
    return r.json()


def test_briefing_shows_only_what_the_person_may_read(env):
    yesterday = (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()
    env.client.put(f"/v1/documents/{env.ids['salary-bands.md']}/review", json={"review_by": yesterday}, headers=env.h("u-admin"))
    hr, eng = briefing(env, "u-hr"), briefing(env, "u-eng")
    assert hr["overdue"] == {"count": 1, "titles": ["Salary bands"]} and eng["overdue"]["count"] == 0
    assert "Salary bands" not in json.dumps(eng) and hr["new_documents"]["count"] == eng["new_documents"]["count"] + 1
    assert "flagged" not in eng and "missing_topics" not in eng


def test_briefing_for_an_admin(env):
    env.client.post("/v1/gaps", json={"question": "Is there a dress code?"}, headers=env.h("u-eng"))
    env.client.patch(f"/v1/documents/{env.ids['expenses.md']}", json={"action": "flag"}, headers=env.h("u-admin"))
    b = briefing(env, "u-admin")
    assert b["missing_topics"] == {"count": 1, "titles": ["Is there a dress code?"]} and b["flagged"]["titles"] == ["Expenses policy"]


def test_briefing_works_without_the_gaps_table_and_needs_a_sign_in(env):
    from atlas_ai.service.errors import ApiError

    def missing(org):
        raise ApiError(503, "gaps_not_ready", "x")
    env.svc.gaps.list = missing
    assert "missing_topics" not in briefing(env, "u-admin")
    assert env.client.get("/v1/briefing").status_code == 401


def test_old_documents_are_not_new(env):
    for d in env.store.list_all():
        d.created_at = "2020-01-01T00:00:00+00:00"
    if type(env.store).__name__ == "InMemoryStore":
        assert briefing(env, "u-eng")["new_documents"]["count"] == 0
