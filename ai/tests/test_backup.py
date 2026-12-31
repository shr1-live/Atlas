"""The second AI answers while the first one cannot, and the answer says who wrote it."""
import base64
import json
import threading
import time

import pytest
from atlas_ai.llm import BackupModel, FakeModel, GeminiModel, ModelError, ModelResult, with_backup
from test_service_support import LEAVE_Q, env, make_env  # noqa: F401

GOOD = "Each employee gets 25 paid annual leave days [1]."
REFUSED = ModelError("key refused", status=401)


def pair(first, second, **kw):
    a, b = FakeModel(first, repeat_last=True), FakeModel(second, repeat_last=True)
    return BackupModel({"gemini": a, "claude": b}, **kw), a, b


def test_the_main_model_answers_alone_when_it_can():
    m, a, b = pair(["one"], ["two"])
    r = m.generate("q", prompt_version="v")
    assert (r.text, r.meta["provider"], b.calls) == ("one", "gemini", 0)


@pytest.mark.parametrize("way", ["generate", "generate_text"])
def test_the_next_one_answers_when_the_key_is_refused(way):
    m, a, b = pair([REFUSED], ["two"])
    r = getattr(m, way)("q", prompt_version="v")
    assert (r.text, r.meta["provider"], a.calls, b.calls) == ("two", "claude", 1, 1)


def test_when_all_fail_the_first_reason_is_told():
    m, *_ = pair([REFUSED], [ModelError("down", status=503)])
    with pytest.raises(ModelError) as e:
        m.generate("q", prompt_version="v")
    assert e.value.status == 401


def test_no_second_try_without_time_left():
    m, _, b = pair([ModelError("slow", status=503)], ["two"], clock=lambda: 100.0)
    with pytest.raises(ModelError):
        m.generate("q", prompt_version="v", deadline=101.0)
    assert b.calls == 0


def test_a_stream_changes_over_before_the_first_word_only():
    m, *_ = pair([REFUSED], ["two words"])
    *words, last = m.stream("q", prompt_version="v")
    assert "".join(words) == "two words" and last.meta["provider"] == "claude"

    class Breaks(FakeModel):
        def stream(self, *a, **kw):
            yield "half an "
            raise ModelError("broke", status=500)
    b = FakeModel(["two"])
    got = []
    with pytest.raises(ModelError):
        for x in BackupModel({"gemini": Breaks([]), "claude": b}).stream("q", prompt_version="v"):
            got.append(x)
    assert got == ["half an "] and b.calls == 0


def test_an_ai_that_hangs_leaves_time_for_the_next_one():
    class Hangs(FakeModel):
        def generate(self, prompt, *, deadline=None, **kw):
            time.sleep(max(0.0, deadline - time.monotonic()))
            raise ModelError("deadline")

        def stream(self, *a, **kw):
            try:
                time.sleep(3.3)
                yield "too late"
            finally:
                closed.set()
    closed = threading.Event()
    m = BackupModel({"gemini": Hangs([]), "claude": FakeModel(["two", "two"])})
    t0 = time.monotonic()
    assert m.generate("q", prompt_version="v", deadline=t0 + 5).text == "two" and time.monotonic() - t0 < 4
    t0 = time.monotonic()
    *words, last = m.stream("q", prompt_version="v", deadline=t0 + 5)
    assert "".join(words) == "two" and last.meta["provider"] == "claude" and time.monotonic() - t0 < 3.2
    assert closed.wait(5), "the late call closes itself"


def test_an_answer_that_has_begun_may_use_all_the_time():
    class Slow(FakeModel):
        def stream(self, *a, **kw):
            yield "one "
            time.sleep(0.4)
            yield "two"
            yield ModelResult("one two", "m", "v", 1, 1, 1.0, 0.0, "ok")
    got = list(BackupModel({"gemini": Slow([]), "claude": FakeModel(["x"])}).stream("q", prompt_version="v", deadline=time.monotonic() + 0.6))
    assert got[:2] == ["one ", "two"] and got[2].meta["provider"] == "gemini"


@pytest.mark.parametrize("way", ["generate", "stream"])
def test_when_the_ai_declines_nobody_else_is_asked(way):
    no = ModelError("declined")
    no.reason = "refusal"
    m, _, b = pair([no], ["two"])
    with pytest.raises(ModelError):
        list([m.generate("q", prompt_version="v")] if way == "generate" else m.stream("q", prompt_version="v"))
    assert b.calls == 0


@pytest.mark.parametrize("value, backups", [(None, []), ("0", []), ("1", ["gemini"])])
def test_a_second_company_gets_text_only_when_the_owner_says_so(monkeypatch, value, backups):
    from atlas_ai.service import main
    for k, v in {"SUPABASE_JWKS_URL": "https://x.example/jwks", "ANTHROPIC_API_KEY": "not-real", "GEMINI_API_KEY": "not-real", "ATLAS_BACKUP": value}.items():
        monkeypatch.setenv(k, v) if v is not None else monkeypatch.delenv(k, raising=False)
    got = {}
    monkeypatch.setattr(main, "create_app", lambda svc: got.update(model=svc.model) or (_ for _ in ()).throw(InterruptedError))
    with pytest.raises(InterruptedError):
        main.create_app_from_env()
    assert list(getattr(got["model"], "backups", ())) == backups


def test_closing_the_stream_closes_the_connection():
    closed = []

    class Open(FakeModel):
        def stream(self, *a, **kw):
            try:
                yield "a"
                yield "b"
            finally:
                closed.append(True)
    s = BackupModel({"gemini": Open([]), "claude": FakeModel(["x"])}).stream("q", prompt_version="v")
    next(s)
    s.close()
    assert closed == [True]


def test_only_cloud_models_stand_in_for_each_other():
    a, b, local = FakeModel(["a"]), FakeModel(["b"]), FakeModel(["c"])
    assert with_backup({"gemini": a, "claude": b, "ollama": local}, "gemini").backups == ("claude",)
    assert with_backup({"gemini": a, "ollama": local}, "ollama") is local
    assert with_backup({"gemini": a, "ollama": local}, "gemini") is a
    assert with_backup({"gemini": a}, None) is None


@pytest.fixture
def two():
    m, a, b = pair([REFUSED], [GOOD])
    return make_env(model=m, providers={"gemini": a, "claude": b}, default_provider="gemini"), a, b


def test_an_answer_names_the_ai_that_wrote_it(two):
    e, *_ = two
    r = e.ask(LEAVE_Q).json()
    assert r["generator"] == "llm" and r["generation"]["provider"] == "claude" and r["fallback_reason"] is None


def test_a_streamed_answer_too(two):
    e, *_ = two
    r = e.client.post("/v1/ask/stream", json={"question": LEAVE_Q}, headers=e.h())
    done = json.loads(r.text.split("event: done\ndata: ")[1].split("\n")[0])
    assert done["generation"]["provider"] == "claude" and "event: reset" not in r.text


def test_a_provider_somebody_chose_is_not_replaced(two):
    e, _, b = two
    r = e.ask(LEAVE_Q, provider="gemini").json()
    assert r["generator"] == "extractive" and r["fallback_reason"] == "key_rejected" and b.calls == 0


def test_the_status_names_the_backup(two):
    e, *_ = two
    s = e.client.get("/v1/llm/status", headers=e.h()).json()
    assert s["default"] == "gemini" and s["backup"] == ["claude"]
    assert make_env(model=FakeModel(["x"])).client.get("/v1/llm/status", headers=e.h()).status_code in (200, 401)


def gemini(replies):
    seen = []

    def transport(url, headers, body, timeout):
        seen.append(json.loads(body))
        return replies.pop(0)
    return GeminiModel(transport=transport, sleep=lambda s: None, api_key="test-key-not-real", model_id="m"), seen


def test_gemini_gets_the_picture_and_room_for_a_long_answer():
    ok = (200, {"candidates": [{"content": {"parts": [{"text": "A cat"}]}}]})
    m, seen = gemini([ok, ok])
    r = m.generate_more("what is it", prompt_version="image-v1", image=("image/png", b"\x89PNG"))
    assert isinstance(r, ModelResult) and r.text == "A cat"
    pic, words = seen[0]["contents"][0]["parts"]
    assert pic == {"inline_data": {"mime_type": "image/png", "data": base64.b64encode(b"\x89PNG").decode()}} and words == {"text": "what is it"}
    assert seen[0]["generationConfig"]["maxOutputTokens"] == 2048 and "responseMimeType" not in seen[0]["generationConfig"]
    m.generate("q", prompt_version="v")
    assert seen[1]["contents"] == [{"parts": [{"text": "q"}]}] and seen[1]["generationConfig"]["maxOutputTokens"] == 512
