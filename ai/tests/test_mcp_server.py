from __future__ import annotations

import asyncio
import time
from dataclasses import dataclass

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from atlas_ai.mcp_server import (
    MAX_QUERY_LENGTH,
    TOOL_TIMEOUT_SECONDS,
    ServerConfigurationError,
    VectorLabSearchAdapter,
    _effective_timeout,
    create_server,
    main,
)

HITS = [
    {
        "chunk_id": "laptop-policy:1",
        "doc_id": "laptop-policy",
        "title": "Laptop policy",
        "text": "A returned laptop is wiped within seven days.",
        "score": 0.91,
    },
    {
        "chunk_id": "laptop-policy:2",
        "doc_id": "laptop-policy",
        "title": "Laptop policy",
        "text": "Lost laptops are reported to IT the same day.",
        "score": 0.84,
    },
    {
        "chunk_id": "laptop-policy:3",
        "doc_id": "laptop-policy",
        "title": "Laptop policy",
        "text": "Personal software needs IT approval.",
        "score": 0.77,
    },
]


class FakeSearchBackend:
    def __init__(self, hits: list[dict] | None = None, delay: float = 0.0) -> None:
        self.hits = HITS if hits is None else hits
        self.delay = delay
        self.calls: list[tuple[str, int]] = []

    def search(self, query: str, top_k: int) -> list[dict]:
        if self.delay:
            time.sleep(self.delay)
        self.calls.append((query, top_k))
        return self.hits[:top_k]


@dataclass
class FakeLabHit:
    chunk_id: str
    doc_id: str
    title: str
    text: str
    score: float


class FakeLab:
    def __init__(self, hits: list[FakeLabHit]) -> None:
        self.hits = hits
        self.calls: list[tuple[str, int]] = []

    def search(self, query: str, k: int) -> tuple[list[FakeLabHit], dict]:
        self.calls.append((query, k))
        return self.hits[:k], {"elapsed_ms": 1}


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    monkeypatch.delenv("ATLAS_ENV", raising=False)


def make_server(search_backend=None, timeout=TOOL_TIMEOUT_SECONDS, environment="test"):
    return create_server(
        search_backend or FakeSearchBackend(),
        timeout_seconds=timeout,
        environment=environment,
    )


def run_with_client(server, operation):
    async def run():
        async with create_connected_server_and_client_session(server) as client:
            return await operation(client)

    return asyncio.run(run())


def call(server, name, arguments=None):
    async def operation(client):
        return await client.call_tool(name, arguments or {})

    return run_with_client(server, operation)


def message(result):
    return "\n".join(item.text for item in result.content if hasattr(item, "text"))


@pytest.mark.threat
def test_list_tools_is_exactly_search_documents_and_read_only():
    tools = run_with_client(make_server(), lambda client: client.list_tools()).tools
    assert [tool.name for tool in tools] == ["search_documents"]
    assert all(tool.annotations is not None and tool.annotations.readOnlyHint is True for tool in tools)
    assert all(tool.inputSchema["type"] == "object" for tool in tools)
    assert all(tool.outputSchema is not None for tool in tools)
    assert tools[0].inputSchema["properties"]["query"]["maxLength"] == MAX_QUERY_LENGTH
    assert not any("approve" in tool.name or "reject" in tool.name or "submit" in tool.name for tool in tools)


def test_unknown_tool_is_clean_mcp_error():
    result = call(make_server(), "delete_document", {})
    text = message(result)
    assert result.isError is True
    assert "Unknown tool: delete_document" in text
    assert "Traceback" not in text


def test_search_documents_good_call():
    backend = FakeSearchBackend()
    result = call(make_server(search_backend=backend), "search_documents", {"query": "returned laptop", "top_k": 2})
    assert result.isError is False
    payload = result.structuredContent
    assert payload["query"] == "returned laptop"
    assert payload["top_k"] == 2
    assert len(payload["results"]) == 2
    assert payload["results"][0]["title"] == "Laptop policy"
    assert backend.calls == [("returned laptop", 2)]


def test_search_documents_strips_query():
    backend = FakeSearchBackend()
    result = call(make_server(search_backend=backend), "search_documents", {"query": "  returned laptop \n", "top_k": 2})
    assert result.isError is False
    assert result.structuredContent["query"] == "returned laptop"
    assert backend.calls == [("returned laptop", 2)]


@pytest.mark.parametrize("query", ["", "   ", "\n\t "])
def test_search_documents_rejects_empty_query(query):
    backend = FakeSearchBackend()
    result = call(make_server(search_backend=backend), "search_documents", {"query": query})
    text = message(result)
    assert result.isError is True
    assert "at least 1 character" in text
    assert "Traceback" not in text
    assert backend.calls == []


def test_search_documents_rejects_query_over_500_characters():
    result = call(make_server(), "search_documents", {"query": "a" * (MAX_QUERY_LENGTH + 1)})
    text = message(result)
    assert result.isError is True
    assert "at most 500 characters" in text
    assert "Traceback" not in text


def test_search_documents_missing_query():
    result = call(make_server(), "search_documents", {"top_k": 3})
    text = message(result)
    assert result.isError is True
    assert "query" in text.lower()
    assert "Traceback" not in text


def test_search_documents_wrong_type():
    result = call(make_server(), "search_documents", {"query": "laptop", "top_k": "2"})
    text = message(result)
    assert result.isError is True
    assert "valid integer" in text
    assert "Traceback" not in text


def test_search_documents_top_k_500_rejected():
    result = call(make_server(), "search_documents", {"query": "laptop", "top_k": 500})
    text = message(result)
    assert result.isError is True
    assert "less than or equal to 5" in text
    assert "Traceback" not in text


def test_slow_search_times_out_with_clean_error():
    backend = FakeSearchBackend(delay=0.3)
    result = call(make_server(search_backend=backend, timeout=0.05), "search_documents", {"query": "laptop"})
    text = message(result)
    assert result.isError is True
    assert "timed out after 0.05 seconds" in text
    assert "Traceback" not in text


def test_effective_timeout_is_clamped():
    assert _effective_timeout(60) == TOOL_TIMEOUT_SECONDS
    assert _effective_timeout(3) == 3


@pytest.mark.parametrize("value", ["Production", " production ", "PRODUCTION", "prod", " PROD "])
def test_create_server_refuses_production_environment(value):
    with pytest.raises(ServerConfigurationError, match="ATLAS_ENV=production"):
        make_server(environment=value)


@pytest.mark.parametrize("value", ["Production", " production ", "PRODUCTION"])
def test_main_refuses_production_environment(monkeypatch, capsys, value):
    monkeypatch.setenv("ATLAS_ENV", value)
    assert main([]) == 2
    assert "refuses to start" in capsys.readouterr().err


def test_create_server_environment_override_is_test_only(monkeypatch):
    monkeypatch.setenv("ATLAS_ENV", "production")
    assert make_server(environment="test") is not None


def test_vector_lab_adapter_with_fake_lab():
    lab = FakeLab([FakeLabHit(**HITS[0]), FakeLabHit(**HITS[1])])
    adapter = VectorLabSearchAdapter(lab)
    assert adapter.search("returned laptop", 2) == HITS[:2]
    assert lab.calls == [("returned laptop", 2)]


def test_search_documents_malformed_backend_response():
    backend = FakeSearchBackend(hits=[{"chunk_id": "laptop-policy:1"}])
    result = call(make_server(search_backend=backend), "search_documents", {"query": "laptop"})
    text = message(result)
    assert result.isError is True
    assert "backend returned invalid data" in text
    assert "Traceback" not in text


def test_main_rejects_http_transport_argument(capsys):
    assert main(["--transport", "streamable-http"]) == 2
    assert "stdio only" in capsys.readouterr().err
