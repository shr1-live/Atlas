# MCP stdio call log, W3 D1

Date: 2026-12-01.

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
python -I docs/evidence/w3d1/fake_stdio_client.py > docs/evidence/w3d1/mcp-call-log.md
```

The run on this page used the local virtual environment interpreter (`D:/Temp/atlas-venv/Scripts/python.exe`) in place of `python`. The `-I` flag keeps user site-packages and `PYTHONPATH` out of the parent process; the script writes this whole page.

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
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Processing request of type CallToolRequest
Tool 'approve_leave' not listed, no validation will be performed
```

Client log:

```json
{
  "time": "2026-12-01T12:04:36+00:00",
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
  "time": "2026-12-01T12:04:36+00:00",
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
        "properties": {
          "year": {
            "anyOf": [
              {
                "maximum": 2100,
                "minimum": 2000,
                "type": "integer"
              },
              {
                "type": "null"
              }
            ],
            "default": null,
            "title": "Year"
          }
        },
        "title": "check_leave_balanceArguments",
        "type": "object"
      },
      "outputSchema": {
        "$defs": {
          "LeaveBalanceRow": {
            "properties": {
              "leave_type": {
                "title": "Leave Type",
                "type": "string"
              },
              "entitled_days": {
                "title": "Entitled Days",
                "type": "number"
              },
              "used_days": {
                "title": "Used Days",
                "type": "number"
              },
              "pending_days": {
                "title": "Pending Days",
                "type": "number"
              },
              "available_days": {
                "title": "Available Days",
                "type": "number"
              }
            },
            "required": [
              "leave_type",
              "entitled_days",
              "used_days",
              "pending_days",
              "available_days"
            ],
            "title": "LeaveBalanceRow",
            "type": "object"
          }
        },
        "properties": {
          "balances": {
            "items": {
              "$ref": "#/$defs/LeaveBalanceRow"
            },
            "title": "Balances",
            "type": "array"
          }
        },
        "required": [
          "balances"
        ],
        "title": "LeaveBalanceResult",
        "type": "object"
      }
    },
    {
      "name": "list_team_calendar",
      "readOnlyHint": true,
      "inputSchema": {
        "properties": {},
        "title": "list_team_calendarArguments",
        "type": "object"
      },
      "outputSchema": {
        "$defs": {
          "TeamLeaveEntry": {
            "properties": {
              "display_name": {
                "title": "Display Name",
                "type": "string"
              },
              "label": {
                "title": "Label",
                "type": "string"
              },
              "is_me": {
                "title": "Is Me",
                "type": "boolean"
              },
              "start_date": {
                "title": "Start Date",
                "type": "string"
              },
              "end_date": {
                "title": "End Date",
                "type": "string"
              },
              "half_day": {
                "anyOf": [
                  {
                    "type": "string"
                  },
                  {
                    "type": "null"
                  }
                ],
                "default": null,
                "title": "Half Day"
              },
              "working_days": {
                "title": "Working Days",
                "type": "number"
              }
            },
            "required": [
              "display_name",
              "label",
              "is_me",
              "start_date",
              "end_date",
              "working_days"
            ],
            "title": "TeamLeaveEntry",
            "type": "object"
          }
        },
        "properties": {
          "window_start": {
            "title": "Window Start",
            "type": "string"
          },
          "window_end": {
            "title": "Window End",
            "type": "string"
          },
          "entries": {
            "items": {
              "$ref": "#/$defs/TeamLeaveEntry"
            },
            "title": "Entries",
            "type": "array"
          }
        },
        "required": [
          "window_start",
          "window_end",
          "entries"
        ],
        "title": "TeamCalendarResult",
        "type": "object"
      }
    }
  ]
}
{
  "time": "2026-12-01T12:04:36+00:00",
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
  "time": "2026-12-01T12:04:36+00:00",
  "event": "call_tool",
  "data": {
    "name": "check_leave_balance",
    "arguments": {},
    "isError": false,
    "structuredContent": {
      "balances": [
        {
          "leave_type": "annual",
          "entitled_days": 25.0,
          "used_days": 3.0,
          "pending_days": 1.5,
          "available_days": 20.5
        },
        {
          "leave_type": "sick",
          "entitled_days": 10.0,
          "used_days": 0.0,
          "pending_days": 0.0,
          "available_days": 10.0
        }
      ]
    },
    "text": "{\n  \"balances\": [\n    {\n      \"leave_type\": \"annual\",\n      \"entitled_days\": 25.0,\n      \"used_days\": 3.0,\n      \"pending_days\": 1.5,\n      \"available_days\": 20.5\n    },\n    {\n      \"leave_type\": \"sick\",\n      \"entitled_days\": 10.0,\n      \"used_days\": 0.0,\n      \"pending_days\": 0.0,\n      \"available_days\": 10.0\n    }\n  ]\n}"
  }
}
{
  "time": "2026-12-01T12:04:36+00:00",
  "event": "call_tool",
  "data": {
    "name": "check_leave_balance",
    "arguments": {
      "user_id": "other-token"
    },
    "isError": false,
    "structuredContent": {
      "balances": [
        {
          "leave_type": "annual",
          "entitled_days": 25.0,
          "used_days": 3.0,
          "pending_days": 1.5,
          "available_days": 20.5
        },
        {
          "leave_type": "sick",
          "entitled_days": 10.0,
          "used_days": 0.0,
          "pending_days": 0.0,
          "available_days": 10.0
        }
      ]
    },
    "text": "{\n  \"balances\": [\n    {\n      \"leave_type\": \"annual\",\n      \"entitled_days\": 25.0,\n      \"used_days\": 3.0,\n      \"pending_days\": 1.5,\n      \"available_days\": 20.5\n    },\n    {\n      \"leave_type\": \"sick\",\n      \"entitled_days\": 10.0,\n      \"used_days\": 0.0,\n      \"pending_days\": 0.0,\n      \"available_days\": 10.0\n    }\n  ]\n}"
  }
}
{
  "time": "2026-12-01T12:04:37+00:00",
  "event": "call_tool",
  "data": {
    "name": "check_leave_balance",
    "arguments": {
      "year": 2027
    },
    "isError": false,
    "structuredContent": {
      "balances": [
        {
          "leave_type": "annual",
          "entitled_days": 25.0,
          "used_days": 3.0,
          "pending_days": 1.5,
          "available_days": 20.5
        },
        {
          "leave_type": "sick",
          "entitled_days": 10.0,
          "used_days": 0.0,
          "pending_days": 0.0,
          "available_days": 10.0
        }
      ]
    },
    "text": "{\n  \"balances\": [\n    {\n      \"leave_type\": \"annual\",\n      \"entitled_days\": 25.0,\n      \"used_days\": 3.0,\n      \"pending_days\": 1.5,\n      \"available_days\": 20.5\n    },\n    {\n      \"leave_type\": \"sick\",\n      \"entitled_days\": 10.0,\n      \"used_days\": 0.0,\n      \"pending_days\": 0.0,\n      \"available_days\": 10.0\n    }\n  ]\n}"
  }
}
{
  "time": "2026-12-01T12:04:37+00:00",
  "event": "call_tool",
  "data": {
    "name": "check_leave_balance",
    "arguments": {
      "year": 1999
    },
    "isError": true,
    "structuredContent": null,
    "text": "Error executing tool check_leave_balance: 1 validation error for check_leave_balanceArguments\nyear\n  Input should be greater than or equal to 2000 [type=greater_than_equal, input_value=1999, input_type=int]\n    For further information visit https://errors.pydantic.dev/2.14/v/greater_than_equal"
  }
}
{
  "time": "2026-12-01T12:04:37+00:00",
  "event": "call_tool",
  "data": {
    "name": "list_team_calendar",
    "arguments": {},
    "isError": false,
    "structuredContent": {
      "window_start": "2027-06-01",
      "window_end": "2027-07-01",
      "entries": [
        {
          "display_name": "Victor Vale",
          "label": "Away",
          "is_me": false,
          "start_date": "2027-06-07",
          "end_date": "2027-06-08",
          "half_day": null,
          "working_days": 2.0
        }
      ]
    },
    "text": "{\n  \"window_start\": \"2027-06-01\",\n  \"window_end\": \"2027-07-01\",\n  \"entries\": [\n    {\n      \"display_name\": \"Victor Vale\",\n      \"label\": \"Away\",\n      \"is_me\": false,\n      \"start_date\": \"2027-06-07\",\n      \"end_date\": \"2027-06-08\",\n      \"half_day\": null,\n      \"working_days\": 2.0\n    }\n  ]\n}"
  }
}
{
  "time": "2026-12-01T12:04:37+00:00",
  "event": "call_tool",
  "data": {
    "name": "list_team_calendar",
    "arguments": {
      "user_id": "other-token",
      "department": "all"
    },
    "isError": false,
    "structuredContent": {
      "window_start": "2027-06-01",
      "window_end": "2027-07-01",
      "entries": [
        {
          "display_name": "Victor Vale",
          "label": "Away",
          "is_me": false,
          "start_date": "2027-06-07",
          "end_date": "2027-06-08",
          "half_day": null,
          "working_days": 2.0
        }
      ]
    },
    "text": "{\n  \"window_start\": \"2027-06-01\",\n  \"window_end\": \"2027-07-01\",\n  \"entries\": [\n    {\n      \"display_name\": \"Victor Vale\",\n      \"label\": \"Away\",\n      \"is_me\": false,\n      \"start_date\": \"2027-06-07\",\n      \"end_date\": \"2027-06-08\",\n      \"half_day\": null,\n      \"working_days\": 2.0\n    }\n  ]\n}"
  }
}
{
  "time": "2026-12-01T12:04:37+00:00",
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
  "time": "2026-12-01T12:04:37+00:00",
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
  "time": "2026-12-01T12:04:37+00:00",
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

- Exactly three tools are listed (`search_documents`, `check_leave_balance`, `list_team_calendar`), all with `readOnlyHint: true`; no input schema has a `user_id` field.
- `search_documents` returns two synthetic passages with `top_k=2`; whitespace-only queries are rejected and the query schema has `maxLength: 500`.
- `check_leave_balance` returns only the caller's balance rows. Passing `user_id=other-token` does not change it. `year=2027` is accepted; `year=1999` is rejected by the schema.
- `list_team_calendar` returns the caller's calendar window with the generic label `Away`; a `user_id` and `department` sent in the arguments are ignored (same output).
- `top_k=500` is rejected as an MCP error with no stack trace.
- `approve_leave` is not a tool.
- The synthetic token value does not appear in the captured stdout, stderr or error text.
