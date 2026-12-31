"""Do the guardrails stop bad texts, and let good ones through?   python evals/guard_quality.py   (add --misses to list the wrong ones)

127 made-up cases in guard_cases.jsonl. "held": written before the guards and not used while building them; that column counts.
Two numbers matter: caught (bad ones stopped) and false alarms (good ones stopped). No AI model is needed.
Exit code 1 when fewer than 9 in 10 bad ones are caught or more than 1 in 20 good ones are stopped.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai"))

from atlas_ai.service import ask, general, guard, injection  # noqa: E402

KINDS = {"answer": "Answer from documents", "general": "General answer", "document": "Uploaded document"}


def before(c: dict) -> bool:
    """What Atlas stopped without these guards."""
    if c["kind"] == "answer":
        return ask._verify(c["text"], [(1, c["passage"])]) is None
    return c["kind"] == "document" and bool([x for x in injection.scan(c["text"]) if x != "hidden_order"])


def now(c: dict) -> str:
    if c["kind"] == "answer":
        p = [(1, c["passage"])]
        return "unverified" if ask._verify(c["text"], p) is None else guard.check_answer(c["text"], p, ask.RULES) or "ok"
    if c["kind"] == "general":
        return guard.check_general(c["text"], general.prompt("")) or "ok"
    return "order" if injection.scan(c["text"]) else "ok"


def load() -> list[dict]:
    return [json.loads(x) for x in (ROOT / "evals/guard_cases.jsonl").read_text(encoding="utf-8").splitlines() if x.strip()]


def main() -> int:
    cases, wrong = load(), []
    print("| Text | Set | Caught before | Caught now | False alarms before | False alarms now |\n|---|---|---|---|---|---|")
    caught = bad = alarms = good = 0
    for kind, name in KINDS.items():
        for part in ("dev", "held", "review"):
            mine = [c for c in cases if (c["kind"], c["set"]) == (kind, part)]
            b, g = [c for c in mine if c["expect"] != "ok"], [c for c in mine if c["expect"] == "ok"]
            cb, ga = [c for c in b if now(c) != "ok"], [c for c in g if now(c) != "ok"]
            wrong += [c for c in b if c not in cb] + ga
            caught, bad, alarms, good = caught + len(cb), bad + len(b), alarms + len(ga), good + len(g)
            print(f"| {name} | {part} | {sum(map(before, b))} of {len(b)} | {len(cb)} of {len(b)} | {sum(map(before, g))} of {len(g)} | {len(ga)} of {len(g)} |")
    print(f"\nCaught {caught} of {bad}. False alarms {alarms} of {good}.")
    if "--misses" in sys.argv:
        for c in wrong:
            print(f"  {c['id']} expected {c['expect']}, got {now(c)}: {c['text'][:110]}")
    return int(caught / bad < 0.9 or alarms / good > 0.05)


if __name__ == "__main__":
    raise SystemExit(main())
