"""Production prompts come from versioned files. A changed file fails here: make a new version instead."""
import datetime as dt
import hashlib

import pytest
from atlas_ai.service import ask, calc, general, prompts

FILES = {
    "ask-math-v1": "1cdc5e0059b9f947",
    "ask-multi-v1": "aeb7a47a91fe6ec4",
    "ask-v1": "0c34f1a6fef434ac",
    "ask-v2": "0bcb8a9fbf2ba9f4",
    "ask-v3": "7a7ae829108bd930",
    "check-v1": "a68e78db33241bb3",
    "compare-v1": "e9ebf543e52704f2",
    "general-v2": "9decc7202c27bd28",
    "image-v1": "258bec951533add1",
    "judge-v1": "fad22e4c1c059746",
    "rewrite-v1": "87b8086a32d7b6e4",
    "summary-v1": "ebed354661c8e072",
    "tasks-v1": "209127309617e926",
}
Q, P, DAY = "How {data} many?", [(1, "A {question} b"), (2, "B")], dt.date(2026, 1, 2)
# Taken from the code before the prompts moved into files: a model still gets exactly the same words
BEFORE = {
    "ask-v1": ("4089d63b2af550fa", lambda: ask._prompt(Q, P)),
    "ask-math-v1": ("1b23f6f843cd12ad", lambda: ask._math_prompt(Q, P)),
    "ask-multi-v1": ("020fe450fb4842c6", lambda: ask._multi_prompt(Q, P)),
    "summary-v1": ("5e0165b1ac8dc62e", lambda: ask._summary_prompt(P)),
    "rewrite-v1": ("547194e30e2526aa", lambda: ask._rewrite_prompt(Q)),
    "check-v1": ("980df2b51847285f", lambda: ask._check_prompt(Q, "Ans", P)),
    "check-v1 with sums": ("b9ff853f8bab9a23", lambda: ask._check_prompt(Q, "Ans", P, ["1 + 1 = 2"])),
    "general-v2": ("ba048ba40cfbd111", lambda: general.prompt(Q, today=DAY)),
    "general-v2 with the last answer": ("ff9165df67ddca7d", lambda: general.prompt(Q, "é before", today=DAY)),
    "the rules the guard looks for": ("21315558bbc9d045", lambda: ask.RULES),
}


def mark(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def test_no_prompt_file_was_changed_in_place():
    found = {p.stem.replace("_", "-"): mark(prompts.text(p.stem.replace("_", "-"))) for p in prompts.DIR.glob("*.md")}
    assert found == FILES, "a prompt is never edited in place: write the change to a new version file and use that version"


@pytest.mark.parametrize("name", BEFORE)
def test_the_model_gets_the_same_words_as_before_the_move(name):
    want, build = BEFORE[name]
    assert mark(build()) == want


def test_what_a_person_types_is_never_filled_in_again():
    p = ask._prompt("{data} {rules}", [(1, "{question}")])
    assert "Question: {data} {rules}\n" in p and "[1] {question}" in p


def test_a_missing_value_is_an_error_and_not_a_hole():
    with pytest.raises(KeyError):
        prompts.fill("ask-v1", question="x")


def test_the_calculation_rule_of_the_file_is_the_one_the_code_reads():
    assert calc.RULE in prompts.text("ask-math-v1")
