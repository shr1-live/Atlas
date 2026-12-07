# Fake trace: leave workflow (W3 D3)

FAKE MODEL AND FAKE CORE. Not a real Gemini run and not the real Core API. Made by `python -I docs/evidence/w3d3/make_trace.py`; the JSON twin is `trace.fake.json`. All values are synthetic.

## A. Crash after the working-days call, then resume (same key)

Model calls: 1. Core calls: {'get_balance': 1, 'get_working_days': 1, 'get_calendar': 1}. Final status: `done`. Node runs: 5. `saved`: False.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
| 1 | parse | ok |  |
| 2 | validate | ok |  |
| 4 | check_balance | ok |  |
| 5 | propose | ok |  |

## B. The balance call fails twice, then works

Core calls: {'get_balance': 3, 'get_working_days': 1, 'get_calendar': 1}. Sleeps between tries: [0.5, 1.0]. Final status: `done`.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
| 1 | parse | ok |  |
| 2 | validate | ok |  |
| 3 | check_balance | core_retry | balance 1 |
| 3 | check_balance | core_retry | balance 2 |
| 3 | check_balance | ok |  |
| 4 | propose | ok |  |

## C. Dates missing: one question, then done

First reply: `needs_input` ("Which dates do you want? Please give the first and last day."). Final status: `done`, rounds 1, model calls 2.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
| 1 | parse | ok |  |
| 2 | validate | dates_missing |  |
| 3 | parse | ok |  |
| 4 | validate | ok |  |
| 5 | check_balance | ok |  |
| 6 | propose | ok |  |

## D. Core refuses (permanent): one call, no retry

Core calls: {'get_balance': 1, 'get_working_days': 1, 'get_calendar': 0}. Final status: `error`, error code `core_refused`, proposal: None.

| Run | Node | Outcome | Retry call and attempt |
|---|---|---|---|
| 1 | parse | ok |  |
| 2 | validate | ok |  |
| 3 | check_balance | core_refused |  |

## Log lines of all four runs

A `leave_node` line per node and per Core retry, and a `model_call` line per model call. Fixed words and numbers only: the request text, the reason and Core data are never logged.

```text
--- A crash and resume
INFO model_call model=fake prompt_version=leave-parse-v1 tokens_in=76 tokens_out=30 latency_ms=0.0 cost_usd=0.000000 outcome=ok
INFO leave_node node=parse run=1 outcome=ok
INFO leave_node node=validate run=2 outcome=ok
(process killed after the working-days call was saved)
INFO leave_node node=check_balance run=4 outcome=ok
INFO leave_node node=propose run=5 outcome=ok
--- B retry then success
INFO model_call model=fake prompt_version=leave-parse-v1 tokens_in=75 tokens_out=30 latency_ms=0.0 cost_usd=0.000000 outcome=ok
INFO leave_node node=parse run=1 outcome=ok
INFO leave_node node=validate run=2 outcome=ok
INFO leave_node node=check_balance run=3 outcome=core_retry call=balance attempt=1
INFO leave_node node=check_balance run=3 outcome=core_retry call=balance attempt=2
INFO leave_node node=check_balance run=3 outcome=ok
INFO leave_node node=propose run=4 outcome=ok
--- C needs input once
INFO model_call model=fake prompt_version=leave-parse-v1 tokens_in=74 tokens_out=26 latency_ms=0.0 cost_usd=0.000000 outcome=ok
INFO leave_node node=parse run=1 outcome=ok
INFO leave_node node=validate run=2 outcome=dates_missing
INFO model_call model=fake prompt_version=leave-parse-v1 tokens_in=78 tokens_out=30 latency_ms=0.0 cost_usd=0.000000 outcome=ok
INFO leave_node node=parse run=3 outcome=ok
INFO leave_node node=validate run=4 outcome=ok
INFO leave_node node=check_balance run=5 outcome=ok
INFO leave_node node=propose run=6 outcome=ok
--- D permanent failure
INFO model_call model=fake prompt_version=leave-parse-v1 tokens_in=75 tokens_out=30 latency_ms=0.0 cost_usd=0.000000 outcome=ok
INFO leave_node node=parse run=1 outcome=ok
INFO leave_node node=validate run=2 outcome=ok
INFO leave_node node=check_balance run=3 outcome=core_refused
```
