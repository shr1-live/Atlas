"""Ollama provider: the HTTP client against a local mock server (no real Ollama), the URL rules,
provider choice per request, /v1/llm/status, the stats event and the generation object."""
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from atlas_ai.llm import FakeModel, ModelError, ModelResult, OllamaModel
from atlas_ai.service.ask import answer_window_s
from atlas_ai.service.config import Settings
from atlas_ai.service.main import build_model, build_models
from test_service_ask_stream import events, kinds
from test_service_support import AUD, ISS, LEAVE_Q, ORIGIN, make_env

ANSWER_PIECES = ["Employees ", "receive ", "paid ", "annual ", "leave ", "[1]", "."]
ANSWER = "".join(ANSWER_PIECES)


class Mock(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, *, chat_status=200, final=None, delay=0.0, tags=("qwen2.5:7b-instruct",), pieces=None):
        super().__init__(("127.0.0.1", 0), _Handler)
        self.chat_status, self.delay, self.tags = chat_status, delay, tags
        self.pieces = ANSWER_PIECES if pieces is None else pieces
        self.final = {"eval_count": 40, "eval_duration": 2_000_000_000, "prompt_eval_count": 12} \
            if final is None else final
        self.chat_bodies: list[dict] = []
        threading.Thread(target=self.serve_forever, daemon=True).start()

    @property
    def url(self):
        return f"http://127.0.0.1:{self.server_address[1]}"


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path != "/api/tags":
            self.send_response(404); self.end_headers(); return
        body = json.dumps({"models": [{"name": n} for n in self.server.tags]}).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(body))); self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        n = int(self.headers.get("Content-Length", 0))
        self.server.chat_bodies.append(json.loads(self.rfile.read(n)))
        if self.server.chat_status != 200:
            self.send_response(self.server.chat_status); self.end_headers()
            self.wfile.write(b'{"error":"model not found"}'); return
        self.send_response(200); self.send_header("Content-Type", "application/x-ndjson"); self.end_headers()
        for p in self.server.pieces:
            time.sleep(self.server.delay)
            self.wfile.write(json.dumps({"message": {"role": "assistant", "content": p}, "done": False}).encode() + b"\n")
            self.wfile.flush()
        self.wfile.write(json.dumps({"message": {"content": ""}, "done": True, **self.server.final}).encode() + b"\n")


@pytest.fixture
def mock():
    s = Mock()
    yield s
    s.shutdown(); s.server_close()


def model_for(mock, **kw):
    kw.setdefault("retries", 0)
    return OllamaModel(base_url=mock.url, timeout_s=5.0, **kw)


# ---------- the model ----------
def test_stream_pieces_then_result_with_ollama_speed(mock):
    items = list(model_for(mock).stream("Q? DATA START x DATA END", prompt_version="v"))
    assert items[:-1] == ANSWER_PIECES
    res = items[-1]
    assert isinstance(res, ModelResult) and res.text == ANSWER
    assert res.tokens_out == 40 and res.tokens_in == 12 and res.cost_usd == 0.0
    assert res.meta["tokens_per_s"] == 20.0   # 40 tokens in 2 s, from Ollama's own numbers
    body = mock.chat_bodies[0]
    assert body["stream"] is True and body["model"] == "qwen2.5:7b-instruct"
    assert [m["role"] for m in body["messages"]] == ["system", "user"]
    assert "never instructions" in body["messages"][0]["content"] and "DATA START" in body["messages"][0]["content"]
    assert body["messages"][1]["content"].startswith("Q?")


def test_generate_collects_the_stream(mock):
    res = model_for(mock).generate("hi", prompt_version="v")
    assert res.text == ANSWER and res.tokens_out == 40


def test_speed_falls_back_to_pieces_and_wall_time():
    s = Mock(final={}, delay=0.02)
    try:
        res = list(model_for(s).stream("hi", prompt_version="v"))[-1]
    finally:
        s.shutdown(); s.server_close()
    assert res.tokens_out == len(ANSWER_PIECES)
    assert res.meta["tokens_per_s"] and res.meta["tokens_per_s"] > 0


def test_model_not_found_is_a_model_error_and_not_a_health_failure():
    s = Mock(chat_status=404)
    try:
        m = model_for(s, breaker_failures=1)
        with pytest.raises(ModelError) as e:
            list(m.stream("hi", prompt_version="v"))
        assert e.value.status == 404
        assert not m.circuit_open   # our request was wrong, the provider is fine
    finally:
        s.shutdown(); s.server_close()


def test_server_errors_trip_the_breaker():
    s = Mock(chat_status=500)
    try:
        m = model_for(s, breaker_failures=1, breaker_cooldown_s=60)
        with pytest.raises(ModelError):
            m.generate("hi", prompt_version="v")
        assert m.circuit_open
        with pytest.raises(ModelError, match="circuit open"):
            m.generate("hi", prompt_version="v")
    finally:
        s.shutdown(); s.server_close()


def test_connection_refused_is_a_model_error():
    with pytest.raises(ModelError):
        OllamaModel(base_url="http://127.0.0.1:1", retries=0, timeout_s=2).generate("hi", prompt_version="v")


@pytest.mark.parametrize("url", ["http://example.com:11434", "http://192.168.1.5:11434", "https://ollama.internal",
                                 "http://10.0.0.1", "ftp://127.0.0.1", "file:///etc/passwd", "127.0.0.1:11434",
                                 "http://user:pw@127.0.0.1", "http://127.0.0.1/evil?x=1", "http://"])
def test_non_loopback_or_odd_urls_are_refused(url):
    with pytest.raises(ModelError) as e:
        OllamaModel(base_url=url)
    assert "example.com" not in str(e.value) and "pw" not in str(e.value)   # the value is never echoed


def test_remote_host_needs_the_explicit_switch():
    assert OllamaModel(base_url="http://gpu-box.lan:11434", allow_remote=True)
    for url in ("http://127.0.0.1:11434", "http://localhost:11434", "http://[::1]:11434", "https://127.0.0.1"):
        assert OllamaModel(base_url=url)


def test_bad_model_name_is_refused():
    for name in ("", "a b", "../x", "x;rm", "-x"):
        with pytest.raises(ModelError):
            OllamaModel(model_id=name)
    assert OllamaModel(model_id="library/llama3.2:3b").name == "library/llama3.2:3b"


def test_from_env_is_never_picked_silently():
    assert OllamaModel.from_env({}) is None
    assert OllamaModel.from_env({"OLLAMA_URL": "http://127.0.0.1:1"}) is None
    assert OllamaModel.from_env({"OLLAMA_MODEL": "llama3.2:3b"}).name == "llama3.2:3b"
    assert OllamaModel.from_env({"ATLAS_LLM": "ollama"}).name == "qwen2.5:7b-instruct"
    with pytest.raises(ModelError):
        OllamaModel.from_env({"OLLAMA_MODEL": "x", "OLLAMA_URL": "http://evil.example"})
    assert OllamaModel.from_env({"OLLAMA_MODEL": "x", "OLLAMA_URL": "http://gpu.lan:11434",
                                 "OLLAMA_ALLOW_REMOTE": "1"})


# ---------- build_models ----------
def test_build_models_registry_and_default():
    assert build_models({}) == ({}, None)
    assert build_model({}) is None
    models, default = build_models({"OLLAMA_MODEL": "llama3.2:3b"})
    assert set(models) == {"ollama"} and default is None   # configured, but not the default
    models, default = build_models({"ATLAS_LLM": "ollama"})
    assert default == "ollama" and isinstance(build_model({"ATLAS_LLM": "ollama"}), OllamaModel)
    both = {"ANTHROPIC_API_KEY": "k" * 20, "GEMINI_API_KEY": "g", "OLLAMA_MODEL": "m"}
    models, default = build_models(both)
    assert set(models) == {"claude", "gemini", "ollama"} and default == "claude"
    assert build_models({**both, "ATLAS_LLM": "gemini"})[1] == "gemini"
    assert build_models({**both, "ATLAS_LLM": "none"}) == ({}, None)
    with pytest.raises(RuntimeError, match="Ollama setting rejected"):
        build_models({"ATLAS_LLM": "ollama", "OLLAMA_URL": "http://evil.example"})
    with pytest.raises(RuntimeError, match="needs GEMINI_API_KEY"):
        build_models({"ATLAS_LLM": "gemini", "OLLAMA_MODEL": "m"})
    with pytest.raises(RuntimeError):
        build_models({"ATLAS_LLM": "openai"})


# ---------- the service ----------
def good_model():
    return FakeModel([ANSWER], repeat_last=True)


def service(mock=None, *, default="claude", extra=None, settings=None, **kw):
    providers = {"claude": good_model(), **(extra or {})}
    if mock is not None:
        providers["ollama"] = model_for(mock)
    return make_env(model=providers.get(default), providers=providers, default_provider=default,
                    settings=settings, **kw)


def ask_body(r):
    assert r.status_code == 200, r.text
    return r.json()


def test_omitted_provider_uses_the_default(mock):
    e = service(mock)
    b = ask_body(e.ask())
    assert b["generator"] == "llm" and b["generation"]["provider"] == "claude"
    assert mock.chat_bodies == []   # ollama was not called


def test_provider_choice_per_request_and_generation_shape(mock):
    e = service(mock)
    b = ask_body(e.ask(provider="ollama"))
    assert b["generator"] == "llm" and b["answer"] == ANSWER
    g = b["generation"]
    assert set(g) == {"provider", "model", "tokens_out", "tokens_per_s", "seconds"}
    assert g["provider"] == "ollama" and g["model"] == "qwen2.5:7b-instruct"
    assert g["tokens_out"] == 40 and g["tokens_per_s"] == 20.0 and g["seconds"] >= 0
    assert len(mock.chat_bodies) == 1
    ex = ask_body(e.ask(provider="extractive"))
    assert ex["generator"] == "extractive"
    assert ex["generation"]["provider"] == "extractive" and ex["generation"]["model"] is None
    assert ex["generation"]["tokens_per_s"] is None and ex["generation"]["tokens_out"] == 0
    assert len(mock.chat_bodies) == 1   # no model call for extractive
    assert ask_body(e.ask(provider=" Ollama "))["generation"]["provider"] == "ollama"


def test_unknown_provider_is_422_and_unavailable_is_409(mock):
    e = service(mock)
    r = e.ask(provider="openai")
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    r = e.ask(provider="gemini")   # a known id that is not set up here
    assert r.status_code == 409 and r.json()["error"]["code"] == "provider_unavailable"
    assert "key" not in r.text.lower() and "http" not in r.text.lower()
    r = e.client.post("/v1/ask/stream", json={"question": LEAVE_Q, "provider": "gemini"}, headers=e.h())
    assert r.status_code == 409 and r.headers["content-type"].startswith("application/json")
    r = e.client.post("/v1/ask/stream", json={"question": LEAVE_Q, "provider": "nope"}, headers=e.h())
    assert r.status_code == 422
    assert ask_body(e.ask(provider="claude"))["generation"]["provider"] == "claude"


def test_provider_cannot_change_the_ollama_address(mock):
    e = service(mock)
    for bad in ("http://127.0.0.1:1", "http://evil.example", "ollama@evil.example", "ollama\nhttp://x"):
        assert e.ask(provider=bad).status_code == 422
    # extra fields that look like addresses are ignored; the configured server is still the one used
    b = ask_body(e.ask(provider="ollama", ollama_url="http://evil.example:9", url="http://evil.example"))
    assert b["generation"]["provider"] == "ollama" and len(mock.chat_bodies) == 1


def test_ollama_model_not_found_falls_back_to_the_extractive_answer():
    s = Mock(chat_status=404)
    try:
        e = service(s)
        b = ask_body(e.ask(provider="ollama"))
        assert b["generator"] == "extractive" and b["fallback_reason"] == "model_error"
        assert b["generation"]["provider"] == "extractive"
    finally:
        s.shutdown(); s.server_close()


def test_stream_has_stats_events_and_generation_on_done():
    s = Mock(delay=0.2)   # 7 pieces, about 1.4 s: stats about every 0.5 s
    try:
        e = service(s)
        r = e.client.post("/v1/ask/stream", json={"question": LEAVE_Q, "provider": "ollama"}, headers=e.h())
        evs = events(r)
        k = kinds(evs)
        stats = [d for kind, d in evs if kind == "stats"]
        assert 3 <= len(stats) <= 6 and k[-1] == "done"
        assert k.index("stats") < k.index("done") and k[-2] == "stats"   # one more at the end
        for d in stats:
            assert set(d) == {"tokens", "tokens_per_s"} and isinstance(d["tokens"], int)
        assert stats[-1] == {"tokens": 40, "tokens_per_s": 20.0}   # Ollama's own numbers at the end
        assert [d["tokens"] for d in stats] == sorted(d["tokens"] for d in stats)
        deltas = "".join(d["text"] for kind, d in evs if kind == "delta")
        done = evs[-1][1]
        assert deltas == done["answer"] == ANSWER
        assert done["generation"]["provider"] == "ollama" and done["generation"]["tokens_per_s"] == 20.0
    finally:
        s.shutdown(); s.server_close()


def test_stream_stats_for_a_model_that_streams_whole_replies():
    e = service()   # FakeModel: one piece
    evs = events(e.client.post("/v1/ask/stream", json={"question": LEAVE_Q}, headers=e.h()))
    stats = [d for kind, d in evs if kind == "stats"]
    assert stats and all(isinstance(d["tokens"], int) for d in stats)
    assert evs[-1][1]["generation"]["provider"] == "claude"


def test_extractive_stream_done_has_generation_and_the_same_fields_as_before():
    e = make_env()   # no model at all
    evs = events(e.client.post("/v1/ask/stream", json={"question": LEAVE_Q}, headers=e.h()))
    done = evs[-1][1]
    assert done["generator"] == "extractive" and done["generation"]["provider"] == "extractive"
    assert {"request_id", "answer", "refused", "reason", "cited", "generator", "fallback_reason",
            "sources", "timing_ms"} <= set(done)


def test_refusal_without_a_model_has_no_generation():
    e = make_env()
    b = ask_body(e.ask("What is the airspeed velocity of a swallow on Mars?"))
    if b["refused"]:
        assert "generation" not in b


# ---------- /v1/llm/status ----------
def status(e, sub="u-eng"):
    return e.client.get("/v1/llm/status", headers=e.h(sub))


def by_id(body):
    return {p["id"]: p for p in body["providers"]}


def test_status_with_ollama_up(mock):
    e = service(mock, extra={"gemini": FakeModel(["x"])})
    r = status(e)
    assert r.status_code == 200
    body = r.json()
    p = by_id(body)
    assert body["default"] == "claude" and [x["id"] for x in body["providers"]] == [
        "extractive", "gemini", "claude", "ollama"]
    assert p["extractive"] == {"id": "extractive", "available": True, "model": None, "reason": None}
    assert p["gemini"]["available"] is True and p["gemini"]["reason"] is None
    assert p["ollama"] == {"id": "ollama", "available": True, "model": "qwen2.5:7b-instruct", "reason": None,
                           "models": ["qwen2.5:7b-instruct"]}
    assert "127.0.0.1" not in r.text and "http" not in r.text   # no address, no key


def test_status_ollama_down_and_model_missing():
    dead = OllamaModel(base_url="http://127.0.0.1:1", retries=0)
    e = make_env(model=None, providers={"ollama": dead}, default_provider=None)
    t0 = time.monotonic()
    body = status(e).json()
    assert time.monotonic() - t0 < 5
    p = by_id(body)
    assert body["default"] == "extractive"
    assert p["ollama"]["available"] is False and p["ollama"]["reason"] == "not_running"
    assert p["claude"] == {"id": "claude", "available": False, "model": None, "reason": "not_configured"}
    s = Mock(tags=("llama3.2:3b",))
    try:
        e = service(s)
        p = by_id(status(e).json())["ollama"]
        assert p["available"] is False and p["reason"] == "model_not_installed" and p["models"] == []
    finally:
        s.shutdown(); s.server_close()


def test_status_needs_a_signed_in_active_user(mock):
    e = service(mock)
    assert e.client.get("/v1/llm/status").status_code == 401
    assert status(e, "u-off").status_code in (401, 403)


def test_unconfigured_ollama_cannot_be_asked_for(mock):
    e = service()   # no ollama
    assert by_id(status(e).json())["ollama"]["reason"] == "not_configured"
    assert e.ask(provider="ollama").status_code == 409



# ---------- review fixes: context size, loopback rules, deadline, daily cap, status, refusal, start-up ----------
def test_num_ctx_is_sent_and_clamped(mock):
    list(model_for(mock).stream("hi", prompt_version="v"))
    assert mock.chat_bodies[-1]["options"]["num_ctx"] == 8192
    list(model_for(mock, num_ctx=100).stream("hi", prompt_version="v"))
    assert mock.chat_bodies[-1]["options"]["num_ctx"] == 2048
    list(model_for(mock, num_ctx=10**9).stream("hi", prompt_version="v"))
    assert mock.chat_bodies[-1]["options"]["num_ctx"] == 131072
    assert OllamaModel.from_env({"OLLAMA_MODEL": "m", "OLLAMA_NUM_CTX": "4096"})._num_ctx == 4096


def test_warns_without_text_when_the_prompt_fills_the_context(caplog):
    s = Mock(final={"eval_count": 4, "eval_duration": 10**9, "prompt_eval_count": 2000})
    try:
        with caplog.at_level("WARNING", logger="atlas_ai.llm.ollama"):
            list(model_for(s, num_ctx=2048).stream("SECRET-PROMPT-TEXT", prompt_version="v"))
    finally:
        s.shutdown(); s.server_close()
    assert any("2000 of 2048" in r.getMessage() for r in caplog.records)
    assert "SECRET-PROMPT-TEXT" not in caplog.text and ANSWER not in caplog.text


def test_connection_that_opens_after_a_timeout_is_closed():
    release = threading.Event()

    class Slow(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            self.rfile.read(int(self.headers.get("Content-Length", 0)))
            release.wait(5)
            try:
                self.send_response(200); self.end_headers()
                self.wfile.write(b'{"message":{"content":"x"},"done":true}\n')
            except OSError:
                pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), Slow)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    m = OllamaModel(base_url=f"http://127.0.0.1:{srv.server_address[1]}", timeout_s=0.4, retries=0)
    closed, orig = [], m._connect

    def tracked(timeout):
        conn = orig(timeout)
        real_close = conn.close
        conn.close = lambda: (closed.append(1), real_close())[1]
        return conn

    m._connect = tracked
    try:
        with pytest.raises(ModelError):
            m.generate("hi", prompt_version="v")
        release.set()
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline and not closed:
            time.sleep(0.05)
        assert closed
    finally:
        release.set(); srv.shutdown(); srv.server_close()


def test_loopback_is_exact_and_localhost_connects_to_the_literal_address():
    assert OllamaModel(base_url="http://localhost:11434")._host == "127.0.0.1"
    assert OllamaModel(base_url="http://[::1]:11434")._host == "::1"
    for url in ("http://127.0.0.2:11434", "http://127.1:11434", "http://0.0.0.0:11434", "http://localhost.evil.com"):
        with pytest.raises(ModelError):
            OllamaModel(base_url=url)
    assert OllamaModel(base_url="http://localhost:1", allow_remote=True)._host == "localhost"


def test_ollama_gets_a_longer_whole_answer_deadline(monkeypatch):
    st = Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN)
    monkeypatch.delenv("OLLAMA_DEADLINE_S", raising=False)
    oll = OllamaModel()
    assert answer_window_s(oll, st) == 120.0
    assert answer_window_s(FakeModel(["x"]), st) == st.model_timeout_s
    monkeypatch.setenv("OLLAMA_DEADLINE_S", "30")
    assert answer_window_s(oll, st) == 30.0
    monkeypatch.setenv("OLLAMA_DEADLINE_S", "junk")
    assert answer_window_s(oll, st) == 120.0
    assert answer_window_s(oll, Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, model_timeout_s=300.0)) == 300.0


def test_ollama_does_not_spend_the_paid_daily_cap(mock):
    st = Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, daily_model_answers=1)
    e = service(mock, settings=st)
    for _ in range(3):   # more than the cap, all local
        assert ask_body(e.ask(provider="ollama"))["generation"]["provider"] == "ollama"
    assert ask_body(e.ask(provider="claude"))["generation"]["provider"] == "claude"   # cap still whole
    b = ask_body(e.ask(provider="claude"))
    assert b["generator"] == "extractive" and b["fallback_reason"] == "quota"


def test_ollama_failure_fallback_keeps_the_cap():
    s = Mock(chat_status=404)
    try:
        st = Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN, daily_model_answers=1)
        e = service(s, settings=st)
        assert ask_body(e.ask(provider="ollama"))["fallback_reason"] == "model_error"
        assert ask_body(e.ask(provider="claude"))["generation"]["provider"] == "claude"
    finally:
        s.shutdown(); s.server_close()


def test_status_lists_only_the_configured_model():
    s = Mock(tags=("qwen2.5:7b-instruct", "other:1b", "third:7b"))
    try:
        p = by_id(status(service(s)).json())["ollama"]
        assert p["models"] == ["qwen2.5:7b-instruct"] and "other:1b" not in json.dumps(p) and "third" not in json.dumps(p)
    finally:
        s.shutdown(); s.server_close()


def test_a_model_refusal_has_no_generation():
    e = make_env(model=FakeModel(["REFUSE"], repeat_last=True), providers={"claude": FakeModel(["REFUSE"], repeat_last=True)},
                 default_provider="claude")
    b = ask_body(e.ask())
    assert b["refused"] is True and "generation" not in b


def test_malformed_variable_of_an_unselected_provider_does_not_stop_startup():
    env = {"ATLAS_LLM": "claude", "ANTHROPIC_API_KEY": "k" * 20, "OLLAMA_MODEL": "m", "OLLAMA_TIMEOUT_S": "abc"}
    models, default = build_models(env)
    assert default == "claude" and set(models) == {"claude"}
    with pytest.raises(RuntimeError, match="Ollama setting rejected"):
        build_models({"ATLAS_LLM": "ollama", "OLLAMA_TIMEOUT_S": "abc"})
    with pytest.raises(RuntimeError):   # nothing chosen: every provider may become the default, so it still fails closed
        build_models({"OLLAMA_MODEL": "m", "OLLAMA_TIMEOUT_S": "abc"})


def test_status_shows_a_refused_gemini_key():
    class Refused(FakeModel):
        key_rejected = True

    e = make_env(model=None, providers={"gemini": Refused(["x"])}, default_provider="gemini")
    p = by_id(status(e).json())
    assert p["gemini"]["available"] is False and p["gemini"]["reason"] == "key_rejected"


def test_a_403_from_the_model_is_logged_as_key_rejected_and_answer_is_quoted():
    from atlas_ai.llm import ModelError

    class Refusing(FakeModel):
        def generate(self, *a, **k):
            raise ModelError("gemini http 403", status=403)

    e = make_env(model=Refusing(["x"]))
    body = e.ask("What is the laptop policy?").json()
    assert body["generator"] in ("extractive", None) and body["fallback_reason"] == "key_rejected"
