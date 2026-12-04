using System.Collections.Concurrent;
using System.Globalization;

namespace Atlas.Api.Http;

/// <summary>
/// Flood and size limits (W5-X4, TM14). Env names: Limits__RequestsPerMinute (0 = off), Limits__MaxBodyBytes.
/// The Core API has no upload route, so one small cap covers every body (JSON only).
/// </summary>
public class LimitOptions
{
    public const string Section = "Limits";
    public int RequestsPerMinute { get; set; } = 120;
    public long MaxBodyBytes { get; set; } = 1024 * 1024;
    /// <summary>Extra, tighter limit per client address for the anonymous POST /api/v1/access-requests (0 = off).</summary>
    public int AccessRequestsPerMinute { get; set; } = 5;
}

/// <summary>Fixed-window counter per caller key. One instance per app; old windows are dropped as time moves on.</summary>
public sealed class RateLimiter(TimeProvider clock)
{
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);
    private readonly ConcurrentDictionary<string, int> _counts = new();
    private long _current = -1;

    /// <summary>Counts one request. Returns 0 when allowed, else the seconds until the window ends.</summary>
    public int Hit(string key, int limit)
    {
        var now = clock.GetUtcNow().ToUnixTimeMilliseconds();
        var window = now / (long)Window.TotalMilliseconds;
        var seen = Interlocked.Exchange(ref _current, window);
        if (seen != window) PruneOld(window);
        var n = _counts.AddOrUpdate($"{window}|{key}", 1, (_, c) => c + 1);
        if (n <= limit) return 0;
        var endsAt = (window + 1) * (long)Window.TotalMilliseconds;
        return Math.Max(1, (int)Math.Ceiling((endsAt - now) / 1000.0));
    }

    private void PruneOld(long window)
    {
        var prefix = window.ToString(CultureInfo.InvariantCulture) + "|";
        foreach (var k in _counts.Keys)
            if (!k.StartsWith(prefix, StringComparison.Ordinal)) _counts.TryRemove(k, out _);
    }
}

public static class LimitsPipeline
{
    public const string Csp = "default-src 'none'; frame-ancestors 'none'";
    public const string Hsts = "max-age=31536000";

    public static IServiceCollection AddAtlasLimits(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<LimitOptions>(config.GetSection(LimitOptions.Section));
        services.AddSingleton<RateLimiter>();
        return services;
    }

    /// <summary>Early: CSP and HSTS headers (also on errors) and the body cap. Place right after UseAtlasHttp.</summary>
    public static IApplicationBuilder UseAtlasBodyCap(this IApplicationBuilder app)
    {
        var hsts = !app.ApplicationServices.GetRequiredService<IHostEnvironment>().IsDevelopment();
        app.Use(async (ctx, next) =>
        {
            var api = ctx.Request.Path.StartsWithSegments("/api");
            ctx.Response.OnStarting(() =>
            {
                if (api) ctx.Response.Headers["Content-Security-Policy"] = Csp;
                if (hsts) ctx.Response.Headers["Strict-Transport-Security"] = Hsts;
                return Task.CompletedTask;
            });
            if (api)
            {
                var max = ctx.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<LimitOptions>>().Value.MaxBodyBytes;
                if (max > 0)
                {
                    if (ctx.Request.ContentLength > max)
                    {
                        await ErrorWriter.Write(ctx, 413, "too_large", "The request body is too large.");
                        return;
                    }
                    // Chunked bodies have no length up front: Kestrel stops reading past the cap (BadHttpRequestException 413).
                    var feature = ctx.Features.Get<Microsoft.AspNetCore.Http.Features.IHttpMaxRequestBodySizeFeature>();
                    if (feature is { IsReadOnly: false }) feature.MaxRequestBodySize = max;
                }
            }
            await next();
        });
        return app;
    }

    /// <summary>After authentication: 120 requests a minute per signed-in user, else per client address. Health routes are not limited.</summary>
    public static IApplicationBuilder UseAtlasRateLimit(this IApplicationBuilder app)
    {
        app.Use(async (ctx, next) =>
        {
            var limit = ctx.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<LimitOptions>>().Value.RequestsPerMinute;
            if (limit > 0 && ctx.Request.Path.StartsWithSegments("/api"))
            {
                var sub = ctx.User.Identity?.IsAuthenticated == true ? ctx.User.FindFirst("sub")?.Value : null;
                var key = sub is not null ? "u:" + sub : "ip:" + (ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown");
                var wait = ctx.RequestServices.GetRequiredService<RateLimiter>().Hit(key, limit);
                if (wait > 0)
                {
                    ctx.Response.Headers["Retry-After"] = wait.ToString(CultureInfo.InvariantCulture);
                    await ErrorWriter.Write(ctx, 429, "rate_limited", "Too many requests. Try again in a moment.");
                    return;
                }
            }
            await next();
        });
        return app;
    }
}
