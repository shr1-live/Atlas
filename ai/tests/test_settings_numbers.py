import pytest

from atlas_ai.service.config import Settings


@pytest.mark.parametrize("bad", ["nan", "inf", "-0.1", "1.5", "abc", ""])
def test_min_score_bad_value_stops_startup(monkeypatch, bad):
    # Regression: ATLAS_MIN_SCORE=nan was accepted and made the evidence gate (best < min_score) never fire.
    monkeypatch.setenv("ATLAS_MIN_SCORE", bad)
    with pytest.raises(RuntimeError) as err:
        Settings.from_env()
    assert bad not in str(err.value) or bad == ""


@pytest.mark.parametrize("bad", ["-1", "x", "1.5", "999999999"])
def test_daily_answers_bad_value_stops_startup(monkeypatch, bad):
    monkeypatch.setenv("ATLAS_DAILY_MODEL_ANSWERS", bad)
    with pytest.raises(RuntimeError):
        Settings.from_env()


def test_good_values_are_kept(monkeypatch):
    monkeypatch.setenv("ATLAS_MIN_SCORE", "0.7")
    monkeypatch.setenv("ATLAS_DAILY_MODEL_ANSWERS", "0")
    s = Settings.from_env()
    assert s.min_score == 0.7 and s.daily_model_answers == 0
