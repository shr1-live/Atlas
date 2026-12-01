# MCP Inspector CLI run, W3 D1

Date: 2026-12-01. Nothing here is a real token or real data.

## Commands

The first attempt used the real server entry point and failed. The second used a fake-backed launcher and worked.

```text
# 1. real entry point (no database and no Core API available to this worker)
cd ai
ATLAS_ENV=local ATLAS_MCP_USER_TOKEN=<synthetic> npx --yes --cache D:/Temp/claude/npmcache @modelcontextprotocol/inspector@0.21.2 --cli <venv python> -m atlas_ai.mcp_server --method tools/list
-> Failed to connect to MCP server: MCP error -32000: Connect

# 2. fake-backed launcher (the same setup as docs/evidence/w3d1/fake_stdio_client.py:
#    create_server(FakeSearchBackend(), FakeCoreClient(), environment="local"))
npx --yes --cache D:/Temp/claude/npmcache @modelcontextprotocol/inspector@0.21.2 --cli <venv python> -I <launcher.py> --method tools/list
-> 3 tools: search_documents, check_leave_balance, list_team_calendar; readOnlyHint true on all three
npx ... --cli <venv python> -I <launcher.py> --method tools/call --tool-name check_leave_balance
-> isError false; two synthetic balance rows (annual, sick)
```

The npm cache was a temporary folder under `D:/Temp/claude`; nothing was installed globally. `npx` fetched Inspector 0.21.2 (it prints a deprecation notice for v1; v2 exists and was not tried).

## What this proves and does not prove

- Proves: the Inspector CLI, a second independent MCP client, can start the server over stdio, list the three read-only tools and call one.
- Does not prove: that the real entry point works under the Inspector. Run 1 failed. The likely cause is that `main()` needs `VECTOR_LAB_DB_URL` and `ATLAS_CORE_URL` (a Postgres database and the Core API), which this worker may not use. That cause is inferred from `ai/atlas_ai/mcp_server.py` (`default_search_backend`, `default_core_client`); the Inspector message was only "Connect".
- The Inspector web UI was not used.
