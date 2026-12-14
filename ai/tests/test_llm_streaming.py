"""Model.stream(): the one-piece default, FakeModel word pieces, and GeminiModel over SSE
(fake stream transport, no live call)."""
import pytest

from atlas_ai.llm import FakeModel, GeminiModel, ModelError, ModelResult, stream_of
from atlas_ai.llm import gemini as gem_mod

KEY = "test-key-not-real"


class OnlyGenerate:
    """A model with generate() and no stream(): the default must still work."""
    name = "plain"

    def generate(self, prompt, *, prompt_version, passages=(), deadline=None):
        return ModelResult("whole answer [1]", self.name, prompt_version, 3, 4, 0.0, 0.0, "ok")


def test_default_stream_is_one_piece_then_the_result():
    *pieces, res = list(stream_of(OnlyGenerate(), "p", prompt_version="v"))
    assert pieces == ["whole answer [1]"] and res.tokens_out == 4


def test_fake_stream_pieces_join_to_the_reply():
    m = FakeModel(["Each employee gets 25 days [1]."])
    *pieces, res = list(m.stream("p", prompt_version="v"))
    assert len(pieces) == 6 and "".join(pieces) == res.text and m.calls == 1


def test_fake_stream_raises_scripted_errors():
    with pytest.raises(ModelError):
        list(FakeModel([ModelError("x")]).stream("p", prompt_version="v"))


class StreamServer:
    def __init__(self, *replies):
        self.replies, self.calls, self.closed = list(replies), [], 0

    def __call__(self, url, headers, body, timeout):
        self.calls.append((url, headers, body))
        status, chunks = self.replies.pop(0) if len(self.replies) > 1 else self.replies[0]
        server = self

        def gen():
            try:
                yield from chunks
            finally:
                server.closed += 1
        return status, gen()


def chunk(text, usage=None):
    d = {"candidates": [{"content": {"parts": [{"text": text}]}}]}
    if usage:
        d["usageMetadata"] = usage
    return d


def gem(srv, **kw):
    return GeminiModel(api_key=KEY, model_id="gm-1", stream_transport=srv, sleep=lambda s: None, **kw)


def test_gemini_stream_pieces_tokens_and_url():
    srv = StreamServer((200, [chunk("Each employee "), chunk("gets 25 days [1].",
                                                             {"promptTokenCount": 50, "candidatesTokenCount": 7})]))
    *pieces, res = list(gem(srv).stream("p", prompt_version="v"))
    assert pieces == ["Each employee ", "gets 25 days [1]."]
    assert res.text == "Each employee gets 25 days [1]." and res.tokens_in == 50 and res.tokens_out == 7
    url, headers, body = srv.calls[0]
    assert url == gem_mod.STREAM_URL.format(model="gm-1") and url.endswith("alt=sse")
    assert headers["x-goog-api-key"] == KEY and b"responseMimeType" not in body
    assert srv.closed == 1


def test_gemini_stream_retries_before_the_first_piece():
    srv = StreamServer((503, []), (200, [chunk("ok [1]")]))
    *_, res = list(gem(srv).stream("p", prompt_version="v"))
    assert res.outcome == "retried_ok" and len(srv.calls) == 2


def test_gemini_stream_4xx_is_not_retried():
    srv = StreamServer((400, []))
    with pytest.raises(ModelError) as e:
        list(gem(srv).stream("p", prompt_version="v"))
    assert e.value.status == 400 and len(srv.calls) == 1


def test_gemini_stream_breaker_opens():
    srv = StreamServer((500, []))
    m = gem(srv, retries=0, breaker_failures=2)
    for _ in range(2):
        with pytest.raises(ModelError):
            list(m.stream("p", prompt_version="v"))
    with pytest.raises(ModelError, match="circuit open"):
        list(m.stream("p", prompt_version="v"))
    assert len(srv.calls) == 2


def test_gemini_stream_broken_connection_is_a_model_error():
    def broken():
        yield chunk("Each ")
        raise ConnectionResetError()

    class Srv(StreamServer):
        def __call__(self, url, headers, body, timeout):
            self.calls.append(url)
            return 200, broken()

    with pytest.raises(ModelError):
        list(gem(Srv()).stream("p", prompt_version="v"))


def test_gemini_stream_early_close_releases_the_connection():
    srv = StreamServer((200, [chunk("a "), chunk("b "), chunk("c")]))
    g = gem(srv).stream("p", prompt_version="v")
    assert next(g) == "a "
    g.close()
    assert srv.closed == 1
