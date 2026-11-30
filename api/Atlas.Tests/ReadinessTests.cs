using Atlas.Api.Http;
using Xunit;

namespace Atlas.Tests;

public class ReadinessTests
{
    private static readonly TimeSpan Short = TimeSpan.FromMilliseconds(20);

    [Fact]
    public async Task A_cold_start_that_fails_twice_then_connects_is_ready()
    {
        var calls = 0;
        var ok = await Readiness.ProbeWithRetryAsync(_ => Task.FromResult(++calls >= 3), 3, TimeSpan.FromSeconds(1), Short, default);
        Assert.True(ok);
        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task A_slow_first_try_is_cut_off_and_the_second_try_can_pass()
    {
        var calls = 0;
        var ok = await Readiness.ProbeWithRetryAsync(async t =>
        {
            if (++calls == 1) { await Task.Delay(TimeSpan.FromSeconds(10), t); return true; }
            return true;
        }, 3, TimeSpan.FromMilliseconds(100), Short, default);
        Assert.True(ok);
        Assert.Equal(2, calls);
    }

    [Fact]
    public async Task A_database_that_stays_down_is_not_ready_after_the_attempts_and_throws_nothing()
    {
        var calls = 0;
        var ok = await Readiness.ProbeWithRetryAsync(_ => { calls++; throw new InvalidOperationException("down"); }, 3,
            TimeSpan.FromSeconds(1), Short, default);
        Assert.False(ok);
        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task A_cancelled_caller_stops_the_retries()
    {
        using var cts = new CancellationTokenSource();
        var calls = 0;
        var ok = await Readiness.ProbeWithRetryAsync(_ => { calls++; cts.Cancel(); return Task.FromResult(false); }, 5,
            TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(5), cts.Token);
        Assert.False(ok);
        Assert.Equal(1, calls);
    }
}
