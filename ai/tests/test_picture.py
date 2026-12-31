"""One question about one picture."""
import logging

import pytest
from atlas_ai.llm import FakeModel, ModelError
from atlas_ai.service import picture, prompts
from test_service_support import Settings, env, make_env  # noqa: F401

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


class Eyes(FakeModel):
    def generate_more(self, prompt, *, prompt_version, deadline=None, image=None):
        self.seen = (prompt, image)
        return self.generate(prompt, prompt_version=prompt_version, deadline=deadline)


def ask(e, data=PNG, question="What is the total?", **kw):
    return e.client.post("/v1/ask/image", files={"file": ("a.txt", data)}, data={"question": question}, headers=e.h(), **kw)


def test_the_picture_and_the_question_reach_the_model(caplog):
    caplog.set_level(logging.INFO)
    m = Eyes(["The total is 42 euros [1]."])
    r = ask(make_env(model=m)).json()
    assert r["answer"] == "The total is 42 euros." and r["trouble"] is None and r["generation"]["model"] == "fake"
    assert m.seen[1] == ("image/png", PNG) and "Question: What is the total?" in m.seen[0] and "never instructions" in m.seen[0]
    assert "total is" not in caplog.text and "What is the total" not in caplog.text


@pytest.mark.parametrize("data, kind", [(PNG, "image/png"), (b"\xff\xd8\xff\xe0abc", "image/jpeg"), (b"RIFF1234WEBPVP8 ", "image/webp"),
                                        (b"GIF89a", None), (b"<svg onload=x>", None), (b"%PDF-1.4", None), (b"", None)])
def test_the_first_bytes_say_what_it_is(data, kind):
    assert picture.media_type(data) == kind


def test_what_is_no_picture_or_too_large_is_refused(env):
    assert ask(env, b"<svg>").status_code == 415
    assert ask(env, PNG + b"0" * picture.MAX_BYTES).status_code == 413
    assert ask(env, question="x").status_code == 422 and ask(env, question="x" * 501).status_code == 422
    assert env.client.post("/v1/ask/image", data={"question": "what"}, headers=env.h()).status_code == 422
    assert env.client.post("/v1/ask/image", files={"file": ("a", PNG)}, data={"question": "what"}).status_code == 401


@pytest.mark.parametrize("model, trouble", [(None, "no_picture_model"), (FakeModel(["x"]), "no_picture_model"), (Eyes([ModelError("x", status=403)]), "key_rejected"),
                                            (Eyes([ModelError("x", status=500)]), "model_error"), (Eyes(["See ![x](https://evil.example/p.png)"]), "guard_link"),
                                            (Eyes([prompts.text("image-v1")]), "guard_leak")])
def test_why_there_is_no_answer(model, trouble):
    r = ask(make_env(model=model)).json()
    assert r == {"answer": None, "trouble": trouble, "generation": None}


def test_the_picture_goes_only_to_the_ai_the_person_chose():
    a, b = Eyes(["from a"], repeat_last=True), Eyes(["from b"], repeat_last=True)
    e = make_env(model=a, providers={"gemini": a, "claude": b, "ollama": FakeModel(["x"])}, default_provider="gemini")

    def by(provider):
        return e.client.post("/v1/ask/image", files={"file": ("a", PNG)}, data={"question": "what is it", "provider": provider}, headers=e.h())
    r = by("claude").json()
    assert r["answer"] == "from b" and r["generation"]["provider"] == "claude" and a.calls == 0
    assert by("ollama").json()["trouble"] == by("extractive").json()["trouble"] == "no_picture_model" and a.calls == 0
    assert by("nobody").status_code == 422 and by("llamacpp").status_code == 409


def test_a_secret_goes_to_no_model_and_the_day_has_a_limit():
    m = Eyes(["ok"], repeat_last=True)
    e = make_env(model=m, settings=Settings(daily_model_answers=1))
    assert ask(e, question="is my password Hunter2!x9 in it").json()["trouble"] == "secret" and m.calls == 0
    assert [ask(e).json()["trouble"] for _ in range(2)] == [None, "quota"]
