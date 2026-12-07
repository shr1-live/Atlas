using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.Configuration;

namespace Atlas.Tests;

/// <summary>
/// Behind a hosting proxy (Render) every caller has the proxy address. Proxy__ForwardedHeaders=true makes the API trust
/// X-Forwarded-For and X-Forwarded-Proto from the single proxy in front of it. Default is off, so a caller cannot spoof them locally.
/// The rate limiter keys anonymous callers on the remote address, so that is what these tests observe.
/// </summary>
public class ForwardedHeadersTests
{
    private static HttpClient Client(AtlasFactory f, bool on)
    {
        var host = f.WithWebHostBuilder(b => b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Limits:RequestsPerMinute"] = "3",
            ["Proxy:ForwardedHeaders"] = on ? "true" : null,
        })));
        return host.CreateClient();
    }

    private static async Task<HttpStatusCode> Get(HttpClient c, string? xff = null, string? proto = null)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, "/api/v1/me");
        if (xff is not null) req.Headers.TryAddWithoutValidation("X-Forwarded-For", xff);
        if (proto is not null) req.Headers.TryAddWithoutValidation("X-Forwarded-Proto", proto);
        return (await c.SendAsync(req)).StatusCode;
    }

    [Fact]
    public async Task When_off_a_spoofed_forwarded_for_is_ignored_and_everyone_shares_one_budget()
    {
        using var f = new AtlasFactory();
        var c = Client(f, on: false);
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Unauthorized, await Get(c, "10.0.0.1"));
        // a different claimed address does not get a fresh budget
        Assert.Equal(HttpStatusCode.TooManyRequests, await Get(c, "10.0.0.2"));
    }

    [Fact]
    public async Task When_on_each_forwarded_address_gets_its_own_budget()
    {
        using var f = new AtlasFactory();
        var c = Client(f, on: true);
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Unauthorized, await Get(c, "10.0.0.1"));
        Assert.Equal(HttpStatusCode.TooManyRequests, await Get(c, "10.0.0.1"));
        Assert.Equal(HttpStatusCode.Unauthorized, await Get(c, "10.0.0.2"));
    }

    [Fact]
    public async Task When_on_only_one_hop_is_trusted_so_a_client_supplied_prefix_cannot_dodge_the_limit()
    {
        using var f = new AtlasFactory();
        var c = Client(f, on: true);
        // the proxy appends the real caller (10.0.0.9) after whatever the client sent; ForwardLimit 1 reads only that last entry
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Unauthorized, await Get(c, $"192.0.2.{i}, 10.0.0.9"));
        Assert.Equal(HttpStatusCode.TooManyRequests, await Get(c, "192.0.2.77, 10.0.0.9"));
    }

    [Fact]
    public async Task When_on_a_request_without_the_header_still_works_and_keeps_the_connection_address()
    {
        using var f = new AtlasFactory();
        var c = Client(f, on: true);
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Unauthorized, await Get(c));
        Assert.Equal(HttpStatusCode.TooManyRequests, await Get(c));
    }

    [Fact]
    public async Task When_on_a_malformed_forwarded_for_does_not_crash()
    {
        using var f = new AtlasFactory();
        var c = Client(f, on: true);
        Assert.Equal(HttpStatusCode.Unauthorized, await Get(c, "not-an-ip", "https"));
    }

    [Fact]
    public async Task Other_forwarded_headers_are_not_honoured_even_when_on()
    {
        // X-Forwarded-Host is not in the allowed set; a request carrying it is handled as if it were absent
        using var f = new AtlasFactory();
        var c = Client(f, on: true);
        using var req = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        req.Headers.TryAddWithoutValidation("X-Forwarded-Host", "evil.example");
        var r = await c.SendAsync(req);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }
}
