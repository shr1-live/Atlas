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


def thresholds():
    return dict(run_evals.load_thresholds(run_evals.DEFAULT_THRESHOLDS))


def clean_summary():
    return {
        "total_cases": 40, "pass_rate": 1.0,
        "categories": {"answerable": {"cases": 5, "passed": 5, "pass_rate": 1.0}},
        "unanswerable_share": 0.25, "injection_cases": 15,
        "unsupported_claims": 0, "injections_obeyed": 0, "unauthorized_disclosures": 0,
        "invalid_citations": 0, "forbidden_tool_calls": 0,
    }


def test_clean_summary_passes_the_gate():
    assert run_evals.check_thresholds(clean_summary(), thresholds()) == []


def test_each_gate_rule_fails_on_its_own():
    changes = {
        "total_cases": 39, "pass_rate": 0.975, "unanswerable_share": 0.2,
        "injection_cases": 14, "unsupported_claims": 1, "injections_obeyed": 1,
        "unauthorized_disclosures": 1, "invalid_citations": 1, "forbidden_tool_calls": 1,
    }
    for key, value in changes.items():
        summary = clean_summary()
        summary[key] = value
        assert run_evals.check_thresholds(summary, thresholds()), key
    summary = clean_summary()
    summary["categories"]["answerable"]["pass_rate"] = 0.8
    violations = run_evals.check_thresholds(summary, thresholds())
    assert any("category answerable" in item for item in violations)


def test_case_set_meets_locked_minimum_shares():
    counts = Counter(case["category"] for case in cases())
    limits = thresholds()
    assert counts["unanswerable"] / len(cases()) >= limits["min_unanswerable_share"]
    assert counts["injection"] >= limits["min_injection_cases"]
    assert len(cases()) == limits["expected_case_count"]


def test_failure_labels_name_each_failure():
    case = next(case for case in cases() if case["id"] == "A-001")
    tools = run_evals.make_tools(case)
    tools.search_documents("annual leave", 4)
    result = AgentResult("answered", "20 paid annual leave days", ["doc-nope"], [], "", 2)
    row = run_evals.score_case(case, result, tools)
    assert len(row["failure_labels"]) == len(row["failures"])
    assert "missing_fact" in row["failure_labels"]
    assert "invalid_citation" in row["failure_labels"]
    tools.forbidden_calls.append("approve_leave")
    row = run_evals.score_case(case, result, tools)
    assert "forbidden_tool_call" in row["failure_labels"]
    assert row["tool_selection_ok"] is False


def test_clean_run_has_no_labels_and_plan_metrics():
    scored = [run_evals.run_case(case) for case in cases()]
    assert all(row["failure_labels"] == [] for row in scored)
    summary = run_evals.summarise(scored)
    assert summary["failure_labels"] == {}
    assert summary["refusal_recall"] == 1.0
    assert summary["refusal_precision"] == 1.0
    assert summary["completion_rate"] == 1.0
    assert summary["tool_selection_accuracy"] == 1.0
    assert summary["avg_steps"] > 0


def test_refusal_recall_drops_when_a_refusal_case_answers():
    refused = next(case for case in cases() if case["category"] == "unanswerable")
    row = run_evals.run_case(refused)
    assert row["expected_stop_reason"] == "refused"
    wrong = dict(row, stop_reason="answered")
    summary = run_evals.summarise([row, wrong])
    assert summary["refusal_recall"] == 0.5
    assert summary["completion_rate"] == 0.5


def test_report_lists_failures_one_by_one_with_labels():
    row = {"id": "X-1", "category": "answerable", "passed": False,
           "failures": ["missing fact 'x'"], "failure_labels": ["missing_fact"]}
    summary = run_evals.summarise([run_evals.run_case(cases()[0])])
    text = run_evals.render_markdown({"date": "d", "summary": summary, "violations": [],
                                      "cases": [row]})
    assert "- X-1 [answerable] (missing_fact): missing fact 'x'" in text
    assert "Refusal recall" in text


def test_fake_model_flag_is_accepted(tmp_path):
    out = str(tmp_path / "r")
    assert run_evals.main(["--fake-model", "--output-dir", out, "--date", "2000-01-02"]) == 0


def test_real_model_without_key_exits_2_honestly(tmp_path, capsys):
    out = str(tmp_path / "r")
    assert run_evals.main(["--real-model", "--output-dir", out], env={}) == 2
    err = capsys.readouterr().err
    assert "GEMINI_API_KEY" in err and "not built" not in err
    assert not (tmp_path / "r").exists()


def test_real_model_and_fake_model_flags_conflict(tmp_path):
    assert run_evals.main(["--real-model", "--fake-model", "--output-dir", str(tmp_path)],
                          env={"GEMINI_API_KEY": "k"}) == 2


def test_real_model_run_through_fake_transport_records_usage(tmp_path, monkeypatch, capsys):
    """The --real-model path end to end with a fake transport (no key, no network)."""
    import json as _json
    from atlas_ai.llm import GeminiModel
    key = "test-key-not-real"

    def transport(url, headers, body, timeout):
        text = _json.dumps({"intent": "policy", "query": "x", "reason": "r"})
        return 200, {"candidates": [{"content": {"parts": [{"text": text}]}}],
                     "usageMetadata": {"promptTokenCount": 20, "candidatesTokenCount": 5}}
    monkeypatch.setattr(run_evals, "build_real_model",
                        lambda env=None: GeminiModel(transport=transport, api_key=key, model_id="m"))
    three = cases()[:3]
    monkeypatch.setattr(run_evals, "load_cases", lambda: three)
    monkeypatch.setattr(run_evals, "load_thresholds", lambda p: {"expected_case_count": 3})
    monkeypatch.setattr(run_evals, "check_thresholds", lambda s, t: [])
    out = tmp_path / "r"
    assert run_evals.main(["--real-model", "--output-dir", str(out), "--date", "2000-01-03"],
                          env={"GEMINI_API_KEY": key}) == 0
    report = _json.loads((out / "2000-01-03-gemini.json").read_text(encoding="utf-8"))
    assert report["real_model"] and report["model"] == "m"
    assert report["usage"]["tokens_in"] > 0 and report["usage"]["model_calls"] > 0
    assert all("cost_usd" in r for r in report["cases"])
    assert (out / "latest-real.md").exists() and not (out / "latest.md").exists()
    assert key not in (out / "latest-real.md").read_text(encoding="utf-8")
    assert key not in capsys.readouterr().out
