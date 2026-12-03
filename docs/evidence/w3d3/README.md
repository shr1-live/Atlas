# W3 D3 evidence: leave-draft workflow (A-021, A-022)

Code: `ai/atlas_ai/leave/`. Tests: `ai/tests/test_leave_workflow.py`, `test_leave_resilience.py`, `test_leave_http_core.py`, `test_leave_draft_route.py`, `test_leave_w3d3.py`. The day page is `../w3d3.md` (refreshed 2026-12-03).

## The graph

The graph has 4 fixed nodes (D-043). It is a small state machine in plain Python. No LangGraph
(dropped in A-005). It never saves anything: it returns a proposal that pre-fills the web form
(D-044, D-046). The employee presses Send, and the manager approves in Core.

```mermaid
flowchart LR
    S([start]) --> P[parse<br/>model fills a typed form]
    P --> V[validate<br/>code]
    V -- dates missing, first time --> N([needs_input])
    N -- employee answers, same key --> P
    V -- dates missing again --> R([refused])
    V -- end before start, past, over 30 days --> R
    V --> B[check_balance<br/>GET working-days, balance, calendar]
    B -- low balance --> W[warning on proposal]
    B --> O[propose<br/>proposal, saved = false]
    W --> O
    B -- Core keeps failing --> E([error, checkpoint kept])
    E -- run again, same key --> B
    O --> D([done])
```

## Rules in the code

- The model only fills `leave_type`, `start_date`, `end_date`, `half_day`, `reason` in `parse`. Any other reply is refused.
- Core client has 3 GET routes only: `GET /leave/balance`, `GET /leave/working-days`, `GET /calendar`. No create, approve or reject method exists.
- At most 8 node runs, 1 needs-input round, 30 s deadline.
- A failing Core call is retried 2 times (3 tries) with backoff 0.5 s then 1 s, inside the deadline. Then the run stops with a named error (`core_unavailable`, `core_refused`, `bad_core_reply`, `deadline`).
- Checkpoint after every node and after every Core call. Running again with the same key resumes. Finished nodes and finished Core calls are not repeated.
- The same key on a finished run returns the same proposal.
- Request text and the reason go through the shared `sanitize` from `atlas_ai.agent`. Text the model gets is wrapped as data.

## Test results

Command from the repo root: `python -m pytest ai/tests -q`

- `ai/tests/test_leave_workflow.py`: 28 passed (parametrised cases counted).
- Whole `ai/tests` folder: 146 passed in 1.73 s.

Covered: happy path, missing dates then complete, only one needs-input round, low balance warning,
team overlap warning, 4 invalid-date cases, transient failure retried then ok, permanent failure
(1 call, no retry), transient forever then resume without repeating work, crash and resume from
checkpoint (call counts checked), JSON file store, node-run limit, malformed model output (6
cases), model error, injection in reason and in request, spy proving no write method is called,
idempotent repeat, bad Core reply.

## Sample trace

`trace.fake.json` and `trace.fake.md` are made by `python -I docs/evidence/w3d3/make_trace.py` (fake model, fake Core, no network): crash and resume, retry then success, needs input once, permanent failure. Each run shows the trace and the `leave_node` log lines.

## Honest notes

- The tests and traces use a **fake** Core. The real HTTP client exists (`http_core.py`, 3 GET routes, tested against a local stub server) and the draft route builds it with the caller's token; it was run against the real .NET API only through the local script `scripts/e2e_local.py`.
- The model is `FakeModel`. No real Gemini run for this ticket.
- A-021 and A-022 in the old plan talk about LangGraph, a Postgres checkpointer, an interrupt, and "exactly one leave request in the database". The master plan replaced these (D-043, D-044): no interrupt, nothing saved by the workflow, a JSON checkpoint store behind an interface. So "one request in the database" cannot be tested here; the test shows instead that no write route is ever called.
- The injection filter is best effort (see `agent.py`). The real defence is structure: typed form, read-only fixed routes, nothing saved.
- Checkpoint store is a JSON file or memory. A Postgres store can be added behind the same interface.
