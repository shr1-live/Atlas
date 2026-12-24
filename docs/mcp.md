# Atlas MCP server

Atlas has two MCP servers.

1. **Online** (`ATLAS_MCP=1` on the AI service): `POST /mcp`. The caller signs in and sees only their own documents. See the next section.
2. **Local** (`atlas-tools`, stdio, for development): the rest of this page. Decision D-048 cut HTTP for this one; the owner asked for the online server on 2026-12-23.

## Online server: `POST /mcp`

- Tools, both read only: `ask_documents` (an answer with sources, or "the documents do not answer that") and `search_documents` (passages).
- Sign-in: `Authorization: Bearer <the same Supabase token the web app uses>`. Same documents, same limits, same daily model budget as the web app.
- Protocol: 2026-07-28 (stateless, `server/discover`) and the older `initialize` handshake (2025-06-18 and 2025-11-25).
- A browser page from another address is refused (Origin check).
- **Limit you should know:** the token lasts about one hour, and there is no sign-in window for AI tools yet (OAuth). So today it fits a developer or a script that can get a fresh token. Claude or ChatGPT connectors need OAuth first.
- Tested with the official `mcp` 1.30.0 client on one machine. Not tested on Render.

## Local server: `atlas-tools`

### Tools

| Tool | Arguments | Result | Notes |
|---|---|---|---|
| `search_documents` | `query` (string, stripped, 1 to 500 characters), `top_k` (integer 1 to 5, default 3) | Matching synthetic document passages | Calls the `vector_lab` code through `VectorLabSearchAdapter`. Real search needs Postgres. |

The tool is marked `readOnlyHint: true`. There is no write tool and no approval tool. No input schema has a `user_id` field. Each call has a 10 second timeout; `create_server` clamps a larger `timeout_seconds` to 10. Errors come back as MCP errors without stack traces.

## Search corpus

The search corpus is synthetic and public. It contains no customer or employer data. `VectorLabSearchAdapter` has no caller scoping yet: any caller can search the same corpus. The department filter arrives with the AI service in W5. Do not treat search results as caller-scoped until that work lands.

## Startup

The server refuses to start when `ATLAS_ENV` is `production` or `prod`, after trimming spaces and ignoring case. The `environment=` argument of `create_server` is test-only; tests use it to override the environment check. Production startup always reads `ATLAS_ENV`. The server takes no arguments and uses stdio only.

Real search needs `VECTOR_LAB_DB_URL`. Keep that value in local host settings, not in the repository. Never read `.env` files for this server. The server holds no caller identity and calls no Core route.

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
        "ATLAS_ENV": "local"
      }
    }
  }
}
```

Restart Claude Code and confirm the connection with `/mcp`. Claude Code should list `search_documents`. The real file `.mcp.json` in this repository is not changed by this ticket.

## MCP Inspector

Run the Inspector from the `ai/` folder in PowerShell. Use local, synthetic values. The database variable is only needed for the real backend.

```powershell
cd ai
$env:ATLAS_ENV = "local"
$env:VECTOR_LAB_DB_URL = "<local-connection-string>"
npx @modelcontextprotocol/inspector python -m atlas_ai.mcp_server
```

Choose stdio transport in the Inspector, list tools, then call `search_documents`. A real stdio call log with fake backends is in [docs/evidence/w3d1/mcp-call-log.md](evidence/w3d1/mcp-call-log.md). The committed client script is [docs/evidence/w3d1/fake_stdio_client.py](evidence/w3d1/fake_stdio_client.py).

## Tests

Run this from the repository root. `PYTHONPATH` is not needed.

```powershell
python -m pytest ai/tests -q
```
