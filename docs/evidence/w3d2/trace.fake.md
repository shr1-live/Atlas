# Fake-model trace: M1 question (W3 D2)

FAKE MODEL AND FAKE TOOLS. Not a real Gemini run. Made by `python -I docs/evidence/w3d2/make_trace_page.py`; the JSON twin is `trace.fake.json` (from `python ai/atlas_ai/agent/demo.py`).

Question: How many leave days do I have left, and can I carry them over?

Stop reason: `answered`. Steps used: 2. Citations: balance, p1.

Answer: You have 12 annual days left. Up to 5 can carry over if used by 31 March.

| Step | Tool | Arguments | Result size | Reason from the model | Note |
|---|---|---|---|---|---|
| 1 | search_documents | `{"query": "annual leave carry over", "top_k": 4}` | 1 | needs balance and policy |  |
| 1 | check_leave_balance | `{}` | 2 | needs balance and policy |  |
| 2 | (answer) | `{}` | 73 | balance and policy found |  |

Log lines of the run (a `model_call` line per model call and an `agent_step` line per step, joined by `step`; question, prompt, passage and answer text are never logged):

```text
INFO model_call model=fake prompt_version=intent-agent-v1 tokens_in=64 tokens_out=23 latency_ms=0.0 cost_usd=0.000000 outcome=ok step=1
INFO model_call model=fake prompt_version=intent-agent-v1 tokens_in=95 tokens_out=39 latency_ms=0.0 cost_usd=0.000000 outcome=ok step=2
INFO agent_step step=1 action=both tools=search_documents,check_leave_balance outcome=ok
INFO agent_step step=2 action=answer tools=none outcome=ok stop_reason=answered
```
