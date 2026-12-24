"""Point 2 and 5: code works out numbers, a second model reads the answer, and the same question is not paid twice."""
import dataclasses

import pytest
from atlas_ai.llm import FakeModel, ModelError
from atlas_ai.service import calc
from atlas_ai.service.config import Settings
from atlas_ai.service.limits import InMemoryDailyCounter
from atlas_ai.service.store import new_record
from test_service_support import AUD, ISS, ORIGIN, make_env

D = calc.Decimal


@pytest.mark.parametrize("text,known,want", [
    ("3 * 450 + 120", "450 120 3", ("1,470", "3 \u00d7 450 + 120 = 1,470")),
    ("(450 + 120) * 3", "450 120 3", ("1,710", "(450 + 120) \u00d7 3 = 1,710")),
    ("900 - (450 - 120)", "450 120 900", ("570", "900 \u2212 (450 \u2212 120) = 570")),
    ("1,200 * 10 / 100", "1,200 10", ("120", "1,200 \u00d7 10 \u00f7 100 = 120")),
    ("0.1 * 3", "0.1 3", ("0.30", "0.1 \u00d7 3 = 0.30")),
    ("50 / 3", "3 50", ("16.67", "50 \u00f7 3 \u2248 16.67")),
    ("12.5 * 1.01", "12.5 1.01", ("12.63", "12.5 \u00d7 1.01 \u2248 12.63")),
    ("0.05 / 100", "0.05", ("0.00050", "0.05 \u00f7 100 = 0.00050")),
    ("25 - 07", "25 7", ("18", "25 \u2212 7 = 18")),
])
def test_code_works_it_out(text, known, want):
    assert calc.solve(text, calc.numbers(known)) == want


@pytest.mark.parametrize("bad", ["3 * 999", "450", "2 ** 9", "__import__('os')", "a + 1", "1 / 0", "2 * (", "450 // 2", "-450 + 2", "[1][0]", "450 if 1 else 2", "1e9 * 2", "9" * 190 + " * 2", "True + 1", "0x10 * 2"])
def test_anything_else_is_refused(bad):
    with pytest.raises(calc.BadSum):
        calc.solve(bad, {D(450), D(3)})


@pytest.mark.parametrize("q,yes", [("How much is a hotel in London for 3 nights?", True), ("What is 10% of the budget?", True), ("How many days are left if I took 7?", True), ("Calculate the total for two trips of 100 km", True),
                                   ("What is the hotel limit?", False), ("How many vacation days do I get?", False), ("Do I need a doctor's note for 3 days of sickness?", False), ("Can I work from abroad for 10 days?", False), ("Who approves leave for 5 days?", False),
                                   ("What will 3 nights in London cost?", True), ("What does a hotel cost for three nights?", True), ("If I took 8 of my 25 days, how many do I have?", True), ("I took 8 vacation days, what is left?", True), ("How much is mileage for a 250 km trip?", True), ("What is the difference between sick leave and vacation?", False), ("Who approves expenses over 500?", False)])
def test_only_clear_questions_get_the_other_prompt(q, yes):
    assert calc.needs(q) is yes


def env(script, others=None, daily=50, **kw):
    s = Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, daily_model_answers=daily, **kw)
    model = FakeModel(script)
    e = make_env(model=model, settings=s, daily=InMemoryDailyCounter(), **({"providers": others} if others else {}))
    e.seen, real = [], model.generate
    model.generate = lambda prompt, **k: e.seen.append((k["prompt_version"], prompt)) or real(prompt, **k)
    e.store.add(new_record("Hotel limits", "hr", "org", ["The hotel limit in London is 180 euro per night. Breakfast is 15 euro per day."], sha256="h", filename="h.md", mime="text/plain", uploaded_by="u"))
    return e


Q = "How much is a hotel in London for 3 nights?"


def test_the_answer_has_the_result_and_shows_the_calculation():
    e = env(["For 3 nights the limit is {{= 3 * 180 }} euro [1]."])
    b = e.ask(Q).json()
    assert b["answer"] == "For 3 nights the limit is 540 euro [1]." and b["calculations"] == ["3 \u00d7 180 = 540"] and b["generator"] == "llm"
    assert e.seen[0][0] == "ask-math-v1"


@pytest.mark.parametrize("text", ["It is {{= 3 * 200 }} euro [1].", "It is 540 euro [1].", "It is {{= 3 * 180 euro [1].", "It is {{= 3 * 180 }} euro.", "It is {{= 2 * 180 }} euro [1].", "It is {{= 100 * 7 }} euro [1].", "It is {{= 180 + 15 }} euro [1].", "It is {{= 3 * 3 }} euro [1].", "After 3 nights you must leave [1]."])
def test_a_result_that_code_cannot_prove_is_not_shown(text):
    b = env([text]).ask(Q).json()
    assert b["generator"] == "extractive" and b["fallback_reason"] == "unverified" and "calculations" not in b and "{{" not in b["answer"]


def test_a_normal_question_keeps_its_prompt():
    e = env(["The limit is 180 euro [1]."])
    e.ask("What is the hotel limit in London?")
    assert e.seen[0][0] == "ask-v1" and "{{" not in e.seen[0][1]


@pytest.mark.parametrize("word,verdict", [("SUPPORTED", "agrees"), ("Wrong.", "doubts"), ("I think so", "not_checked"), ("", "not_checked"), (ModelError("down"), "not_checked")])
def test_a_second_model_reads_the_answer(word, verdict):
    b = env(["The limit is 180 euro [1]."], others={"gemini": FakeModel([word])}, second_check=True).ask("What is the hotel limit in London?").json()
    assert b["second"] == {"provider": "gemini", "verdict": verdict} and b["answer"] == "The limit is 180 euro [1]."


def test_with_one_model_nothing_is_said():
    assert "second" not in env(["The limit is 180 euro [1]."], second_check=True).ask("What is the hotel limit in London?").json()


def test_the_same_question_is_not_paid_twice_and_regenerate_asks_again():
    e = env(["The limit is 180 euro [1].", "In London it is 180 euro [1]."], keep_answers=True)
    q = "What is the hotel limit in London?"
    a, b = e.ask(q).json(), e.ask(q).json()
    assert "reused" not in a and b["reused"] is True and b["answer"] == a["answer"] and b["sources"] == a["sources"] and len(e.seen) == 1
    c = e.ask(q, fresh=True).json()
    assert "reused" not in c and len(e.seen) == 2 and c["answer"].startswith("In London")


def test_a_changed_document_or_other_rights_never_get_the_old_answer():
    e = env(["The limit is 180 euro [1].", "The limit is 200 euro [1]."], keep_answers=True)
    q = "What is the hotel limit in London?"
    e.ask(q)
    old = next(d for d in e.store.list_all() if d.title == "Hotel limits")
    e.store.delete(old.id)
    e.store.add(new_record("Hotel limits", "hr", "org", ["The hotel limit in London is 200 euro per night."], sha256="h2", filename="h.md", mime="text/plain", uploaded_by="u"))
    b = e.ask(q).json()
    assert "reused" not in b and "200" in b["answer"]
    e2 = env(["Bands are Assistant and Lead [1]."], keep_answers=True)
    hidden = "What are the salary bands?"
    e2.ask(hidden, sub="u-hr")
    assert "Assistant and Lead" not in str(e2.ask(hidden, sub="u-eng").json())


def test_off_without_the_setting():
    assert dataclasses.replace(Settings()).keep_answers is False
    e = env(["The limit is 180 euro [1].", "The limit is 180 euro [1]."])
    e.ask("What is the hotel limit in London?")
    e.ask("What is the hotel limit in London?")
    assert len(e.seen) == 2


def test_unit_changes_only_when_the_text_speaks_of_them():
    assert calc.fill("{{= 50 * 12 }}", "50 euro per month", "What is that per year?")[0] == "600"
    with pytest.raises(calc.BadSum):
        calc.fill("{{= 50 * 12 }}", "50 euro each", "What is the total?")
    with pytest.raises(calc.BadSum):
        calc.fill("{{= 100 * 50 }}", "50 euro", "What is the total?")


def test_a_question_in_two_parts_can_have_a_calculation():
    e = env(["The difference is {{= 180 - 150 }} euro [1][2]."])
    e.store.add(new_record("Paris hotel limit", "hr", "org", ["The hotel limit in Paris is 150 euro per night."], sha256="p", filename="p.md", mime="text/plain", uploaded_by="u"))
    b = e.ask("What is the difference between the hotel limit in London and the hotel limit in Paris?").json()
    assert b.get("calculations") == ["180 \u2212 150 = 30"] and "30 euro" in b["answer"]


def test_a_local_answer_never_goes_to_a_cloud_model():
    cloud = FakeModel(["SUPPORTED"])
    e = env(["x"], others={"gemini": cloud, "ollama": FakeModel(["The limit is 180 euro [1]."])}, second_check=True)
    b = e.ask("What is the hotel limit in London?", provider="ollama").json()
    assert b["answer"] == "The limit is 180 euro [1]." and "second" not in b


def test_a_check_that_failed_is_done_again_and_knows_the_calculation():
    seen = []
    other = FakeModel([ModelError("down"), "WRONG"])
    real = other.generate
    other.generate = lambda prompt, **k: seen.append(prompt) or real(prompt, **k)
    e = env(["For 3 nights it is {{= 3 * 180 }} euro [1]."], others={"gemini": other}, second_check=True, keep_answers=True)
    assert e.ask(Q).json()["second"]["verdict"] == "not_checked"
    b = e.ask(Q).json()
    assert b["reused"] and b["second"]["verdict"] == "doubts" and len(e.seen) == 1 and "3 \u00d7 180 = 540" in seen[0]
