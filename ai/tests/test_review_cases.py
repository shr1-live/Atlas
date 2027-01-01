"""The 30 invented pull requests of evals/review_quality.py are what they say. No model runs here."""
import subprocess
import sys
from pathlib import Path

import pytest

EVALS = Path(__file__).resolve().parents[2] / "evals"


@pytest.fixture(scope="module")
def rq():
    sys.path.insert(0, str(EVALS))
    try:
        return pytest.importorskip("review_quality", reason="needs the packages of Atlas Fixer")
    finally:
        sys.path.remove(str(EVALS))


def test_twenty_with_a_fault_and_ten_clean(rq):
    ids = [c[0] for c in rq.CASES]
    assert len(set(ids)) == 30 and sum(i[0] == "f" for i in ids) == 20 and all((c[3] is None) == (c[0][0] == "c") for c in rq.CASES)
    for c in rq.CASES:
        for path, (before, after) in rq.files_of(c).items():
            assert before != after
            if path.endswith(".py"):
                compile(after, path, "exec")


def test_a_hit_needs_the_file_and_the_words(rq):
    case = next(c for c in rq.CASES if c[0] == "f05")
    d = {"title": "SQL injection in the search", "reason": "", "file": "app/store.py"}
    assert rq.hits(case, [d, {**d, "file": "README.md"}, {**d, "title": "Slow"}]) == [True, False, False]
    assert rq.hits(next(c for c in rq.CASES if c[0] == "c01"), [d]) == [False]


def test_the_report_counts_what_failed(rq):
    d = {"title": "x", "reason": "", "file": "a", "line": 1, "severity": "low", "sure": True}
    rows = [{"id": "c01", "seconds": 5, "runs": [], "defects": [{**d, "hit": False}]}, {"id": "f01", "seconds": 7, "runs": [], "defects": [{**d, "hit": True}]}, {"id": "f02", "seconds": 1, "error": "no"}]
    said = rq.report(rows)
    assert "1 of 2 (1 of them marked sure). Missed: f02" in said and "1 of 1 (c01)" in said and "Could not be reviewed: 1." in said


@pytest.mark.parametrize("case_id", ["base", *[f"c{n:02d}" for n in range(1, 11)]])
def test_the_clean_ones_keep_the_tests_of_the_app_green(rq, tmp_path, case_id):
    case = ("base", "", [], None) if case_id == "base" else next(c for c in rq.CASES if c[0] == case_id)
    rq.write(case, tmp_path / "app")
    r = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"], cwd=tmp_path / "app", capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stdout[-800:]
