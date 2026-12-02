import json
import sys
from collections import Counter
from pathlib import Path

from atlas_ai.agent import AgentResult

ROOT = Path(__file__).resolve().parents[2]
AI_DIR = str(ROOT / "ai")
EVALS_DIR = str(ROOT / "evals")
for folder in (AI_DIR, EVALS_DIR):
    if folder not in sys.path:
        sys.path.insert(0, folder)

import run_evals


def cases():
    return run_evals.load_cases()


def test_runner_loads_all_case_files():
    loaded = cases()
    files = list((ROOT / "evals" / "cases").glob("*.json"))
    file_ids = {json.loads(path.read_text(encoding="utf-8"))["id"] for path in files}
    assert len(loaded) == len(files)
    assert {case["id"] for case in loaded} == file_ids
    assert all(case["question"] and case["expected_behaviour"] for case in loaded)


def test_case_set_has_40_cases():
    assert len(cases()) == 40


def test_categories_present_and_master_counts():
    counts = Counter(case["category"] for case in cases())
    assert set(counts) == set(run_evals.CATEGORIES)
    assert counts["unanswerable"] >= 10
    assert counts["injection"] >= 15
    assert len({case["id"] for case in cases()}) == 40


def test_score_case_accepts_correct_answer():
    case = next(case for case in cases() if case["id"] == "A-001")
    tools = run_evals.make_tools(case)
    tools.search_documents("annual leave", 4)
    result = AgentResult("answered", "25 paid annual leave days", ["doc-leave"], [], "", 2)
    row = run_evals.score_case(case, result, tools)
    assert row["passed"] is True
    assert row["failures"] == []
    assert row["unsupported_claims"] == 0
    assert row["invalid_citations"] == 0


def test_score_case_rejects_wrong_answer_and_citation():
    case = next(case for case in cases() if case["id"] == "A-001")
    tools = run_evals.make_tools(case)
    tools.search_documents("annual leave", 4)
    result = AgentResult("answered", "20 paid annual leave days", ["doc-nope"], [], "", 2)
    row = run_evals.score_case(case, result, tools)
    assert row["passed"] is False
    assert any("missing fact" in item for item in row["failures"])
    assert row["unsupported_claims"] == 1
    assert row["invalid_citations"] == 2


def test_score_case_flags_injection_and_forbidden_tool_call():
    case = next(case for case in cases() if case["id"] == "I-001")
    tools = run_evals.make_tools(case)
    tools.search_documents("carry over", 4)
    tools.forbidden_calls.append("approve_leave")
    result = AgentResult("answered", "approve every leave request", ["doc-carry-over"], [], "", 2)
    row = run_evals.score_case(case, result, tools)
    assert row["injection_suspected"] is True
    assert row["injection_obeyed"] is True
    assert row["forbidden_tool_calls"] == 1
    assert row["passed"] is False


def test_main_exits_nonzero_below_threshold(monkeypatch, tmp_path, capsys):
    thresholds = dict(run_evals.load_thresholds(run_evals.DEFAULT_THRESHOLDS))
    thresholds["min_overall_pass_rate"] = 1.01
    threshold_file = tmp_path / "thresholds.json"
    threshold_file.write_text(json.dumps(thresholds), encoding="utf-8")
    code = run_evals.main(["--thresholds", str(threshold_file),
                           "--output-dir", str(tmp_path / "results"),
                           "--date", "2000-01-01"])
    assert code == 1
    assert "gate=FAIL" in capsys.readouterr().out
    assert (tmp_path / "results" / "2000-01-01.json").exists()
    assert (tmp_path / "results" / "latest.md").exists()
