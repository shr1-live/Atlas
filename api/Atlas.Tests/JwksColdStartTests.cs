using Atlas.Api.Auth;
using Microsoft.Extensions.Options;
using Xunit;

namespace Atlas.Tests;

/// <summary>
/// A free-tier host wakes up slowly, so the very first key download can fail. With no keys yet the manager retries;
/// with keys already cached, a failed refresh keeps them and makes only one try.
/// </summary>
public class JwksColdStartTests
{
    private sealed class FlakyHandler(int failures, FakeJwksHandler ok) : HttpMessageHandler
    {
        public int Calls;
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            var n = Interlocked.Increment(ref Calls);
            if (n <= failures) throw new HttpRequestException("simulated slow start");
            var invoker = new HttpMessageInvoker(ok);
            return invoker.SendAsync(request, ct);
        }
    }

    private sealed class OneClient(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private static JwksConfigurationManager Manager(HttpMessageHandler handler) =>
        new(new OneClient(handler), Options.Create(new AuthOptions
        {
            Issuer = "https://issuer.example/auth/v1", Audience = "authenticated",
        }));

    [Fact]
    public async Task First_load_retries_after_two_failures_and_then_succeeds()
    {
        var flaky = new FlakyHandler(2, new FakeJwksHandler(new TestKeys()));
        var cfg = await Manager(flaky).GetConfigurationAsync(CancellationToken.None);
        Assert.NotEmpty(cfg.SigningKeys);
        Assert.Equal(3, flaky.Calls);
    }

    [Fact]
    public async Task First_load_gives_up_after_three_failures()
    {
        var flaky = new FlakyHandler(99, new FakeJwksHandler(new TestKeys()));
        await Assert.ThrowsAnyAsync<Exception>(() => Manager(flaky).GetConfigurationAsync(CancellationToken.None));
        Assert.Equal(3, flaky.Calls);
    }
}
