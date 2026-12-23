"""AI-guided second search: too little found, the model words the question again, code searches with the same access rule."""
import dataclasses
import json

import pytest
from atlas_ai.llm import FakeModel, ModelError
from atlas_ai.service.ask import _phrases
from atlas_ai.service.config import Settings
from atlas_ai.service.limits import InMemoryDailyCounter
from atlas_ai.service.store import new_record
from test_service_support import AUD, ISS, ORIGIN, make_env

Q = "My notebook got pinched, what now?"


def deep_env(script, daily=20, **kw):
    s = Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, deeper_search=True, daily_model_answers=daily, **kw)
    model = FakeModel(script)
    seen = []
    real = model.generate
    model.generate = lambda prompt, **k: seen.append((k["prompt_version"], prompt)) or real(prompt, **k)
    e = make_env(model=model, settings=s, daily=InMemoryDailyCounter())
    e.seen = seen
    return e


def test_other_words_find_the_answer():
    e = deep_env(["report stolen laptop loss\n", "Tell the help desk within one working day [1]."])
    e.store.add(new_record("Lost things", "it", "org", ["Report laptop loss or a stolen laptop to the help desk."],
                           sha256="x", filename="a.md", mime="text/plain", uploaded_by="u"))
    b = e.ask(Q).json()
    assert b["refused"] is False and b["generator"] == "llm" and b["sources"][0]["title"] == "Lost things"
    assert b["searches"] == [{"query": "report stolen laptop loss", "found": True}]
    assert [v for v, _ in e.seen] == ["rewrite-v1", "ask-v1"]
    assert "help desk" not in e.seen[0][1]          # the wording call gets the question only, no document text


def test_the_second_search_cannot_reach_a_hidden_document():
    e = deep_env(["salary bands assistant specialist lead", "Bands are Assistant and Lead [1]."])
    b = e.ask("What does everybody earn round here?", sub="u-eng").json()
    assert "Salary bands" not in json.dumps(b["sources"]) and "Assistant" not in (b["answer"] or "")


@pytest.mark.parametrize("second", ["REFUSE", "It takes 99 days [1].", "Ask the help desk.", ModelError("down")])
def test_weak_evidence_without_a_checked_model_answer_stays_a_refusal(second):
    e = deep_env(["report laptop loss damage help desk", second])
    b = e.ask(Q).json()
    assert b["refused"] is True and b["reason"] == "no_evidence" and b["answer"] is None and b["sources"] == []


def test_good_evidence_needs_no_second_search():
    e = deep_env(["Each employee gets 25 paid annual leave days [1]."])
    b = e.ask().json()
    assert b["generator"] == "llm" and "searches" not in b and [v for v, _ in e.seen] == ["ask-v1"]


def test_it_has_its_own_daily_budget():
    leave = "Each employee gets 25 paid annual leave days [1]."
    e = deep_env(["report laptop loss damage help desk", "Tell the help desk within one working day [1].", leave], daily=1)
    assert e.ask(Q).json()["refused"] is False                # one unit covers the wording and the answer
    assert e.ask(Q).json()["refused"] is True and len(e.seen) == 2
    assert e.ask().json()["generator"] == "llm"               # the normal budget was not touched


def test_an_odd_provider_error_is_still_a_refusal():
    r = deep_env([KeyError("odd")]).ask(Q)
    assert r.status_code == 200 and r.json()["refused"] is True


def test_off_or_without_a_model_nothing_changes():
    e = make_env(model=FakeModel(["never used"]))
    assert e.ask(Q).json()["refused"] is True and e.svc.model.calls == 0
    assert "searches" not in make_env(settings=dataclasses.replace(Settings(), deeper_search=True, web_origin=ORIGIN)).ask(Q).json()


def test_the_stream_says_the_same():
    script = ["report laptop loss damage help desk", "Tell the help desk within one working day [1]."]
    raw = deep_env(script)
    text = raw.client.post("/v1/ask/stream", json={"question": Q}, headers=raw.h("u-eng")).text
    done = json.loads(text.split("event: done\ndata: ")[1].split("\n")[0])
    want = deep_env(script).ask(Q).json()
    assert (done["answer"], done["refused"], done["searches"]) == (want["answer"], want["refused"], want["searches"])


def test_model_lines_become_plain_search_words():
    assert _phrases("1. lost laptop\n- stolen device\n* third one", "q") == ["lost laptop", "stolen device"]
    assert _phrases("Here are two other search phrases:\nreport stolen laptop\nlost device policy", "q") == ["report stolen laptop", "lost device policy"]
    assert _phrases("<think>\nThe user wants phrases.\n</think>\nreport stolen laptop", "q") == ["report stolen laptop"]
    assert _phrases("<think> never closed\nmore thinking", "q") == []
    assert _phrases("REFUSE\n" + "long " * 60 + "\n[1]\nMy notebook got pinched, what now?", Q) == []


def test_the_gate_uses_the_best_match_not_the_first_one(monkeypatch):
    e = make_env()
    from atlas_ai.service.store import Hit
    d = e.store.list_all()[0]
    e.store.search = lambda *a, **k: [Hit(d.id, d.title, d.passages[0], 0.55), Hit(d.id, d.title, d.passages[0] + " ", 0.71)]
    assert e.ask("claim expenses receipt").json()["refused"] is False
