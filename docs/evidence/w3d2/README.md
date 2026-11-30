# W3 D2 evidence: intent agent (A-015, A-016, A-017)

`trace.json` was made with **FakeModel and fake tools** (`python ai/atlas_ai/agent/demo.py`).
It is NOT a real Gemini run. A real Gemini trace needs the owner's key from ticket A-007;
until then A-016 evidence is partial.

Tests: `PYTHONPATH=ai python -m pytest ai/tests/test_llm.py ai/tests/test_agent.py -q`
