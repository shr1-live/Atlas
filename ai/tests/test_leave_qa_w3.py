"""QA review W3: the draft must not propose what Core would refuse on Send (400 bad_dates)."""
from test_leave_workflow import FakeCore, form, wf

from atlas_ai.llm import FakeModel


def test_range_across_two_years_is_refused_not_proposed():
    r = wf(FakeModel([form(start_date="2026-12-30", end_date="2027-01-05")]), FakeCore()).run("q1", "x")
    assert r["status"] == "refused" and r["refusal"]["code"] == "crosses_year"


def test_half_day_over_several_days_is_refused_not_proposed():
    r = wf(FakeModel([form(half_day=True)]), FakeCore()).run("q2", "x")  # 12th to 14th
    assert r["status"] == "refused" and r["refusal"]["code"] == "half_day_one_day"


def test_zero_working_days_is_refused_not_proposed():
    r = wf(FakeModel([form()]), FakeCore(days=0)).run("q3", "x")
    assert r["status"] == "refused" and r["refusal"]["code"] == "no_working_days"
