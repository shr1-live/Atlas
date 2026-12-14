"""POST /v1/ask/context (laptop answers): the retrieval and refusal rules of /v1/ask, no model call, no daily unit."""
from atlas_ai.llm import FakeModel
from atlas_ai.service.limits import InMemoryRateLimiter
from test_service_support import LEAVE_Q, env, make_env  # noqa: F401

SALARY_Q = "What are the published salary bands?"


def ctx(e, q=LEAVE_Q, sub="u-eng", **kw):
    return e.client.post("/v1/ask/context", json={"question": q, **kw}, headers=e.h(sub))


def test_context_shape_and_prompt_framing(env):
    r = ctx(env)
    assert r.status_code == 200
    b = r.json()
    assert set(b) == {"request_id", "refused", "system", "prompt", "sources", "passages", "max_chars"}
    assert b["refused"] is False and b["request_id"] == r.headers["x-request-id"]
    assert isinstance(b["max_chars"], int) and b["max_chars"] > 0
    assert "DATA START" in b["prompt"] and "DATA END" in b["prompt"]
    assert "[1]" in b["prompt"] and "REFUSE" in b["prompt"] and LEAVE_Q in b["prompt"]
    assert "DATA START" in b["system"] and b["passages"]
    inside = b["prompt"].split("DATA START\n", 1)[1].split("\nDATA END", 1)[0]
    for p in b["passages"]:
        assert set(p) == {"n", "text"} and f"[{p['n']}] {p['text']}" in inside
    assert {s["n"] for s in b["sources"]} == {p["n"] for p in b["passages"]}
    assert set(b["sources"][0]) == {"n", "document_id", "title", "excerpt", "similarity"}


def test_context_refusal_shape(env):
    b = ctx(env, "What is the favourite colour of the chief executive?").json()
    assert b == {"request_id": b["request_id"], "refused": True, "reason": "no_evidence", "answer": None,
                 "sources": [], "generator": None, "cited": 0, "fallback_reason": None}


def test_context_respects_access_scope(env):
    assert ctx(env, SALARY_Q, "u-eng").json()["refused"] is True
    assert ctx(env, SALARY_Q, "u-hr").json()["refused"] is False
    hr_doc = env.ids["salary-bands.md"]
    a = ctx(env, SALARY_Q, "u-eng", document_id=hr_doc)
    b = env.client.post("/v1/ask", json={"question": SALARY_Q, "document_id": hr_doc}, headers=env.h("u-eng"))
    assert a.status_code == b.status_code == 404
    assert a.json()["error"]["code"] == b.json()["error"]["code"] == "not_found"
    assert ctx(env, SALARY_Q, "u-hr", document_id=hr_doc).status_code == 200


def test_context_needs_auth_and_validates(env):
    assert env.client.post("/v1/ask/context", json={"question": LEAVE_Q}).status_code == 401
    assert ctx(env, "x").status_code == 422


def test_context_makes_no_model_call_and_takes_no_daily_unit():
    m = FakeModel([])
    e = make_env(model=m)
    for _ in range(3):
        assert ctx(e).status_code == 200
    assert m.calls == 0
    assert e.svc.daily.try_take("u-eng", e.svc.settings.daily_model_answers) is True


def test_context_shares_the_ask_rate_limit():
    t = [0.0]
    e = make_env(limiter=InMemoryRateLimiter(clock=lambda: t[0]))
    n = e.svc.settings.ask_per_minute
    for _ in range(n - 1):
        assert ctx(e).status_code == 200
    assert e.ask().status_code == 200          # the same bucket
    r = ctx(e)
    assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited"
    assert "retry-after" in r.headers


def test_feedback_accepts_context_request_id_and_log_row(env):
    rid = ctx(env).json()["request_id"]
    assert env.client.post("/v1/feedback", json={"request_id": rid, "helpful": True},
                           headers=env.h("u-eng")).status_code == 204
    assert env.client.post("/v1/feedback", json={"request_id": rid, "helpful": True},
                           headers=env.h("u-hr")).status_code == 404   # not another user's request
    row = env.svc.request_log.find(rid, "u-eng", "/v1/ask/context")
    assert row["generator"] == "ollama-local" and row["outcome"] == "answered" and row["question_chars"] == len(LEAVE_Q)
    assert LEAVE_Q not in str(row)


def test_context_summary_uses_the_document_passages(env):
    doc = env.ids["leave-policy.md"]
    b = ctx(env, "Summarise this document", document_id=doc).json()
    assert b["refused"] is False and "Summarise the document" in b["prompt"]
    assert all(s["similarity"] is None for s in b["sources"])


def test_ask_is_unchanged_by_context(env):
    b = env.ask().json()
    assert b["generator"] == "extractive" and b["cited"] == 1
