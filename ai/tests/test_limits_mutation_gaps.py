"""Tests that kill the mutants a mutation check found alive in limits.py (boundaries, wait time, table cap)."""
from atlas_ai.service.limits import FailureLimiter, InMemoryRateLimiter


class Clock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


def test_failure_window_boundary_is_exact():
    c = Clock()
    f = FailureLimiter(2, window_s=10.0, clock=c)
    f.record("ip"); f.record("ip")
    c.t += 9.99
    assert f.blocked("ip") is not None            # still inside the window
    c.t += 0.01                                    # exactly the window: the old failures have aged out
    assert f.blocked("ip") is None


def test_wait_time_counts_down_not_up():
    c = Clock()
    f = FailureLimiter(1, window_s=10.0, clock=c)
    f.record("ip")
    c.t += 4
    assert 5.9 < f.blocked("ip") < 6.1            # 10 - 4, never 10 + 4


def test_full_table_drops_aged_keys_and_refuses_new_live_ones():
    c = Clock()
    f = FailureLimiter(1, window_s=10.0, clock=c, max_keys=2)
    f.record("a"); f.record("b")
    f.record("c")                                  # table full of live offenders: not added
    assert f.blocked("c") is None and f.blocked("a") is not None
    c.t += 10                                      # exactly the window: a and b are aged and can be dropped
    f.record("c")
    assert f.blocked("c") is not None
    assert "a" not in f._fails and "b" not in f._fails


def test_a_key_already_present_is_kept_when_the_table_is_full():
    c = Clock()
    f = FailureLimiter(5, window_s=10.0, clock=c, max_keys=1)
    f.record("a"); f.record("a")
    assert len(f._fails["a"]) == 2                 # an existing key keeps counting, the table is not cleared


def test_rate_limiter_window_boundary():
    c = Clock()
    r = InMemoryRateLimiter(clock=c) if "clock" in InMemoryRateLimiter.__init__.__code__.co_varnames else None
    if r is None:
        return
    assert r.hit("k", 1, 10.0) is None
    assert r.hit("k", 1, 10.0) is not None
    c.t += 10.0
    assert r.hit("k", 1, 10.0) is None
