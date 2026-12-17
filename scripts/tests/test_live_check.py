import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location("live_check", Path(__file__).resolve().parents[1] / "live_check.py")
lc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lc)


def _fake(answers):
    it = iter(answers)
    return lambda url, timeout: next(it)


def test_first_good_answer_wins(monkeypatch):
    monkeypatch.setattr(lc, "probe", _fake([(200, 1.0, '{"status":"ok"}')]))
    r = lc.check("core", "u", 3, 5, 45, True, sleep=lambda s: None)
    assert r["ok"] and r["attempts"] == 1 and not r["cold"] and not r["slow"]


def test_cold_start_then_retry_is_ok_but_marked_cold(monkeypatch):
    monkeypatch.setattr(lc, "probe", _fake([(0, 30.0, "TimeoutError"), (200, 2.0, '{"status":"ok"}')]))
    r = lc.check("ai", "u", 3, 5, 45, True, sleep=lambda s: None)
    assert r["ok"] and r["attempts"] == 2


def test_status_not_ok_counts_as_down(monkeypatch):
    monkeypatch.setattr(lc, "probe", _fake([(200, 1.0, '{"status":"degraded"}')] * 2))
    r = lc.check("core", "u", 2, 5, 45, True, sleep=lambda s: None)
    assert not r["ok"] and r["attempts"] == 2


def test_slow_answer_is_flagged(monkeypatch):
    monkeypatch.setattr(lc, "probe", _fake([(200, 50.0, "<html>")]))
    r = lc.check("web", "u", 1, 60, 45, False, sleep=lambda s: None)
    assert r["ok"] and r["slow"]


def test_main_exit_codes(monkeypatch):
    monkeypatch.setattr(lc, "probe", lambda url, timeout: (200, 1.0, '{"status":"ok"}'))
    assert lc.main(["--retries", "1"]) == 0
    monkeypatch.setattr(lc, "probe", lambda url, timeout: (503, 1.0, ""))
    monkeypatch.setattr(lc.time, "sleep", lambda s: None)
    assert lc.main(["--retries", "1"]) == 1
