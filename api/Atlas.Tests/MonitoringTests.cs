using Atlas.Api.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Sentry;
using Sentry.AspNetCore;
using Sentry.Extensibility;

namespace Atlas.Tests;

/// <summary>Error tracking: off without a DSN, and the scrubber drops everything that can hold user data.</summary>
public class MonitoringTests
{
    private static IConfiguration Cfg(params (string, string)[] kv) =>
        new ConfigurationBuilder().AddInMemoryCollection(kv.Select(x => new KeyValuePair<string, string?>(x.Item1, x.Item2))).Build();
    private static Func<string, string?> Env(params (string, string)[] kv) => k => kv.FirstOrDefault(x => x.Item1 == k).Item2;

    [Fact]
    public void No_dsn_means_off()
    {
        Assert.Null(Monitoring.Dsn(Cfg(), Env()));
        Assert.Null(Monitoring.Dsn(Cfg(("Sentry:Dsn", "  ")), Env(("SENTRY_DSN", ""))));
    }

    [Fact]
    public void Dsn_comes_from_config_or_env()
    {
        Assert.Equal("https://k@o0.ingest.sentry.io/1", Monitoring.Dsn(Cfg(("Sentry:Dsn", "https://k@o0.ingest.sentry.io/1")), Env()));
        Assert.Equal("https://k@o0.ingest.sentry.io/2", Monitoring.Dsn(Cfg(), Env(("SENTRY_DSN", "https://k@o0.ingest.sentry.io/2"))));
    }

    [Fact]
    public void The_app_starts_without_sentry_when_no_dsn_is_set()
    {
        if (!string.IsNullOrWhiteSpace(System.Environment.GetEnvironmentVariable("SENTRY_DSN"))) return; // machine has one set
        using var f = new AtlasFactory();
        Assert.Null(f.Services.GetService<IHub>());
        Assert.False(SentrySdk.IsEnabled);
    }

    [Fact]
    public void Environment_and_release_defaults()
    {
        Assert.Equal("development", Monitoring.Environment(Env()));
        Assert.Equal("production", Monitoring.Environment(Env(("RENDER", "true"))));
        Assert.Equal("staging", Monitoring.Environment(Env(("RENDER", "true"), ("SENTRY_ENVIRONMENT", "staging"))));
        Assert.Equal("abc123", Monitoring.Release(Env(("RENDER_GIT_COMMIT", "abc123"))));
        Assert.Null(Monitoring.Release(Env()));
    }

    [Fact]
    public void Options_are_private_by_default()
    {
        var o = new SentryAspNetCoreOptions();
        Monitoring.Configure(o, "https://k@o0.ingest.sentry.io/1", Env(("RENDER", "true")));
        Assert.False(o.SendDefaultPii);
        Assert.Equal(RequestSize.None, o.MaxRequestBodySize);
        Assert.Equal(0, o.TracesSampleRate);
        Assert.Empty(o.TracePropagationTargets);
        Assert.False(o.CaptureFailedRequests);
        Assert.Equal(0, o.MaxBreadcrumbs);
        Assert.Equal("production", o.Environment);
    }

    [Fact]
    public void Scrubber_drops_headers_cookies_bodies_query_and_text()
    {
        var e = new SentryEvent(new InvalidOperationException("detail with secret-question"));
        e.Request.Url = "https://api.example.com/api/v1/leave-requests?token=q-secret#frag-secret";
        e.Request.Method = "POST";
        e.Request.QueryString = "?token=q-secret";
        e.Request.Cookies = "sb=cookie-secret";
        e.Request.Data = "{\"reason\":\"body-secret\"}";
        e.Request.Headers["Authorization"] = "Bearer tok-secret";
        e.Request.Headers["Cookie"] = "sb=cookie-secret";
        e.Request.Env["REMOTE_ADDR"] = "10.0.0.1";
        e.User = new SentryUser { Id = "u1", Email = "person@example.com", IpAddress = "10.0.0.1" };
        e.ServerName = "srv-1";
        e.SentryExceptions = [new Sentry.Protocol.SentryException { Type = "InvalidOperationException", Value = "detail with secret-question" }];

        var s = Monitoring.Scrub(e);

        Assert.Equal("https://api.example.com/api/v1/leave-requests", s.Request.Url);
        Assert.Equal("POST", s.Request.Method);
        Assert.Null(s.Request.QueryString);
        Assert.Null(s.Request.Cookies);
        Assert.Null(s.Request.Data);
        Assert.Empty(s.Request.Headers);
        Assert.Empty(s.Request.Env);
        Assert.Null(s.User.Email);
        Assert.Null(s.User.Id);
        Assert.Null(s.User.IpAddress);
        Assert.Null(s.ServerName);
        Assert.All(s.SentryExceptions!, x => Assert.DoesNotContain("secret", x.Value));
        Assert.Equal("InvalidOperationException", s.SentryExceptions!.Single().Type);
    }

    [Fact]
    public void Scrubber_keeps_log_templates_but_not_values_extra_or_mechanism_data()
    {
        var e = new SentryEvent
        {
            Message = new SentryMessage { Message = "Failed for {Email}", Formatted = "Failed for person@example.com", Params = ["person@example.com"] },
        };
        e.SetExtra("Email", "person@example.com");
        var ex = new Sentry.Protocol.SentryException { Type = "X", Value = "v", Mechanism = new Sentry.Protocol.Mechanism() };
        ex.Mechanism.Data["question"] = "secret-question";
        e.SentryExceptions = [ex];

        var s = Monitoring.Scrub(e);

        Assert.Equal("Failed for {Email}", s.Message!.Message);
        Assert.Null(s.Message.Formatted);
        Assert.Null(s.Message.Params);
        Assert.Equal("[redacted]", s.Extra["Email"]);
        Assert.Empty(s.SentryExceptions!.Single().Mechanism!.Data);
    }
}
