# Atlas MCP server

The Atlas MCP server is local and uses stdio only. HTTP transport was cut in decision D-048. The server name is `atlas-tools`.

## Tools

| Tool | Arguments | Result | Notes |
|---|---|---|---|
| `search_documents` | `query` (string), `top_k` (integer 1 to 5, default 3) | Matching synthetic document passages | Calls the `vector_lab` code through `VectorLabSearchAdapter`. Real search needs Postgres. |
| `check_leave_balance` | none | Caller's leave balance | Calls the Core client with `GET /leave/balance`. It uses the caller's token only. |

Both tools are marked `readOnlyHint: true`. There is no write tool and no approval tool. A `user_id` sent in tool arguments is ignored. Each call has a 10 second timeout. Errors come back as MCP errors without stack traces.

## Identity and startup

The server reads caller identity from `ATLAS_MCP_USER_TOKEN`. If that is empty, it uses `ATLAS_MCP_USER_ID`. If neither is set, tool calls return a clean MCP error. The server refuses to start when `ATLAS_ENV=production`.

Real search needs `VECTOR_LAB_DB_URL`. Real balance calls need `ATLAS_CORE_URL`. Keep those values in local host settings, not in the repository. Never read `.env` files for this server.

## Claude Code

Install the pinned packages in the virtual environment:

```powershell
D:/Temp/atlas-venv/Scripts/python.exe -m pip install -r ai/requirements.txt
```

Add this block to your local `.mcp.json`. It is an example only. Do not add a real token to a tracked file.

```json
{
  "mcpServers": {
    "atlas-tools": {
      "command": "D:/Temp/atlas-venv/Scripts/python.exe",
      "args": ["-m", "atlas_ai.mcp_server"],
      "env": {
        "PYTHONPATH": "ai",
        "ATLAS_ENV": "local",
        "ATLAS_MCP_USER_ID": "demo-user"
      }
    }
  }
}
```

Restart Claude Code and confirm the connection with `/mcp`. Claude Code should list `search_documents` and `check_leave_balance`. The real file `.mcp.json` in this repository is not changed by this ticket.

## MCP Inspector

Run the Inspector from the repository root in PowerShell. Use local, synthetic values. The database and Core API variables are only needed for the real backends.

```powershell
$env:PYTHONPATH = "ai"
$env:ATLAS_ENV = "local"
$env:ATLAS_MCP_USER_ID = "demo-user"
$env:VECTOR_LAB_DB_URL = "<local-connection-string>"
$env:ATLAS_CORE_URL = "<core-api-base-url>"
npx @modelcontextprotocol/inspector D:/Temp/atlas-venv/Scripts/python.exe -m atlas_ai.mcp_server
```

Choose stdio transport in the Inspector, list tools, then call either tool. A real stdio call log with fake backends is in [docs/evidence/w3d1/mcp-call-log.md](evidence/w3d1/mcp-call-log.md).

## Tests

```powershell
$env:PYTHONPATH = "ai"
D:/Temp/atlas-venv/Scripts/python.exe -m pytest -q ai/tests/test_mcp_server.py
```
