from __future__ import annotations

import asyncio
import json
import os
import sys
from typing import Annotated, Any, Protocol
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import anyio.to_thread
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field

TOOL_TIMEOUT_SECONDS = 10.0
SERVER_NAME = "atlas-tools"
CORE_ROUTES: tuple[str, ...] = ("/leave/balance",)
READ_ONLY = ToolAnnotations(
    readOnlyHint=True,
    destructiveHint=False,
    idempotentHint=True,
    openWorldHint=False,
)


class ServerConfigurationError(Exception):
    pass


class CoreClientError(Exception):
    pass


class SearchBackend(Protocol):
    def search(self, query: str, top_k: int) -> list[dict[str, Any]]: ...


class CoreClient(Protocol):
    def get_leave_balance(self, user_token: str) -> dict[str, Any]: ...


class SearchHit(BaseModel):
    chunk_id: str
    doc_id: str
    title: str
    text: str
    score: float


class SearchResult(BaseModel):
    query: str
    top_k: int
    results: list[SearchHit]


class LeaveBalanceResult(BaseModel):
    balance_days: float
    year: int


class VectorLabSearchAdapter:
    def __init__(self, lab: Any) -> None:
        self._lab = lab

    def search(self, query: str, top_k: int) -> list[dict[str, Any]]:
        hits, _timing = self._lab.search(query, k=top_k)
        return [
            {
                "chunk_id": item.chunk_id,
                "doc_id": item.doc_id,
                "title": item.title,
                "text": item.text,
                "score": item.score,
            }
            for item in hits
        ]


class HttpCoreClient:
    def __init__(self, base_url: str, timeout_seconds: float = TOOL_TIMEOUT_SECONDS) -> None:
        self._base_url = base_url.rstrip("/")
        self._timeout_seconds = min(timeout_seconds, TOOL_TIMEOUT_SECONDS)

    def get_leave_balance(self, user_token: str) -> dict[str, Any]:
        request = Request(
            f"{self._base_url}{CORE_ROUTES[0]}",
            headers={"Authorization": f"Bearer {user_token}"},
            method="GET",
        )
        try:
            with urlopen(request, timeout=self._timeout_seconds) as response:
                payload = json.load(response)
        except (HTTPError, URLError, TimeoutError, OSError, ValueError):
            raise CoreClientError("Core API unavailable") from None
        if not isinstance(payload, dict):
            raise CoreClientError("Core API returned an invalid response")
        return payload


def _check_environment(environment: str | None) -> None:
    if (environment or "").strip().lower() == "production":
        raise ServerConfigurationError("Atlas MCP server refuses to start with ATLAS_ENV=production")


def _caller_token() -> str:
    token = os.environ.get("ATLAS_MCP_USER_TOKEN", "").strip()
    if token:
        return token
    user_id = os.environ.get("ATLAS_MCP_USER_ID", "").strip()
    if user_id:
        return user_id
    raise ServerConfigurationError("No caller identity configured")


def default_search_backend() -> VectorLabSearchAdapter:
    url = os.environ.get("VECTOR_LAB_DB_URL", "").strip()
    if not url:
        raise ServerConfigurationError("Set VECTOR_LAB_DB_URL to start the real search backend")
    from vector_lab.app.engine import VectorLab

    return VectorLabSearchAdapter(VectorLab(url, owner="atlas"))


def default_core_client() -> HttpCoreClient:
    base_url = os.environ.get("ATLAS_CORE_URL", "").strip()
    if not base_url:
        raise ServerConfigurationError("Set ATLAS_CORE_URL to start the Core client")
    return HttpCoreClient(base_url)


def create_server(
    search_backend: SearchBackend,
    core_client: CoreClient,
    *,
    timeout_seconds: float = TOOL_TIMEOUT_SECONDS,
    environment: str | None = None,
) -> FastMCP:
    _check_environment(os.environ.get("ATLAS_ENV") if environment is None else environment)
    server = FastMCP(SERVER_NAME, instructions="Read-only Atlas tools for synthetic data.")

    @server.tool(name="search_documents", annotations=READ_ONLY, structured_output=True)
    async def search_documents(
        query: Annotated[str, Field(strict=True, min_length=1)],
        top_k: Annotated[int, Field(strict=True, ge=1, le=5)] = 3,
    ) -> SearchResult:
        try:
            hits = await asyncio.wait_for(
                anyio.to_thread.run_sync(search_backend.search, query, top_k, abandon_on_cancel=True),
                timeout=timeout_seconds,
            )
        except TimeoutError:
            raise ToolError(f"search_documents timed out after {timeout_seconds:g} seconds") from None
        except Exception:
            raise ToolError("search_documents failed: search backend unavailable") from None
        try:
            return SearchResult(query=query, top_k=top_k, results=[SearchHit(**hit) for hit in hits])
        except Exception:
            raise ToolError("search_documents failed: backend returned invalid data") from None

    @server.tool(name="check_leave_balance", annotations=READ_ONLY, structured_output=True)
    async def check_leave_balance() -> LeaveBalanceResult:
        try:
            token = _caller_token()
        except ServerConfigurationError as exc:
            raise ToolError(str(exc)) from None
        try:
            balance = await asyncio.wait_for(
                anyio.to_thread.run_sync(core_client.get_leave_balance, token, abandon_on_cancel=True),
                timeout=timeout_seconds,
            )
        except TimeoutError:
            raise ToolError(f"check_leave_balance timed out after {timeout_seconds:g} seconds") from None
        except Exception:
            raise ToolError("check_leave_balance failed: Core API unavailable") from None
        try:
            return LeaveBalanceResult(**balance)
        except Exception:
            raise ToolError("check_leave_balance failed: Core API returned invalid data") from None

    return server


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args:
        print("Atlas MCP server is stdio only and accepts no arguments", file=sys.stderr)
        return 2
    try:
        _check_environment(os.environ.get("ATLAS_ENV"))
        server = create_server(default_search_backend(), default_core_client())
    except ServerConfigurationError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    server.run(transport="stdio")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
