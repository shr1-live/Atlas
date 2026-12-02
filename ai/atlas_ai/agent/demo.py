"""Demo: run the M1 question with FakeModel and fake tools; write the trace.

Run from the repo root:  python ai/atlas_ai/agent/demo.py
This uses FAKES. A real Gemini trace needs the owner's key (ticket A-007).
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

QUESTION = "How many leave days do I have left, and can I carry them over?"


class FakeTools:
    def search_documents(self, query: str, top_k: int) -> list[Passage]:
        return [Passage("p1", "Up to 5 unused annual leave days carry over to the next year "
                              "if used by 31 March.", "Leave Policy (synthetic), section 4", 0.9)]

    def check_leave_balance(self) -> dict:
        return {"annual_days_left": 12, "year": 2026}


def main() -> None:
    model = FakeModel([
        json.dumps({"intent": "both", "query": "annual leave carry over",
                    "reason": "needs balance and policy"}),
        json.dumps({"answer": "You have 12 annual days left. Up to 5 can carry over if used "
                              "by 31 March.", "citations": ["balance", "p1"],
                    "reason": "balance and policy found"}),
    ])
    result = IntentAgent(model, FakeTools()).run(QUESTION)
    out = {"note": "FAKE MODEL AND FAKE TOOLS. Not a real Gemini run.", "question": QUESTION,
           "stop_reason": result.stop_reason, "answer": result.answer,
           "citations": result.citations, "steps_used": result.steps_used,
           "trace": [asdict(t) for t in result.trace]}
    path = ROOT / "docs" / "evidence" / "w3d2" / "trace.fake.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, indent=2), encoding="utf-8")
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
