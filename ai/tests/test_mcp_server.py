from __future__ import annotations

import asyncio
import time

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from atlas_ai.mcp_server import (
    CORE_ROUTES,
    TOOL_TIMEOUT_SECONDS,
    ServerConfigurationError,
    create_server,
    main,
)

HITS = [
    {
        "chunk_id": "leave-policy:1",
        "doc_id": "leave-policy",
        "title": "Leave policy",
        "text": "Carry over is limited to five days.",
        "score": 0.91,
    },
    {
        "chunk_id": "leave-policy:2",
        "doc_id": "leave-policy",
        "title": "Leave policy",
        "text": "Requests need manager approval.",
        "score": 0.84,
    },
    {
        "chunk_id": "leave-policy:3",
        "doc_id": "leave-policy",
        "title": "Leave policy",
        "text": "Unused leave expires at year end.",
        "score": 0.77,
    },
]

BALANCES = {
    "caller-token": {"balance_days": 18.5, "year": 2026},
    "other-token": {"balance_days": 0.0, "year": 2026},
}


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


class FakeCoreClient:
    def __init__(self, balances: dict | None = None, error: Exception | None = None, delay: float = 0.0) -> None:
        self.balances = BALANCES if balances is None else balances
        self.error = error
        self.delay = delay
        self.calls: list[str] = []

    def get_leave_balance(self, user_token: str) -> dict:
        if self.delay:
            time.sleep(self.delay)
        self.calls.append(user_token)
        if self.error is not None:
            raise self.error
        return self.balances[user_token]


@pytest.fixture(autouse=True)
def clean_environment(monkeypatch):
    monkeypatch.delenv("ATLAS_MCP_USER_TOKEN", raising=False)
    monkeypatch.delenv("ATLAS_MCP_USER_ID", raising=False)
    monkeypatch.delenv("ATLAS_ENV", raising=False)


def make_server(search_backend=None, core_client=None, timeout=TOOL_TIMEOUT_SECONDS, environment="test"):
    return create_server(
        search_backend or FakeSearchBackend(),
        core_client or FakeCoreClient(),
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


def test_list_tools_exactly_two_both_read_only():
    tools = run_with_client(make_server(), lambda client: client.list_tools()).tools
    assert [tool.name for tool in tools] == ["search_documents", "check_leave_balance"]
    assert all(tool.annotations is not None and tool.annotations.readOnlyHint is True for tool in tools)
    assert all(tool.inputSchema["type"] == "object" for tool in tools)
    assert all(tool.outputSchema is not None for tool in tools)
    assert CORE_ROUTES == ("/leave/balance",)


def test_search_documents_good_call():
    backend = FakeSearchBackend()
    result = call(make_server(search_backend=backend), "search_documents", {"query": "carry over", "top_k": 2})
    assert result.isError is False
    payload = result.structuredContent
    assert payload["query"] == "carry over"
    assert payload["top_k"] == 2
    assert len(payload["results"]) == 2
    assert payload["results"][0]["title"] == "Leave policy"
    assert backend.calls == [("carry over", 2)]


def test_search_documents_missing_query():
    result = call(make_server(), "search_documents", {"top_k": 3})
    text = message(result)
    assert result.isError is True
    assert "query" in text.lower()
    assert "Traceback" not in text


def test_search_documents_wrong_type():
    result = call(make_server(), "search_documents", {"query": "leave", "top_k": "2"})
    text = message(result)
    assert result.isError is True
    assert "valid integer" in text
    assert "Traceback" not in text


def test_search_documents_top_k_500_rejected():
    result = call(make_server(), "search_documents", {"query": "leave", "top_k": 500})
    text = message(result)
    assert result.isError is True
    assert "less than or equal to 5" in text
    assert "Traceback" not in text


def test_unknown_tool_is_clean_mcp_error():
    result = call(make_server(), "approve_leave", {})
    text = message(result)
    assert result.isError is True
    assert "Unknown tool: approve_leave" in text
    assert "Traceback" not in text


def test_no_caller_identity_is_clean_mcp_error():
    core = FakeCoreClient()
    result = call(make_server(core_client=core), "check_leave_balance", {})
    text = message(result)
    assert result.isError is True
    assert "No caller identity configured" in text
    assert "Traceback" not in text
    assert core.calls == []


def test_other_user_id_argument_is_ignored(monkeypatch):
    monkeypatch.setenv("ATLAS_MCP_USER_TOKEN", "caller-token")
    monkeypatch.setenv("ATLAS_MCP_USER_ID", "other-token")
    core = FakeCoreClient()
    result = call(make_server(core_client=core), "check_leave_balance", {"user_id": "other-token"})
    assert result.isError is False
    assert result.structuredContent == {"balance_days": 18.5, "year": 2026}
    assert core.calls == ["caller-token"]


def test_check_leave_balance_good_call(monkeypatch):
    monkeypatch.setenv("ATLAS_MCP_USER_ID", "caller-token")
    core = FakeCoreClient()
    result = call(make_server(core_client=core), "check_leave_balance")
    assert result.isError is False
    assert result.structuredContent["balance_days"] == 18.5
    assert core.calls == ["caller-token"]


def test_core_api_down_clean_error_within_timeout(monkeypatch):
    monkeypatch.setenv("ATLAS_MCP_USER_TOKEN", "caller-token")
    core = FakeCoreClient(error=RuntimeError("secret backend detail"))
    start = time.perf_counter()
    result = call(make_server(core_client=core), "check_leave_balance")
    elapsed = time.perf_counter() - start
    text = message(result)
    assert result.isError is True
    assert "Core API unavailable" in text
    assert "secret backend detail" not in text
    assert "Traceback" not in text
    assert elapsed < 1.0


def test_slow_search_times_out_with_clean_error():
    backend = FakeSearchBackend(delay=0.3)
    start = time.perf_counter()
    result = call(make_server(search_backend=backend, timeout=0.05), "search_documents", {"query": "leave"})
    elapsed = time.perf_counter() - start
    text = message(result)
    assert result.isError is True
    assert "timed out after 0.05 seconds" in text
    assert "Traceback" not in text
    assert elapsed < 0.25


def test_create_server_refuses_production_environment():
    with pytest.raises(ServerConfigurationError, match="ATLAS_ENV=production"):
        make_server(environment="production")


def test_main_refuses_production_environment(monkeypatch, capsys):
    monkeypatch.setenv("ATLAS_ENV", "production")
    assert main([]) == 2
    assert "refuses to start" in capsys.readouterr().err


def test_main_rejects_http_transport_argument(capsys):
    assert main(["--transport", "streamable-http"]) == 2
    assert "stdio only" in capsys.readouterr().err
