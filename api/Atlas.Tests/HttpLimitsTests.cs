using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;

namespace Atlas.Tests;

/// <summary>W5-X4: per-caller rate limit, HSTS and CSP, request body cap. Each test builds its own host, so the counters start at zero.</summary>
public class HttpLimitsTests
{
    private static WebApplicationFactoryLike With(AtlasFactory f, Dictionary<string, string?>? config = null, string? env = null) => new(f, config, env);

    private sealed class WebApplicationFactoryLike(AtlasFactory f, Dictionary<string, string?>? config, string? env)
    {
        public Microsoft.AspNetCore.Mvc.Testing.WebApplicationFactory<Program> Host { get; } = f.WithWebHostBuilder(b =>
        {
            if (env is not null) b.UseEnvironment(env);
            if (config is not null) b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(config));
        });

        public HttpClient For(AtlasFactory factory, Guid user)
        {
            var c = Host.CreateClient();
            c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", factory.Keys.Token(user));
            return c;
        }
    }

    private static async Task AssertError(HttpResponseMessage r, HttpStatusCode status, string code)
    {
        Assert.Equal(status, r.StatusCode);
        var err = JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("error");
        Assert.Equal(code, err.GetProperty("code").GetString());
        Assert.Matches("^[A-Za-z0-9-]{8,64}$", err.GetProperty("request_id").GetString()!);
    }

    private static readonly Dictionary<string, string?> Three = new() { ["Limits:RequestsPerMinute"] = "3" };

    [Fact]
    public async Task The_121st_request_in_a_minute_is_429_with_retry_after_and_the_standard_body()
    {
        using var f = new AtlasFactory();
        var c = f.ClientFor(Ids.Eva);
        for (var i = 1; i <= 120; i++) Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/v1/me")).StatusCode);
        var r = await c.GetAsync("/api/v1/me");
        await AssertError(r, HttpStatusCode.TooManyRequests, "rate_limited");
        var retry = int.Parse(r.Headers.GetValues("Retry-After").Single());
        Assert.InRange(retry, 1, 60);
    }

    [Fact]
    public async Task Each_signed_in_user_has_their_own_budget()
    {
        using var f = new AtlasFactory();
        var h = With(f, Three);
        var eva = h.For(f, Ids.Eva);
        var max = h.For(f, Ids.Max);
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.OK, (await eva.GetAsync("/api/v1/me")).StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, (await eva.GetAsync("/api/v1/me")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await max.GetAsync("/api/v1/me")).StatusCode);
    }

    [Fact]
    public async Task Callers_without_a_token_share_the_budget_of_their_address_and_get_429_before_401()
    {
        using var f = new AtlasFactory();
        var c = With(f, Three).Host.CreateClient();
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync("/api/v1/me")).StatusCode);
        await AssertError(await c.GetAsync("/api/v1/me"), HttpStatusCode.TooManyRequests, "rate_limited");
    }

    [Fact]
    public async Task The_health_routes_are_not_limited()
    {
        using var f = new AtlasFactory();
        var c = With(f, Three).Host.CreateClient();
        for (var i = 0; i < 10; i++) Assert.NotEqual(HttpStatusCode.TooManyRequests, (await c.GetAsync("/health/live")).StatusCode);
    }

    [Fact]
    public async Task A_limit_of_zero_switches_the_rate_limit_off()
    {
        using var f = new AtlasFactory();
        var c = With(f, new() { ["Limits:RequestsPerMinute"] = "0" }).For(f, Ids.Eva);
        for (var i = 0; i < 130; i++) Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/v1/me")).StatusCode);
    }

    [Fact]
    public async Task Api_responses_carry_a_strict_csp_and_no_hsts_in_development()
    {
        using var f = new AtlasFactory();
        var r = await f.ClientFor(Ids.Eva).GetAsync("/api/v1/me");
        Assert.Equal("default-src 'none'; frame-ancestors 'none'", r.Headers.GetValues("Content-Security-Policy").Single());
        Assert.False(r.Headers.Contains("Strict-Transport-Security"));
    }

    [Fact]
    public async Task Errors_also_carry_the_csp()
    {
        using var f = new AtlasFactory();
        var r = await f.CreateClient().GetAsync("/api/v1/me");
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
        Assert.True(r.Headers.Contains("Content-Security-Policy"));
    }

    [Fact]
    public async Task Hsts_is_set_outside_development_for_one_year_without_preload()
    {
        using var f = new AtlasFactory();
        var r = await With(f, null, "Production").For(f, Ids.Eva).GetAsync("/api/v1/me");
        var hsts = r.Headers.GetValues("Strict-Transport-Security").Single();
        Assert.Contains("max-age=31536000", hsts);
        Assert.DoesNotContain("preload", hsts);
    }

    [Fact]
    public async Task A_body_over_the_cap_is_413_in_the_standard_shape()
    {
        using var f = new AtlasFactory();
        var c = With(f, new() { ["Limits:MaxBodyBytes"] = "1000" }).For(f, Ids.Eva);
        var body = new StringContent(new string('a', 1001), Encoding.UTF8, "application/json");
        await AssertError(await c.PostAsync("/api/v1/leave/requests", body), HttpStatusCode.RequestEntityTooLarge, "too_large");
    }

    [Fact]
    public async Task A_body_under_the_cap_still_reaches_the_route()
    {
        using var f = new AtlasFactory();
        var c = With(f, new() { ["Limits:MaxBodyBytes"] = "1000" }).For(f, Ids.Eva);
        var r = await c.PostAsync("/api/v1/leave/requests", new StringContent("{}", Encoding.UTF8, "application/json"));
        Assert.NotEqual(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
    }

    [Fact]
    public async Task The_default_body_cap_is_one_megabyte()
    {
        using var f = new AtlasFactory();
        var c = f.ClientFor(Ids.Eva);
        var big = new StringContent(new string('a', 1024 * 1024 + 1), Encoding.UTF8, "application/json");
        await AssertError(await c.PostAsync("/api/v1/leave/requests", big), HttpStatusCode.RequestEntityTooLarge, "too_large");
    }
}
