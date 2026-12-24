"""Per-app AI switch: an app's text reaches the answer model only after an admin turned it on."""
import json

import pytest
from assist_util import FACT_A, Q_A, ask, new_env, put_doc, register
from atlas_ai.llm import FakeModel
from atlas_ai.llm.gemini import GeminiModel


class Spy(FakeModel):
    calls = 0

    def generate(self, prompt, **kw):
        type(self).calls += 1
        return super().generate(prompt, **kw)


@pytest.mark.threat
def test_off_by_default_no_text_reaches_the_model():
    Spy.calls = 0
    env = new_env(model=Spy(["Permits cost forty dollars per month [1]."]))
    tid, key, j = register(env)
    assert j["app"]["ai_model"] is False
    assert put_doc(env, tid, key, "d1", FACT_A).status_code in (200, 201)
    b = ask(env, tid, key, Q_A).json()
    assert b["generator"] == "extractive" and "forty dollars" in b["answer"]
    assert Spy.calls == 0


def test_an_admin_can_turn_it_on_and_off_again():
    Spy.calls = 0
    env = new_env(model=Spy(["Permits cost forty dollars per month [1]."]))
    tid, key, _ = register(env)
    put_doc(env, tid, key, "d1", FACT_A)
    url, h = f"/v1/admin/apps/{tid}", env.h("u-admin")
    assert env.client.patch(url, json={"ai_model": True}, headers=h).json()["ai_model"] is True
    assert ask(env, tid, key, Q_A).json()["generator"] == "llm" and Spy.calls == 1
    assert env.client.patch(url, json={"ai_model": False}, headers=h).json()["ai_model"] is False
    assert ask(env, tid, key, Q_A).json()["generator"] == "extractive" and Spy.calls == 1


def test_only_an_admin_can_change_it():
    env = new_env()
    tid, _, _ = register(env)
    assert env.client.patch(f"/v1/admin/apps/{tid}", json={"ai_model": True}, headers=env.h("u-eng")).status_code == 403


def gemini(reply, seen):
    def transport(url, headers, body, timeout):
        seen.append(json.loads(body)["generationConfig"])
        return 200, {"candidates": [{"content": {"parts": [{"text": reply}]}}]}
    return GeminiModel(transport=transport, api_key="k", model_id="gemini-3.5-flash-lite")


@pytest.mark.parametrize("reply", ["REFUSE", '"REFUSE"', "**REFUSE**", "refuse."])
def test_gemini_answers_are_plain_text_and_a_quoted_refusal_is_a_refusal(reply):
    seen = []
    env = new_env(model=gemini(reply, seen))
    tid, key, _ = register(env, ai_model=True)
    put_doc(env, tid, key, "d1", FACT_A)
    b = ask(env, tid, key, Q_A).json()
    assert b["refused"] is True and b["answer"] is None
    assert "responseMimeType" not in seen[0]      # JSON mode is for the intent agent only
