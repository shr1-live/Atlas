using Sentry;
using Sentry.AspNetCore;
using Sentry.Extensibility;

namespace Atlas.Api.Http;

/// <summary>Error tracking (Sentry). Off unless a DSN is set (SENTRY_DSN or Sentry__Dsn): then UseSentry is never called,
/// nothing is initialised and no request is made. When on, only errors are sent (no tracing, no breadcrumbs), and every
/// event goes through <see cref="Scrub"/>: no headers, cookies, bodies, query strings, user or exception message text.</summary>
public static class Monitoring
{
    private const string Redacted = "[redacted]";

    /// <summary>The DSN from configuration (Sentry:Dsn, that is the env var Sentry__Dsn) or the env var SENTRY_DSN; null when unset.</summary>
    public static string? Dsn(IConfiguration config, Func<string, string?> env)
    {
        var dsn = config["Sentry:Dsn"];
        if (string.IsNullOrWhiteSpace(dsn)) dsn = env("SENTRY_DSN");
        return string.IsNullOrWhiteSpace(dsn) ? null : dsn.Trim();
    }

    /// <summary>SENTRY_ENVIRONMENT, else "production" on Render (RENDER=true), else "development".</summary>
    public static string Environment(Func<string, string?> env)
    {
        var name = env("SENTRY_ENVIRONMENT");
        if (!string.IsNullOrWhiteSpace(name)) return name.Trim();
        return env("RENDER") == "true" ? "production" : "development";
    }

    /// <summary>SENTRY_RELEASE, else the git SHA Render sets (RENDER_GIT_COMMIT).</summary>
    public static string? Release(Func<string, string?> env)
    {
        var r = env("SENTRY_RELEASE");
        if (string.IsNullOrWhiteSpace(r)) r = env("RENDER_GIT_COMMIT");
        return string.IsNullOrWhiteSpace(r) ? null : r.Trim();
    }

    public static void Configure(SentryAspNetCoreOptions o, string dsn, Func<string, string?> env)
    {
        o.Dsn = dsn;
        o.Environment = Environment(env);
        o.Release = Release(env);
        o.SendDefaultPii = false;
        o.MaxRequestBodySize = RequestSize.None;
        o.TracesSampleRate = 0;                  // errors only
        o.TracePropagationTargets.Clear();       // no sentry-trace or baggage headers on outgoing calls
        o.CaptureFailedRequests = false;         // outgoing HTTP errors are not events (their URLs could carry data)
        o.MaxBreadcrumbs = 0;
        o.SetBeforeBreadcrumb((_, _) => null);
        o.SetBeforeSend((e, _) => Scrub(e));
    }

    /// <summary>Keep the method, the URL path, the stack and the log template; drop everything that can hold user data.</summary>
    public static SentryEvent Scrub(SentryEvent e)
    {
        var r = e.Request;
        r.Headers.Clear();
        r.Env.Clear();
        r.Cookies = null;
        r.QueryString = null;
        r.Data = null;
        if (r.Url is { } url) r.Url = StripUrl(url);
        e.User = new SentryUser();
        e.ServerName = null;
        foreach (var ex in e.SentryExceptions ?? [])
        {
            if (!string.IsNullOrEmpty(ex.Value)) ex.Value = Redacted;
            ex.Mechanism?.Data.Clear();
        }
        // Log events: keep the template ("Unhandled error on {Path}"), never the filled-in values.
        if (e.Message is { } m) e.Message = new SentryMessage { Message = m.Message };
        foreach (var key in e.Extra.Keys.ToList()) e.SetExtra(key, Redacted);
        return e;
    }

    public static string StripUrl(string url)
    {
        var cut = url.IndexOfAny(['?', '#']);
        return cut < 0 ? url : url[..cut];
    }
}
