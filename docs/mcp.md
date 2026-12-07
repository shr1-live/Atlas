# Atlas MCP server

The Atlas MCP server is local and uses stdio only. HTTP transport was cut in decision D-048. The server name is `atlas-tools`.

## Tools

| Tool | Arguments | Result | Notes |
|---|---|---|---|
| `search_documents` | `query` (string, stripped, 1 to 500 characters), `top_k` (integer 1 to 5, default 3) | Matching synthetic document passages | Calls the `vector_lab` code through `VectorLabSearchAdapter`. Real search needs Postgres. |
| `check_leave_balance` | `year` (optional integer 2000 to 2100; default: Core uses the current year) | Caller's leave balance rows (one per leave type) | Calls the Core client with `GET /leave/balance`. It uses the caller's token only. |
| `list_team_calendar` | none | Approved leave in the caller's own department(s) for 31 days from today: `window_start`, `window_end`, and `entries` (`display_name`, a generic `label` that is always "Away", `is_me`, dates, half day, working days) | Calls the Core client with `GET /team/calendar`. It uses the caller's token only. Core decides the department from the database; the tool has no department or user argument, and one sent anyway is ignored. Pending, rejected and cancelled leave and leave reasons are never returned. The leave type and the colleague `user_id` are never returned either (privacy: colleagues must not learn why someone is away); Core computes `is_me` for the caller's own entries. |

All three tools are marked `readOnlyHint: true`. There is no write tool and no approval tool. No input schema has a `user_id` field. A `user_id` sent in tool arguments is ignored. Each call has a 10 second timeout; `create_server` clamps a larger `timeout_seconds` to 10. A backend `TimeoutError` is reported as a Core API error, not as the tool deadline. Errors come back as MCP errors without stack traces.

## Search corpus

The search corpus is synthetic and public. It contains no customer or employer data. `VectorLabSearchAdapter` has no caller scoping yet: any caller can search the same corpus. The department filter arrives with the AI service in W5. Do not treat search results as caller-scoped until that work lands.

## Identity and startup

The server reads caller identity from `ATLAS_MCP_USER_TOKEN`. If that is empty, it uses `ATLAS_MCP_USER_ID` as a demo-only fallback. That fallback is refused unless `ATLAS_ENV` is `local`, `test`, `development`, or unset (unset stays allowed on purpose for local demos), and it is always refused when the process `ATLAS_ENV` is `production` or `prod`, even if a caller passes another environment to `create_server`. If neither value is set, tool calls return a clean MCP error.

The server refuses to start when `ATLAS_ENV` is `production` or `prod`, after trimming spaces and ignoring case. The `environment=` argument of `create_server` is test-only; tests use it to override the environment check. Production startup always reads `ATLAS_ENV`.

`HttpCoreClient` requires an HTTPS base URL. Plain HTTP is allowed only for `localhost` and `127.0.0.1`, for local testing. Redirects are refused.

Real search needs `VECTOR_LAB_DB_URL`. Real balance and calendar calls need `ATLAS_CORE_URL` (the base URL includes `/api/v1`). Keep those values in local host settings, not in the repository. Never read `.env` files for this server.

## Claude Code

Install the pinned packages with the Python interpreter from your local virtual environment:

```powershell
python -m pip install -r ai/requirements.txt
```

Add this block to your local `.mcp.json`. It is an example only. Do not add a real token to a tracked file. Start Claude Code from the `ai/` folder so `atlas_ai` is found without `PYTHONPATH`.

```json
{
  "mcpServers": {
    "atlas-tools": {
      "command": "python",
      "args": ["-m", "atlas_ai.mcp_server"],
      "env": {
        "ATLAS_ENV": "local",
        "ATLAS_MCP_USER_ID": "demo-user"
      }
    }
  }
}
```

Restart Claude Code and confirm the connection with `/mcp`. Claude Code should list `search_documents`, `check_leave_balance` and `list_team_calendar`. The real file `.mcp.json` in this repository is not changed by this ticket.

## MCP Inspector

Run the Inspector from the `ai/` folder in PowerShell. Use local, synthetic values. The database and Core API variables are only needed for the real backends.

```powershell
cd ai
$env:ATLAS_ENV = "local"
$env:ATLAS_MCP_USER_ID = "demo-user"
$env:VECTOR_LAB_DB_URL = "<local-connection-string>"
$env:ATLAS_CORE_URL = "<core-api-base-url>"
npx @modelcontextprotocol/inspector python -m atlas_ai.mcp_server
```

Choose stdio transport in the Inspector, list tools, then call any tool. A real stdio call log with fake backends is in [docs/evidence/w3d1/mcp-call-log.md](evidence/w3d1/mcp-call-log.md). The committed client script is [docs/evidence/w3d1/fake_stdio_client.py](evidence/w3d1/fake_stdio_client.py).

## Tests

Run this from the repository root. `PYTHONPATH` is not needed.

```powershell
python -m pytest ai/tests -q
```
