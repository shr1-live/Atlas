from __future__ import annotations

import asyncio
import json
import os
import sys
from typing import Annotated, Any, NoReturn, Protocol
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

import anyio.to_thread
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, Field, StringConstraints

TOOL_TIMEOUT_SECONDS = 10.0
MAX_QUERY_LENGTH = 500
SERVER_NAME = "atlas-tools"
CORE_ROUTES: tuple[str, ...] = ("/leave/balance", "/team/calendar")
DEMO_ENVIRONMENTS = frozenset({"local", "test", "development"})
FORBIDDEN_ENVIRONMENTS = frozenset({"production", "prod"})
LOCAL_HTTP_HOSTS = frozenset({"localhost", "127.0.0.1"})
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


class CoreClientError(Exception):
    pass


class SearchBackend(Protocol):
    def search(self, query: str, top_k: int) -> list[dict[str, Any]]: ...


class CoreClient(Protocol):
    def get_leave_balance(self, user_token: str, year: int | None = None) -> list[dict[str, Any]]: ...

    def get_team_calendar(self, user_token: str) -> dict[str, Any]: ...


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


BALANCE_FIELDS = ("leave_type", "entitled_days", "used_days", "pending_days", "available_days")


class LeaveBalanceRow(BaseModel):
    # Only these five fields reach the model; any other field Core adds is dropped (extra="ignore").
    leave_type: str
    entitled_days: float
    used_days: float
    pending_days: float
    available_days: float


class LeaveBalanceResult(BaseModel):
    # Core's real reply is a list with one row per leave type (GET /api/v1/leave/balance).
    balances: list[LeaveBalanceRow]


class TeamLeaveEntry(BaseModel):
    display_name: str
    label: str  # generic ("Away"); colleagues never see the leave type
    is_me: bool
    start_date: str
    end_date: str
    half_day: str | None = None
    working_days: float


class TeamCalendarResult(BaseModel):
    # Core already limits this to approved leave in the caller's own departments; the tool adds no scope of its own.
    window_start: str
    window_end: str
    entries: list[TeamLeaveEntry]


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


class _RefuseRedirects(HTTPRedirectHandler):
    def redirect_request(
        self,
        req: Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> NoReturn:
        raise URLError("redirect refused")


class HttpCoreClient:
    def __init__(self, base_url: str, timeout_seconds: float = TOOL_TIMEOUT_SECONDS) -> None:
        parsed = urlparse(base_url)
        if not parsed.hostname or not (
            parsed.scheme == "https"
            or (parsed.scheme == "http" and parsed.hostname in LOCAL_HTTP_HOSTS)
        ):
            raise ServerConfigurationError(
                "ATLAS_CORE_URL must use https; http is allowed only for localhost or 127.0.0.1"
            )
        self._base_url = base_url.rstrip("/")
        self._timeout_seconds = _effective_timeout(timeout_seconds)
        self._opener = build_opener(_RefuseRedirects())

    def get_leave_balance(self, user_token: str, year: int | None = None) -> list[dict[str, Any]]:
        # No year: Core answers for the current year. The year is a plain integer, never user text.
        payload = self._get(CORE_ROUTES[0], user_token, {"year": year} if year is not None else None)
        if not isinstance(payload, list) or not all(isinstance(row, dict) for row in payload):
            raise CoreClientError("Core API returned an invalid response")
        return payload

    def get_team_calendar(self, user_token: str) -> dict[str, Any]:
        payload = self._get(CORE_ROUTES[1], user_token)
        if not isinstance(payload, dict):
            raise CoreClientError("Core API returned an invalid response")
        return payload

    def _get(self, route: str, user_token: str, query: dict[str, int] | None = None) -> Any:
        request = Request(
            f"{self._base_url}{route}" + (f"?{urlencode(query)}" if query else ""),
            headers={"Authorization": f"Bearer {user_token}"},
            method="GET",
        )
        try:
            with self._opener.open(request, timeout=self._timeout_seconds) as response:
                payload = json.load(response)
        except (HTTPError, URLError, TimeoutError, OSError, ValueError):
            raise CoreClientError("Core API unavailable") from None
        return payload


def _effective_timeout(timeout_seconds: float) -> float:
    return min(timeout_seconds, TOOL_TIMEOUT_SECONDS)


def _normalized_environment(environment: str | None) -> str:
    return (environment or "").strip().lower()


def _check_environment(environment: str | None) -> None:
    if _normalized_environment(environment) in FORBIDDEN_ENVIRONMENTS:
        raise ServerConfigurationError("Atlas MCP server refuses to start with ATLAS_ENV=production")


def _caller_token(environment: str | None) -> str:
    token = os.environ.get("ATLAS_MCP_USER_TOKEN", "").strip()
    if token:
        return token
    user_id = os.environ.get("ATLAS_MCP_USER_ID", "").strip()
    if not user_id:
        raise ServerConfigurationError("No caller identity configured")
    normalized = _normalized_environment(environment)
    if normalized and normalized not in DEMO_ENVIRONMENTS:
        raise ServerConfigurationError(
            "ATLAS_MCP_USER_ID is demo-only; set ATLAS_ENV to local, test or development"
        )
    return user_id


async def _call_core(core_client: CoreClient, user_token: str, method: str = "get_leave_balance", *args: Any) -> Any:
    try:
        return await anyio.to_thread.run_sync(
            getattr(core_client, method),
            user_token,
            *args,
            abandon_on_cancel=True,
        )
    except TimeoutError:
        raise CoreClientError("Core API unavailable") from None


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
    resolved_environment = os.environ.get("ATLAS_ENV") if environment is None else environment
    _check_environment(resolved_environment)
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

    @server.tool(name="check_leave_balance", annotations=READ_ONLY, structured_output=True)
    async def check_leave_balance(
        year: Annotated[int | None, Field(strict=True, ge=2000, le=2100)] = None,
    ) -> LeaveBalanceResult:
        try:
            token = _caller_token(resolved_environment)
        except ServerConfigurationError as exc:
            raise ToolError(str(exc)) from None
        try:
            balance = await asyncio.wait_for(
                _call_core(core_client, token, "get_leave_balance", *(() if year is None else (year,))),
                timeout=effective_timeout,
            )
        except TimeoutError:
            raise ToolError(f"check_leave_balance timed out after {effective_timeout:g} seconds") from None
        except CoreClientError as exc:
            raise ToolError(f"check_leave_balance failed: {exc}") from None
        except Exception:
            raise ToolError("check_leave_balance failed: Core API unavailable") from None
        try:
            if not isinstance(balance, list):
                raise ValueError("balance reply is not a list")
            return LeaveBalanceResult(balances=[LeaveBalanceRow(**row) for row in balance])
        except Exception:
            raise ToolError("check_leave_balance failed: Core API returned invalid data") from None

    @server.tool(name="list_team_calendar", annotations=READ_ONLY, structured_output=True)
    async def list_team_calendar() -> TeamCalendarResult:
        try:
            token = _caller_token(resolved_environment)
        except ServerConfigurationError as exc:
            raise ToolError(str(exc)) from None
        try:
            calendar = await asyncio.wait_for(
                _call_core(core_client, token, "get_team_calendar"),
                timeout=effective_timeout,
            )
        except TimeoutError:
            raise ToolError(f"list_team_calendar timed out after {effective_timeout:g} seconds") from None
        except CoreClientError as exc:
            raise ToolError(f"list_team_calendar failed: {exc}") from None
        except Exception:
            raise ToolError("list_team_calendar failed: Core API unavailable") from None
        try:
            return TeamCalendarResult(
                window_start=calendar["from"],
                window_end=calendar["to"],
                entries=[TeamLeaveEntry(**entry) for entry in calendar["entries"]],
            )
        except Exception:
            raise ToolError("list_team_calendar failed: Core API returned invalid data") from None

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
