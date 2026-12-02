"""Write docs/evidence/w3d2/trace.fake.md from the FAKE-model demo run (no network, no key).

Run from the repo root:  python -I docs/evidence/w3d2/make_trace_page.py
It runs the same scripted run as ai/atlas_ai/agent/demo.py and also captures the
model_call log lines, so the page shows the logged model, prompt version, tokens, latency,
cost and outcome. Latency changes a little on every run; everything else is stable.
"""
import io
import json
import logging
import sys
from dataclasses import asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "ai"))
sys.path.insert(0, str(ROOT / "ai" / "atlas_ai" / "agent"))

import demo  # noqa: E402
from atlas_ai.agent import IntentAgent  # noqa: E402
from atlas_ai.llm import FakeModel  # noqa: E402

buf = io.StringIO()
h = logging.StreamHandler(buf)
h.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
for name in ("atlas_ai.llm", "atlas_ai.agent"):
    lg = logging.getLogger(name)
    lg.addHandler(h)
    lg.setLevel(logging.INFO)

model = FakeModel([
    json.dumps({"intent": "both", "query": "annual leave carry over",
                "reason": "needs balance and policy"}),
    json.dumps({"answer": "You have 12 annual days left. Up to 5 can carry over if used by "
                          "31 March.", "citations": ["balance", "p1"],
                "reason": "balance and policy found"}),
])
r = IntentAgent(model, demo.FakeTools()).run(demo.QUESTION)
rows = "\n".join(
    f"| {t.step} | {t.tool} | `{json.dumps(t.arguments)}` | {t.result_size} | {t.reason} | {t.note} |"
    for t in r.trace)
page = f"""# Fake-model trace: M1 question (W3 D2)

FAKE MODEL AND FAKE TOOLS. Not a real Gemini run. Made by `python -I docs/evidence/w3d2/make_trace_page.py`; the JSON twin is `trace.fake.json` (from `python ai/atlas_ai/agent/demo.py`).

Question: {demo.QUESTION}

Stop reason: `{r.stop_reason}`. Steps used: {r.steps_used}. Citations: {", ".join(r.citations)}.

Answer: {r.answer}

| Step | Tool | Arguments | Result size | Reason from the model | Note |
|---|---|---|---|---|---|
{rows}

Log lines of the run (a `model_call` line per model call and an `agent_step` line per step, joined by `step`; question, prompt, passage and answer text are never logged):

```text
{buf.getvalue().rstrip()}
```
"""
out = ROOT / "docs" / "evidence" / "w3d2" / "trace.fake.md"
out.write_bytes(page.replace("\r\n", "\n").encode("utf-8"))
print(page)
