"""llama.cpp server provider against a local stand-in server (no model is downloaded in tests)."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from atlas_ai.llm import LlamaCppModel, ModelError, ModelResult
from atlas_ai.service.ask import answer_window_s, spends_daily_cap
from atlas_ai.service.config import Settings
from atlas_ai.service.main import build_models
from test_service_support import LEAVE_Q, make_env


@pytest.fixture
def server():
    state = {"lines": [], "status": 200, "seen": None}

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a): pass
        def do_GET(self):
            self.send_response(state["status"]); self.end_headers(); self.wfile.write(b"{}")
        def do_POST(self):
            state["seen"] = (self.path, json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            self.send_response(state["status"]); self.end_headers()
            for line in state["lines"]:
                self.wfile.write(line.encode() + b"\n\n")
    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    state["url"] = f"http://127.0.0.1:{srv.server_port}"
    yield state
    srv.shutdown()


def say(*pieces, end=True):
    out = ["data: " + json.dumps({"choices": [{"delta": {"content": p}}]}) for p in pieces]
    out.append("data: " + json.dumps({"choices": [], "usage": {"prompt_tokens": 11, "completion_tokens": 5}}))
    return out + (["data: [DONE]"] if end else [])


def test_an_answer_through_the_whole_service(server):
    server["lines"] = say("Each employee gets ", "25 paid annual leave days [1].")
    e = make_env(model=LlamaCppModel("bonsai-27b-q2", server["url"]))
    b = e.ask(LEAVE_Q).json()
    assert b["answer"] == "Each employee gets 25 paid annual leave days [1]." and b["generation"]["provider"] == "llamacpp"
    path, body = server["seen"]
    assert path == "/v1/chat/completions" and body["messages"][0]["role"] == "system" and body["temperature"] == 0
    status = {p["id"]: p for p in e.client.get("/v1/llm/status", headers=e.h()).json()["providers"]}
    assert status["llamacpp"]["available"] is True
    server["status"] = 503
    status = {p["id"]: p for p in e.client.get("/v1/llm/status", headers=e.h()).json()["providers"]}
    assert status["llamacpp"]["reason"] == "not_running"


def test_tokens_and_no_daily_cap(server):
    server["lines"] = say("a", "b")
    m = LlamaCppModel("x", server["url"])
    r = [x for x in m.stream("p", prompt_version="v") if isinstance(x, ModelResult)][0]
    assert (r.text, r.tokens_in, r.tokens_out) == ("ab", 11, 5)
    assert not spends_daily_cap(m) and answer_window_s(m, Settings()) >= 120


@pytest.mark.parametrize("lines,status", [(say("half", end=False), 200), (["data: {bad"], 200), (['data: {"error":{"message":"SECRET"}}'], 200),
                                          (['data: {"choices":[{"delta":{"content":"You get 25 days but only if"}}]}',
                                            'data: {"choices":[{"delta":{},"finish_reason":"length"}]}', "data: [DONE]"], 200),
                                          (say(), 200), ([], 500)])
def test_a_broken_reply_is_an_error_not_an_answer(server, lines, status):
    server.update(lines=lines, status=status)
    with pytest.raises(ModelError) as e:
        LlamaCppModel("x", server["url"]).generate("p", prompt_version="v")
    assert "SECRET" not in str(e.value)


@pytest.mark.parametrize("url", ["http://10.0.0.5:8080", "http://example.com", "file:///etc/passwd", "http://127.0.0.1:8080/x"])
def test_only_this_machine(url):
    with pytest.raises(ModelError) as e:
        LlamaCppModel("x", url)
    assert "OLLAMA" not in str(e.value)


def test_chosen_only_by_env():
    assert "llamacpp" not in build_models({})[0]
    models, default = build_models({"ATLAS_LLM": "llamacpp", "LLAMACPP_MODEL": "bonsai"})
    assert default == "llamacpp" and models["llamacpp"].name == "bonsai"
    with pytest.raises(RuntimeError, match="LLAMACPP_MODEL"):
        build_models({"ATLAS_LLM": "llamacpp"})
