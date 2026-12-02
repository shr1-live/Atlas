# W3 D2 evidence: intent agent (A-015, A-016, A-017)

`trace.fake.md` is the readable version (`python -I docs/evidence/w3d2/make_trace_page.py`). `trace.fake.json` was made with **FakeModel and fake tools** (`python ai/atlas_ai/agent/demo.py`).
The scripted replies prove nothing about how a real model behaves: they only show that the
agent loop, the limits and the trace format work. The A-016 real-Gemini evidence is **still
open** (it needs the owner's key from ticket A-007); until then A-016 evidence is partial.

Dependencies: the agent needs `pydantic`, pinned in `ai/requirements-agent.txt`
(`pip install -r ai/requirements-agent.txt`). `ai/requirements.txt` is owned by another
worker, who will list pydantic there too.

Tests, from the repo root, no PYTHONPATH needed (`ai/tests/conftest.py` sets the path):
`python -m pytest ai/tests/test_llm.py ai/tests/test_agent.py -q`
