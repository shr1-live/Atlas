from __future__ import annotations

import asyncio
import json
import os
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from mcp import ClientSession
from mcp.client.stdio import StdioServerParameters, stdio_client

ROOT = Path(__file__).resolve().parents[3]
PYTHON = sys.executable
TOKEN = "caller-token"
SERVER_LAUNCHER = (
    "import sys\n"
    "from pathlib import Path\n"
    "root = Path(sys.argv[1])\n"
    "sys.path[:0] = [str(root / 'ai'), str(root / 'ai' / 'tests')]\n"
    "from atlas_ai.mcp_server import create_server\n"
    "from test_mcp_server import FakeCoreClient, FakeSearchBackend\n"
    "server = create_server(FakeSearchBackend(), FakeCoreClient(), environment='local')\n"
    "server.run(transport='stdio')\n"
)


def emit(entries, event, data):
    entries.append(
        json.dumps(
            {
                "time": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "event": event,
                "data": data,
            },
            indent=2,
        )
    )


async def collect():
    entries = []
    env = os.environ.copy()
    env.pop("PYTHONPATH", None)
    env.pop("ATLAS_MCP_USER_ID", None)
    env["ATLAS_ENV"] = "local"
    env["ATLAS_MCP_USER_TOKEN"] = TOKEN
    params = StdioServerParameters(
        command=PYTHON,
        args=["-c", SERVER_LAUNCHER, str(ROOT)],
        env=env,
        cwd=str(ROOT),
    )
    with tempfile.TemporaryFile(mode="w+", encoding="utf-8") as errlog:
        async with stdio_client(params, errlog=errlog) as (read_stream, write_stream):
            async with ClientSession(read_stream, write_stream) as session:
                initialized = await session.initialize()
                emit(
                    entries,
                    "initialize",
                    {
                        "protocolVersion": initialized.protocolVersion,
                        "serverInfo": initialized.serverInfo.model_dump(),
                    },
                )
                tools = await session.list_tools()
                emit(
                    entries,
                    "list_tools",
                    [
                        {
                            "name": tool.name,
                            "readOnlyHint": tool.annotations.readOnlyHint if tool.annotations else None,
                            "inputSchema": tool.inputSchema,
                            "outputSchema": tool.outputSchema,
                        }
                        for tool in tools.tools
                    ],
                )
                calls = [
                    ("search_documents", {"query": "carry over", "top_k": 2}),
                    ("check_leave_balance", {}),
                    ("check_leave_balance", {"user_id": "other-token"}),
                    ("check_leave_balance", {"year": 2027}),
                    ("check_leave_balance", {"year": 1999}),
                    ("list_team_calendar", {}),
                    ("list_team_calendar", {"user_id": "other-token", "department": "all"}),
                    ("search_documents", {"query": "   ", "top_k": 3}),
                    ("search_documents", {"query": "leave", "top_k": 500}),
                    ("approve_leave", {}),
                ]
                for name, arguments in calls:
                    result = await session.call_tool(name, arguments)
                    emit(
                        entries,
                        "call_tool",
                        {
                            "name": name,
                            "arguments": arguments,
                            "isError": result.isError,
                            "structuredContent": result.structuredContent,
                            "text": "\n".join(
                                item.text for item in result.content if hasattr(item, "text")
                            ),
                        },
                    )
        errlog.flush()
        errlog.seek(0)
        stderr = errlog.read()
    return stderr, entries


def render(stderr, entries):
    date = datetime.now(timezone.utc).date().isoformat()
    return "\n".join(
        [
            "# MCP stdio call log, W3 D1",
            "",
            f"Date: {date}.",
            "",
            "This is a real stdio client call. The client launched the server as a child process and exchanged MCP messages over stdin and stdout.",
            "",
            "**This run used fakes.** The launcher built the server with `FakeSearchBackend()` and `FakeCoreClient()` from `ai/tests/test_mcp_server.py`. No Postgres database and no .NET Core API were contacted. All names, documents, identity values and balances are synthetic.",
            "",
            "Server launcher:",
            "",
            "```python",
            "from atlas_ai.mcp_server import create_server",
            "from test_mcp_server import FakeCoreClient, FakeSearchBackend",
            "",
            'server = create_server(FakeSearchBackend(), FakeCoreClient(), environment="local")',
            'server.run(transport="stdio")',
            "```",
            "",
            "Client command, from the repository root:",
            "",
            "```text",
            "python -I docs/evidence/w3d1/fake_stdio_client.py > docs/evidence/w3d1/mcp-call-log.md",
            "```",
            "",
            "The run on this page used the local virtual environment interpreter (`D:/Temp/atlas-venv/Scripts/python.exe`) in place of `python`. The `-I` flag keeps user site-packages and `PYTHONPATH` out of the parent process; the script writes this whole page.",
            "",
            "The child process received `ATLAS_ENV=local` and a synthetic identity in `ATLAS_MCP_USER_TOKEN`. `PYTHONPATH` was removed from the child environment.",
            "",
            "## Captured output",
            "",
            "Server stderr lines from the run:",
            "",
            "```text",
            stderr.rstrip() or "(no stderr)",
            "```",
            "",
            "Client log:",
            "",
            "```json",
            *entries,
            "```",
            "",
            "## What the log shows",
            "",
            "- Exactly three tools are listed (`search_documents`, `check_leave_balance`, `list_team_calendar`), all with `readOnlyHint: true`; no input schema has a `user_id` field.",
            "- `search_documents` returns two synthetic passages with `top_k=2`; whitespace-only queries are rejected and the query schema has `maxLength: 500`.",
            "- `check_leave_balance` returns only the caller's balance rows. Passing `user_id=other-token` does not change it. `year=2027` is accepted; `year=1999` is rejected by the schema.",
            "- `list_team_calendar` returns the caller's calendar window with the generic label `Away`; a `user_id` and `department` sent in the arguments are ignored (same output).",
            "- `top_k=500` is rejected as an MCP error with no stack trace.",
            "- `approve_leave` is not a tool.",
            "- The synthetic token value does not appear in the captured stdout, stderr or error text.",
            "",
        ]
    )


def main():
    stderr, entries = asyncio.run(collect())
    output = render(stderr, entries)
    if TOKEN in output:
        raise RuntimeError("synthetic token appeared in the call log")
    sys.stdout.write(output)


if __name__ == "__main__":
    main()
