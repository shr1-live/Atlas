"""General answers (P9-7): when the documents hold no answer, the model may answer, but never about the company.
The model here is a stand-in: these tests check the rules around it, not how good a real model's answer is."""
import pytest

from atlas_ai.llm.base import ModelError, ModelResult
from atlas_ai.service import general
from test_service_support import make_env

Q = "Explain photosynthesis to a child"


class Writer:
    """Answers a general prompt with `text`; every other prompt with the refusal word."""

    def __init__(self, text="Plants make food from light.", error=None):
        self.text, self.error, self.general = text, error, []

    def generate(self, prompt, *, prompt_version, passages=(), deadline=None, **kw):
        if prompt_version != general.VERSION:
            return ModelResult("REFUSE", "stand-in", prompt_version, 1, 1, 0.0, 0.0, "ok")
        self.general.append(prompt)
        if self.error:
            raise self.error
        return ModelResult(self.text, "stand-in", prompt_version, 3, 4, 0.0, 0.0, "ok")


def test_a_general_answer_is_marked_and_has_no_sources():
    m = Writer("Plants make food from light [1].")
    body = make_env(model=m).ask(Q, general=True).json()
    assert body["refused"] is False and body["generator"] == "general" and body["sources"] == []
    assert body["answer"] == "Plants make food from light."      # a source mark without a source is taken out
    assert len(m.general) == 1


def test_without_the_field_atlas_stays_documents_only():
    m = Writer()
    body = make_env(model=m).ask(Q).json()
    assert body["refused"] is True and body["reason"] == "no_evidence" and m.general == []


def test_one_chosen_document_stays_documents_only():
    m = Writer()
    e = make_env(model=m)
    doc = e.client.get("/v1/documents", headers=e.h()).json()[0]["id"]
    assert e.ask(Q, general=True, document_id=doc).json().get("generator") != "general"
    assert m.general == []


def test_without_a_model_it_is_a_refusal():
    body = make_env().ask(Q, general=True).json()
    assert body["refused"] is True and body["reason"] == "no_evidence"


def test_the_model_may_say_that_it_is_about_the_company():
    body = make_env(model=Writer("REFUSE")).ask("Tell me about the zebra crossing", general=True).json()
    assert body["refused"] is True and body["reason"] == "no_evidence"


@pytest.mark.parametrize("status,why", [(401, "key_rejected"), (403, "key_rejected"), (500, "model_error")])
def test_a_model_that_fails_gives_the_reason(status, why):
    body = make_env(model=Writer(error=ModelError("no", status=status))).ask(Q, general=True).json()
    assert body["refused"] is True and body["fallback_reason"] == why


def test_the_last_general_answer_reaches_the_model():
    m = Writer("Short.")
    make_env(model=m).ask("Rewrite it in one sentence", general=True, previous_answer="Zebras have stripes.")
    assert m.general and "Zebras have stripes." in m.general[0]


@pytest.mark.parametrize("message", ["Write about zebras for my manager", "zebra ke baare mein batao", "Zebras?"])
def test_the_model_decides_whatever_the_words_are(message):
    m = Writer()
    assert make_env(model=m).ask(message, general=True).json()["generator"] == "general"
    assert len(m.general) == 1 and message in m.general[0] and "REFUSE" in m.general[0]
