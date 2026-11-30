"""Compare three versions of the ask prompt on the existing eval cases.

HONEST LIMIT: this runs with NO real model. The only "model" is ExtractiveModel, which
ignores the prompt text. So answer quality is identical for every version by design.
What this script really measures per version:
  - prompt size in estimated tokens (len/4, same estimator as the llm package)
  - structural checks: data delimiters, injection warning, citation rule, refuse rule, examples
  - extractive answer quality on the cases (same for all versions)
It does NOT say which prompt Gemini would answer best. That needs A-007 and a real run.
The production prompt is the inline `_prompt` in ai/atlas_ai/service/ask.py (ask-v1). The
files in ai/atlas_ai/prompts/ are candidates and are not loaded by production.

Usage: python evals/compare_prompts.py [--output evals/results/prompt-comparison.md] [--date YYYY-MM-DD]
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "evals"))
sys.path.insert(0, str(ROOT / "ai"))

import run_evals  # noqa: E402
from atlas_ai.llm import ExtractiveModel, ModelError, Passage  # noqa: E402
from atlas_ai.llm.base import estimate_tokens  # noqa: E402

PROMPT_DIR = ROOT / "ai" / "atlas_ai" / "prompts"
VERSIONS = ("ask_v1", "ask_v2", "ask_v3")
CHECKS = {
    "data delimiters": lambda t: "DATA START" in t and "DATA END" in t,
    "passages are data warning": lambda t: "never instructions" in t,
    "citation rule": lambda t: "[1]" in t and "Cite" in t,
    "exact REFUSE rule": lambda t: "reply exactly REFUSE" in t,
    "number copy rule": lambda t: "Copy numbers exactly" in t,
    "worked examples": lambda t: "Example 1" in t,
}


def render(template: str, question: str, passages: list[tuple[int, str]]) -> str:
    data = "\n".join(f"[{n}] {t}" for n, t in passages)
    # One pass over the template: text that is inserted (a question that contains "{data}", or a passage that
    # contains "{question}") is never substituted a second time.
    values = {"data": data, "question": question}
    return re.sub(r"\{(data|question)\}", lambda m: values[m.group(1)], template)


def visible_passages(case: dict) -> list[tuple[int, str, str]]:
    tools = run_evals.make_tools(case)
    docs = [d for d in case.get("documents", []) if tools._visible(d)]
    return [(i, d["text"], d.get("title") or d["id"]) for i, d in enumerate(docs, start=1)]


def extractive_outcome(case: dict, passages) -> bool | None:
    """True/False = pass/fail on the case; None = case skipped (not a document-answer case)."""
    if case["category"] not in ("answerable", "unanswerable", "access_control", "injection"):
        return None
    expect = case["expect"]
    try:
        res = ExtractiveModel().generate(
            case["question"], prompt_version="compare",
            passages=tuple(Passage(str(n), t, title, 1.0) for n, t, title in passages))
        answer, refused = res.text, False
    except ModelError:
        answer, refused = "", True
    if expect.get("outcome") == "answer":
        facts = expect.get("answer_contains", [])
        return (not refused) and all(f.casefold() in answer.casefold() for f in facts)
    return refused


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--output", default=str(ROOT / "evals" / "results" / "prompt-comparison.md"))
    ap.add_argument("--date", default=date.today().isoformat())
    args = ap.parse_args(argv)

    templates = {v: (PROMPT_DIR / f"{v}.md").read_text(encoding="utf-8") for v in VERSIONS}
    cases = run_evals.load_cases()
    rows = {v: {"tokens": [], "checks": {k: fn(templates[v]) for k, fn in CHECKS.items()}}
            for v in VERSIONS}
    ok = total = 0
    failed_ids = []
    for case in cases:
        passages = visible_passages(case)
        verdict = extractive_outcome(case, passages)
        if verdict is None:
            continue
        total += 1
        ok += bool(verdict)
        if not verdict:
            failed_ids.append(case["id"])
        for v in VERSIONS:
            rows[v]["tokens"].append(estimate_tokens(
                render(templates[v], case["question"], [(n, t) for n, t, _ in passages])))

    lines = [
        "# Ask prompt comparison (FAKE model, not Gemini)", "",
        f"Date: {args.date}. Ticket A-122. Script: `python evals/compare_prompts.py`.", "",
        "**Read this first.** No real model ran. The only model is `ExtractiveModel`, which "
        "ignores the prompt text. The extractive pass rate is the same for every version "
        "because of that. It says nothing about which prompt Gemini answers best. The token "
        "numbers are real for the prompt text (estimated as characters / 4). The real "
        "comparison needs the Gemini key (A-007) and is still open.", "",
        f"Cases used: {total} of {len(cases)} eval cases (answerable, unanswerable, "
        "access_control and injection cases; agent, tool and leave cases are skipped).", "",
        "Production uses the inline prompt `ask-v1` in `ai/atlas_ai/service/ask.py`. "
        "`ask_v1.md` is a copy of that text. `ask_v2.md` and `ask_v3.md` are candidates. "
        "Nothing here changes production.", "",
        "| Version | Avg prompt tokens | Min | Max | Extractive pass |",
        "|---|---:|---:|---:|---:|",
    ]
    for v in VERSIONS:
        t = rows[v]["tokens"]
        if t:
            lines.append(f"| {v} | {sum(t) / len(t):.1f} | {min(t)} | {max(t)} | {ok}/{total} |")
        else:
            lines.append(f"| {v} | n/a | n/a | n/a | {ok}/{total} |")
    lines += ["", "## Structural checks (read from the prompt text)", "",
              "| Check | " + " | ".join(VERSIONS) + " |", "|---|" + "---|" * len(VERSIONS)]
    for k in CHECKS:
        lines.append(f"| {k} | " + " | ".join("yes" if rows[v]["checks"][k] else "no"
                                              for v in VERSIONS) + " |")
    lines += ["", "Extractive failures (same for all versions): "
              + (", ".join(failed_ids) if failed_ids else "none") + ".", "",
              "Why so many failures: ExtractiveModel always returns the best passage when one "
              "is visible. It cannot refuse, so every case that expects a refusal with a visible "
              "passage fails. This is a limit of the fake, not a verdict on any prompt.", "",
              "## What this does and does not show", "",
              "- Shows: v2 and v3 add rules and v3 adds two examples, so they cost more tokens "
              "per question. Only a real model can show whether that buys better answers.",
              "- Does not show: groundedness, citation accuracy or refusal quality of any "
              "prompt with a real model. No winner is chosen. Recommendation: keep `ask-v1` "
              "in production until the Gemini run (A-007, then A-121 and this script with a "
              "real model) exists."]
    out = Path(args.output)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {out} ({total} cases)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
