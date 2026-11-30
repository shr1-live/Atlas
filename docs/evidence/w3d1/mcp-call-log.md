# MCP stdio call log, W3 D1

Date: 2026-11-30.

This is a real stdio client call. The client launched the server as a child process and exchanged MCP messages over stdin and stdout.

**This run used fakes.** The launcher built the server with `FakeSearchBackend()` and `FakeCoreClient()` from `ai/tests/test_mcp_server.py`. No Postgres database and no .NET Core API were contacted. All names, documents, identity values and balances are synthetic.

Server launcher:

```python
from atlas_ai.mcp_server import create_server
from test_mcp_server import FakeCoreClient, FakeSearchBackend

server = create_server(FakeSearchBackend(), FakeCoreClient(), environment="local")
server.run(transport="stdio")
```

Client command, from the repository root:

```text
python docs/evidence/w3d1/fake_stdio_client.py
```

The child process received `ATLAS_ENV=local` and a synthetic identity in `ATLAS_MCP_USER_TOKEN`. `PYTHONPATH` was removed from the child environment.

## Captured output

Server stderr lines from the run:

```text
Processing request of type ListToolsRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Tool 'approve_leave' not listed, no validation will be performed
```

Client log:

```json
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "initialize",
  "data": {
    "protocolVersion": "2025-11-25",
    "serverInfo": {
      "name": "atlas-tools",
      "title": null,
      "version": "1.30.0",
      "websiteUrl": null,
      "icons": null
    }
  }
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "list_tools",
  "data": [
    {
      "name": "search_documents",
      "readOnlyHint": true,
      "inputSchema": {
        "properties": {
          "query": {
            "maxLength": 500,
            "minLength": 1,
            "title": "Query",
            "type": "string"
          },
          "top_k": {
            "default": 3,
            "maximum": 5,
            "minimum": 1,
            "title": "Top K",
            "type": "integer"
          }
        },
        "required": [
          "query"
        ],
        "title": "search_documentsArguments",
        "type": "object"
      },
      "outputSchema": {
        "$defs": {
          "SearchHit": {
            "properties": {
              "chunk_id": {
                "title": "Chunk Id",
                "type": "string"
              },
              "doc_id": {
                "title": "Doc Id",
                "type": "string"
              },
              "title": {
                "title": "Title",
                "type": "string"
              },
              "text": {
                "title": "Text",
                "type": "string"
              },
              "score": {
                "title": "Score",
                "type": "number"
              }
            },
            "required": [
              "chunk_id",
              "doc_id",
              "title",
              "text",
              "score"
            ],
            "title": "SearchHit",
            "type": "object"
          }
        },
        "properties": {
          "query": {
            "title": "Query",
            "type": "string"
          },
          "top_k": {
            "title": "Top K",
            "type": "integer"
          },
          "results": {
            "items": {
              "$ref": "#/$defs/SearchHit"
            },
            "title": "Results",
            "type": "array"
          }
        },
        "required": [
          "query",
          "top_k",
          "results"
        ],
        "title": "SearchResult",
        "type": "object"
      }
    },
    {
      "name": "check_leave_balance",
      "readOnlyHint": true,
      "inputSchema": {
        "properties": {},
        "title": "check_leave_balanceArguments",
        "type": "object"
      },
      "outputSchema": {
        "properties": {
          "balance_days": {
            "title": "Balance Days",
            "type": "number"
          },
          "year": {
            "title": "Year",
            "type": "integer"
          }
        },
        "required": [
          "balance_days",
          "year"
        ],
        "title": "LeaveBalanceResult",
        "type": "object"
      }
    }
  ]
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "call_tool",
  "data": {
    "name": "search_documents",
    "arguments": {
      "query": "carry over",
      "top_k": 2
    },
    "isError": false,
    "structuredContent": {
      "query": "carry over",
      "top_k": 2,
      "results": [
        {
          "chunk_id": "leave-policy:1",
          "doc_id": "leave-policy",
          "title": "Leave policy",
          "text": "Carry over is limited to five days.",
          "score": 0.91
        },
        {
          "chunk_id": "leave-policy:2",
          "doc_id": "leave-policy",
          "title": "Leave policy",
          "text": "Requests need manager approval.",
          "score": 0.84
        }
      ]
    },
    "text": "{\n  \"query\": \"carry over\",\n  \"top_k\": 2,\n  \"results\": [\n    {\n      \"chunk_id\": \"leave-policy:1\",\n      \"doc_id\": \"leave-policy\",\n      \"title\": \"Leave policy\",\n      \"text\": \"Carry over is limited to five days.\",\n      \"score\": 0.91\n    },\n    {\n      \"chunk_id\": \"leave-policy:2\",\n      \"doc_id\": \"leave-policy\",\n      \"title\": \"Leave policy\",\n      \"text\": \"Requests need manager approval.\",\n      \"score\": 0.84\n    }\n  ]\n}"
  }
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "call_tool",
  "data": {
    "name": "check_leave_balance",
    "arguments": {},
    "isError": false,
    "structuredContent": {
      "balance_days": 18.5,
      "year": 2026
    },
    "text": "{\n  \"balance_days\": 18.5,\n  \"year\": 2026\n}"
  }
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "call_tool",
  "data": {
    "name": "check_leave_balance",
    "arguments": {
      "user_id": "other-token"
    },
    "isError": false,
    "structuredContent": {
      "balance_days": 18.5,
      "year": 2026
    },
    "text": "{\n  \"balance_days\": 18.5,\n  \"year\": 2026\n}"
  }
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "call_tool",
  "data": {
    "name": "search_documents",
    "arguments": {
      "query": "   ",
      "top_k": 3
    },
    "isError": true,
    "structuredContent": null,
    "text": "Error executing tool search_documents: 1 validation error for search_documentsArguments\nquery\n  String should have at least 1 character [type=string_too_short, input_value='   ', input_type=str]\n    For further information visit https://errors.pydantic.dev/2.14/v/string_too_short"
  }
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "call_tool",
  "data": {
    "name": "search_documents",
    "arguments": {
      "query": "leave",
      "top_k": 500
    },
    "isError": true,
    "structuredContent": null,
    "text": "Error executing tool search_documents: 1 validation error for search_documentsArguments\ntop_k\n  Input should be less than or equal to 5 [type=less_than_equal, input_value=500, input_type=int]\n    For further information visit https://errors.pydantic.dev/2.14/v/less_than_equal"
  }
}
{
  "time": "2026-11-30T09:33:32+00:00",
  "event": "call_tool",
  "data": {
    "name": "approve_leave",
    "arguments": {},
    "isError": true,
    "structuredContent": null,
    "text": "Unknown tool: approve_leave"
  }
}
```

## What the log shows

- Exactly two tools are listed, both with `readOnlyHint: true`; neither input schema has a `user_id` field.
- `search_documents` returns two synthetic passages with `top_k=2`; whitespace-only queries are rejected and the query schema has `maxLength: 500`.
- `check_leave_balance` returns only the caller's balance. Passing `user_id=other-token` does not change it.
- `top_k=500` is rejected as an MCP error with no stack trace.
- `approve_leave` is not a tool.
- The synthetic token value does not appear in the captured stdout, stderr or error text.
