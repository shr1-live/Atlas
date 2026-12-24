using System.Net;
using Atlas.Api.Auth;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using Xunit;

namespace Atlas.Tests;

/// <summary>
/// A free-tier host wakes up slowly, so the very first key download can fail or hang. The first load is one shared
/// download with three tries; a refresh with keys already cached makes a single try and keeps the old keys.
/// </summary>
public class JwksColdStartTests
{
    private static readonly TestKeys Keys = new();

    /// <summary>Calls a script per request number (1, 2, 3 ...). Counts every call.</summary>
    private sealed class Scripted(Func<int, CancellationToken, Task<HttpResponseMessage>> script) : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            script(Interlocked.Increment(ref Calls), ct);
    }

    private sealed class OneClient(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static HttpResponseMessage Ok() => new(HttpStatusCode.OK)
    {
        Content = new StringContent(Keys.JwksJson(), System.Text.Encoding.UTF8, "application/json"),
    };

    private static Task<HttpResponseMessage> Down() => throw new HttpRequestException("simulated slow start");

    private static JwksConfigurationManager Manager(HttpMessageHandler handler, TimeSpan? minRefresh = null) =>
        new(new OneClient(handler),
            Options.Create(new AuthOptions { Issuer = "https://issuer.example/auth/v1", Audience = "authenticated" }),
            log: null, backoff: _ => TimeSpan.Zero, minRefresh: minRefresh);

    [Fact]
    public async Task First_load_tries_again_after_two_failures_and_then_succeeds()
    {
        var h = new Scripted((n, _) => n <= 2 ? Down() : Task.FromResult(Ok()));
        var cfg = await Manager(h).GetConfigurationAsync(CancellationToken.None);
        Assert.NotEmpty(cfg.SigningKeys);
        Assert.Equal(3, h.Calls);
    }

    [Fact]
    public async Task First_load_gives_up_after_three_tries_with_the_real_error()
    {
        var h = new Scripted((_, _) => Down());
        await Assert.ThrowsAsync<HttpRequestException>(() => Manager(h).GetConfigurationAsync(CancellationToken.None));
        Assert.Equal(3, h.Calls);
    }

    [Fact]
    public async Task A_404_is_not_tried_again()
    {
        var h = new Scripted((_, _) => Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound)));
        var e = await Assert.ThrowsAsync<HttpRequestException>(() => Manager(h).GetConfigurationAsync(CancellationToken.None));
        Assert.Equal(HttpStatusCode.NotFound, e.StatusCode);
        Assert.Equal(1, h.Calls);
    }

    [Fact]
    public async Task A_503_is_tried_again()
    {
        var h = new Scripted((n, _) => Task.FromResult(n == 1 ? new HttpResponseMessage(HttpStatusCode.ServiceUnavailable) : Ok()));
        await Manager(h).GetConfigurationAsync(CancellationToken.None);
        Assert.Equal(2, h.Calls);
    }

    [Fact]
    public async Task Requests_that_arrive_together_share_one_first_load()
    {
        var release = new TaskCompletionSource();
        var h = new Scripted(async (_, _) => { await release.Task; return Ok(); });
        var m = Manager(h);
        var all = Enumerable.Range(0, 6).Select(_ => m.GetConfigurationAsync(CancellationToken.None)).ToArray();
        release.SetResult();
        var cfgs = await Task.WhenAll(all);
        Assert.Equal(1, h.Calls);
        Assert.All(cfgs, c => Assert.Same(cfgs[0], c));
    }

    [Fact]
    public async Task A_request_that_gives_up_does_not_stop_the_download()
    {
        var release = new TaskCompletionSource();
        var h = new Scripted(async (_, _) => { await release.Task; return Ok(); });
        var m = Manager(h);
        using var cts = new CancellationTokenSource();
        var first = m.GetConfigurationAsync(cts.Token);
        cts.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => first);
        release.SetResult();
        var cfg = await m.GetConfigurationAsync(CancellationToken.None); // the same download finishes for the next request
        Assert.NotEmpty(cfg.SigningKeys);
        Assert.Equal(1, h.Calls);
    }

    [Fact]
    public async Task After_a_failed_first_load_the_next_request_fails_fast_instead_of_starting_over()
    {
        var h = new Scripted((_, _) => Down());
        var m = Manager(h);
        await Assert.ThrowsAsync<HttpRequestException>(() => m.GetConfigurationAsync(CancellationToken.None));
        await Assert.ThrowsAsync<HttpRequestException>(() => m.GetConfigurationAsync(CancellationToken.None));
        Assert.Equal(3, h.Calls); // the second request reused the failure; it did not start 3 more tries
    }

    [Fact]
    public async Task A_refresh_with_keys_in_hand_makes_one_try_and_keeps_the_old_keys()
    {
        var h = new Scripted((n, _) => n == 1 ? Task.FromResult(Ok()) : Down());
        var m = Manager(h, minRefresh: TimeSpan.Zero);
        var first = await m.GetConfigurationAsync(CancellationToken.None);
        m.RequestRefresh();
        var again = await m.GetConfigurationAsync(CancellationToken.None);
        Assert.Same(first, again);
        Assert.Equal(2, h.Calls);
    }

    [Fact]
    public void The_key_client_allows_15_seconds()
    {
        var sp = new ServiceCollection().AddLogging().AddAtlasAuth(new ConfigurationBuilder().Build()).BuildServiceProvider();
        Assert.Equal(TimeSpan.FromSeconds(15), sp.GetRequiredService<IHttpClientFactory>().CreateClient(JwksConfigurationManager.ClientName).Timeout);
    }
}
