from __future__ import annotations

import asyncio
import os
import sys
from typing import Annotated, Any, Protocol

import anyio.to_thread
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field, StringConstraints

TOOL_TIMEOUT_SECONDS = 10.0
MAX_QUERY_LENGTH = 500
SERVER_NAME = "atlas-tools"
FORBIDDEN_ENVIRONMENTS = frozenset({"production", "prod"})
READ_ONLY = ToolAnnotations(
    readOnlyHint=True,
    destructiveHint=False,
    idempotentHint=True,
    openWorldHint=False,
)
QueryText = Annotated[
    str,
    StringConstraints(
        strict=True,
        strip_whitespace=True,
        min_length=1,
        max_length=MAX_QUERY_LENGTH,
    ),
]


class ServerConfigurationError(Exception):
    pass


class SearchBackend(Protocol):
    def search(self, query: str, top_k: int) -> list[dict[str, Any]]: ...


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


def _effective_timeout(timeout_seconds: float) -> float:
    return min(timeout_seconds, TOOL_TIMEOUT_SECONDS)


def _check_environment(environment: str | None) -> None:
    if (environment or "").strip().lower() in FORBIDDEN_ENVIRONMENTS:
        raise ServerConfigurationError("Atlas MCP server refuses to start with ATLAS_ENV=production")


def default_search_backend() -> VectorLabSearchAdapter:
    url = os.environ.get("VECTOR_LAB_DB_URL", "").strip()
    if not url:
        raise ServerConfigurationError("Set VECTOR_LAB_DB_URL to start the real search backend")
    from vector_lab.app.engine import VectorLab

    return VectorLabSearchAdapter(VectorLab(url, owner="atlas"))


def create_server(
    search_backend: SearchBackend,
    *,
    timeout_seconds: float = TOOL_TIMEOUT_SECONDS,
    environment: str | None = None,
) -> FastMCP:
    _check_environment(os.environ.get("ATLAS_ENV") if environment is None else environment)
    effective_timeout = _effective_timeout(timeout_seconds)
    server = FastMCP(SERVER_NAME, instructions="Read-only Atlas tools for synthetic data.")

    @server.tool(name="search_documents", annotations=READ_ONLY, structured_output=True)
    async def search_documents(
        query: Annotated[QueryText, Field(strict=True)],
        top_k: Annotated[int, Field(strict=True, ge=1, le=5)] = 3,
    ) -> SearchResult:
        try:
            hits = await asyncio.wait_for(
                anyio.to_thread.run_sync(search_backend.search, query, top_k, abandon_on_cancel=True),
                timeout=effective_timeout,
            )
        except TimeoutError:
            raise ToolError(f"search_documents timed out after {effective_timeout:g} seconds") from None
        except Exception:
            raise ToolError("search_documents failed: search backend unavailable") from None
        try:
            return SearchResult(query=query, top_k=top_k, results=[SearchHit(**hit) for hit in hits])
        except Exception:
            raise ToolError("search_documents failed: backend returned invalid data") from None

    return server


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args:
        print("Atlas MCP server is stdio only and accepts no arguments", file=sys.stderr)
        return 2
    try:
        _check_environment(os.environ.get("ATLAS_ENV"))
        server = create_server(default_search_backend())
    except ServerConfigurationError as exc:
        print(str(exc), file=sys.stderr)
        return 2
    server.run(transport="stdio")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
