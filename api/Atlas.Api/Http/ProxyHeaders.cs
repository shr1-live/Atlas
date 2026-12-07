using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Options;

namespace Atlas.Api.Http;

/// <summary>
/// Env name: Proxy__ForwardedHeaders (default false). Turn it on ONLY when the API runs behind a hosting proxy that
/// always sets X-Forwarded-For and X-Forwarded-Proto itself (Render does). With it on, any caller that can reach the
/// API directly (bypassing the proxy) could spoof its address, so never enable it on a host that is reachable without the proxy.
/// </summary>
public class ProxyOptions
{
    public const string Section = "Proxy";
    public bool ForwardedHeaders { get; set; }
}

public static class ProxyHeadersPipeline
{
    public static IServiceCollection AddAtlasProxy(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<ProxyOptions>(config.GetSection(ProxyOptions.Section));
        return services;
    }

    /// <summary>
    /// Place first. Only X-Forwarded-For and X-Forwarded-Proto are read (not X-Forwarded-Host). ForwardLimit 1 takes the
    /// entry the nearest proxy appended, so a client-supplied prefix in the header is ignored. KnownProxies and
    /// KnownNetworks are cleared because the host's proxy addresses are not stable; that is safe only when the host
    /// is reachable through its trusted proxy alone, which is why this stays off unless explicitly enabled.
    /// </summary>
    public static IApplicationBuilder UseAtlasForwardedHeaders(this IApplicationBuilder app)
    {
        var opts = new ForwardedHeadersOptions
        {
            ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto,
            ForwardLimit = 1,
        };
        opts.KnownIPNetworks.Clear();
        opts.KnownProxies.Clear();
        return app.UseWhen(
            ctx => ctx.RequestServices.GetRequiredService<IOptions<ProxyOptions>>().Value.ForwardedHeaders,
            branch => branch.UseForwardedHeaders(opts));
    }
}
