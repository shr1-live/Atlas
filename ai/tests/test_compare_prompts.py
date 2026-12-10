"""evals/compare_prompts.py: review fixes W4 (empty case list, placeholder order, --date)."""
import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def load():
    sys.path.insert(0, str(ROOT / "evals"))
    spec = importlib.util.spec_from_file_location("compare_prompts_under_test", ROOT / "evals" / "compare_prompts.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_a_question_that_contains_a_placeholder_is_not_substituted():
    cp = load()
    out = cp.render("Q: {question}\nD: {data}", "what is {data}?", [(1, "passage with {question}")])
    assert out == "Q: what is {data}?\nD: [1] passage with {question}"


def test_no_cases_gives_a_report_without_crashing(tmp_path, monkeypatch):
    cp = load()
    monkeypatch.setattr(cp.run_evals, "load_cases", lambda *a, **k: [])
    out = tmp_path / "report.md"
    assert cp.main(["--output", str(out), "--date", "2030-01-02"]) == 0
    text = out.read_text(encoding="utf-8")
    assert "Date: 2030-01-02" in text
    assert "Cases used: 0 of 0" in text
    assert "n/a" in text
