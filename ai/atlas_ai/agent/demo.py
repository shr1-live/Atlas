"""Demo: run one document question with FakeModel and a fake search tool; print the trace.

Run from the repo root:  python ai/atlas_ai/agent/demo.py
This uses FAKES. A real model trace needs the owner's key. Nothing is written to disk.
"""
from __future__ import annotations

import json
import sys
from dataclasses import asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "ai"))

from atlas_ai.agent import IntentAgent  # noqa: E402
from atlas_ai.llm import FakeModel, Passage  # noqa: E402

QUESTION = "How long do we keep a returned laptop's data before it is wiped?"


class FakeTools:
    def search_documents(self, query: str, top_k: int) -> list[Passage]:
        return [Passage("p1", "A returned laptop is wiped within 7 days of its return.",
                        "Laptop policy (synthetic), section 2", 0.9)]


def main() -> None:
    model = FakeModel([
        json.dumps({"intent": "policy", "query": "returned laptop wipe",
                    "reason": "needs the laptop policy"}),
        json.dumps({"answer": "A returned laptop is wiped within 7 days.", "citations": ["p1"],
                    "reason": "the passage states it"}),
    ])
    result = IntentAgent(model, FakeTools()).run(QUESTION)
    out = {"note": "FAKE MODEL AND FAKE TOOLS. Not a real model run.", "question": QUESTION,
           "stop_reason": result.stop_reason, "answer": result.answer,
           "citations": result.citations, "steps_used": result.steps_used,
           "trace": [asdict(t) for t in result.trace]}
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
