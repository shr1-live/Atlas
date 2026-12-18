using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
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
        await AssertError(await c.PostAsync("/api/v1/admin/departments", body), HttpStatusCode.RequestEntityTooLarge, "too_large");
    }

    [Fact]
    public async Task A_body_under_the_cap_still_reaches_the_route()
    {
        using var f = new AtlasFactory();
        var c = With(f, new() { ["Limits:MaxBodyBytes"] = "1000" }).For(f, Ids.Eva);
        var r = await c.PostAsync("/api/v1/admin/departments", new StringContent("{}", Encoding.UTF8, "application/json"));
        Assert.NotEqual(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
    }

    [Fact]
    public async Task The_default_body_cap_is_one_megabyte()
    {
        using var f = new AtlasFactory();
        var c = f.ClientFor(Ids.Eva);
        var big = new StringContent(new string('a', 1024 * 1024 + 1), Encoding.UTF8, "application/json");
        await AssertError(await c.PostAsync("/api/v1/admin/departments", big), HttpStatusCode.RequestEntityTooLarge, "too_large");
    }

    // Chunked bodies (no Content-Length). Kestrel enforces the cap while the body is read (IHttpMaxRequestBodySizeFeature,
    // set by UseAtlasBodyCap) and throws BadHttpRequestException 413, which the exception handler maps to the standard shape.
    // The in-memory TestServer does NOT enforce IHttpMaxRequestBodySizeFeature: it lets an over-cap chunked body through to
    // the route. So two honest tests: one records that limitation (so nobody thinks it is covered), one proves the mapping
    // by making the request body throw exactly what Kestrel throws. The real enforcement is Kestrel's and is not covered by
    // an automated test here (see docs/API-CONTRACT.md); it needs a real Kestrel run (manual curl with --header "Transfer-Encoding: chunked").

    private static HttpRequestMessage Chunked(int bytes)
    {
        var content = new StreamContent(new NonSeekable(Encoding.UTF8.GetBytes("{\"x\":\"" + new string('a', bytes) + "\"}")));
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        var req = new HttpRequestMessage(HttpMethod.Post, "/api/v1/admin/departments") { Content = content };
        req.Headers.TransferEncodingChunked = true;
        Assert.Null(content.Headers.ContentLength);
        return req;
    }

    [Fact]
    public async Task Limitation_TestServer_does_not_enforce_the_cap_on_a_chunked_body()
    {
        using var f = new AtlasFactory();
        var c = With(f, new() { ["Limits:MaxBodyBytes"] = "1000" }).For(f, Ids.Eva);
        using var req = Chunked(5000);
        var r = await c.SendAsync(req);
        // Not 413: the test host never applies MaxRequestBodySize, so the body reaches the route. On Kestrel this is 413.
        Assert.NotEqual(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
    }

    /// <summary>Makes the request body throw what Kestrel throws once a chunked body passes the cap.</summary>
    private sealed class KestrelLikeCap : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use(async (ctx, nxt) =>
            {
                if (ctx.Request.ContentLength is null && ctx.Request.Path.StartsWithSegments("/api"))
                    ctx.Request.Body = new ThrowingBody();
                await nxt();
            });
            next(app);
        };
    }

    private sealed class ThrowingBody : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => throw new Microsoft.AspNetCore.Http.BadHttpRequestException("Request body too large.", 413);
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) => throw new Microsoft.AspNetCore.Http.BadHttpRequestException("Request body too large.", 413);
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }

    [Fact]
    public async Task A_chunked_body_that_the_server_cuts_off_at_the_cap_is_413_in_the_standard_shape()
    {
        using var f = new AtlasFactory();
        var host = f.WithWebHostBuilder(b => b.ConfigureServices(s => s.AddSingleton<IStartupFilter, KestrelLikeCap>()));
        var c = host.CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", f.Keys.Token(Ids.Eva));
        using var req = Chunked(5000);
        await AssertError(await c.SendAsync(req), HttpStatusCode.RequestEntityTooLarge, "too_large");
    }

    /// <summary>A stream that cannot report its length, so HttpClient sends it chunked without Content-Length.</summary>
    private sealed class NonSeekable(byte[] data) : Stream
    {
        private readonly MemoryStream _inner = new(data);
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count) => _inner.Read(buffer, offset, count);
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    }
}
