using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using Atlas.Api.Data;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace Atlas.Tests;

/// <summary>Locally generated RSA keys and token minting; nothing here is a real key.</summary>
public sealed class TestKeys
{
    public const string Issuer = "https://test.example/auth/v1";
    public const string Audience = "authenticated";
    public const string Kid = "test-key-1";

    public RSA Rsa { get; } = RSA.Create(2048);
    public RSA OtherRsa { get; } = RSA.Create(2048);

    public string JwksJson()
    {
        var key = new RsaSecurityKey(Rsa.ExportParameters(false)) { KeyId = Kid };
        var jwk = JsonWebKeyConverter.ConvertFromRSASecurityKey(key);
        jwk.Use = "sig";
        jwk.Alg = "RS256";
        var set = new JsonWebKeySet();
        set.Keys.Add(jwk);
        return JsonSerializer.Serialize(set, new JsonSerializerOptions { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull });
    }

    public string Token(Guid sub, string? issuer = null, string? audience = null, TimeSpan? lifetime = null,
        RSA? signWith = null, string kid = Kid, IDictionary<string, object>? claims = null)
    {
        var now = DateTime.UtcNow;
        var life = lifetime ?? TimeSpan.FromHours(1);
        var rsa = signWith ?? Rsa;
        var d = new SecurityTokenDescriptor
        {
            Issuer = issuer ?? Issuer,
            Audience = audience ?? Audience,
            NotBefore = life < TimeSpan.Zero ? now - TimeSpan.FromHours(2) : now.AddMinutes(-1),
            IssuedAt = now.AddMinutes(-1),
            Expires = now + life,
            Claims = new Dictionary<string, object>(claims ?? new Dictionary<string, object>()) { ["sub"] = sub.ToString() },
            SigningCredentials = new SigningCredentials(new RsaSecurityKey(rsa) { KeyId = kid }, SecurityAlgorithms.RsaSha256),
        };
        return new JsonWebTokenHandler().CreateToken(d);
    }

    public string Hs256Token(Guid sub)
    {
        var key = new SymmetricSecurityKey(RandomNumberGenerator.GetBytes(32)) { KeyId = Kid };
        var d = new SecurityTokenDescriptor
        {
            Issuer = Issuer, Audience = Audience, Expires = DateTime.UtcNow.AddHours(1),
            Claims = new Dictionary<string, object> { ["sub"] = sub.ToString() },
            SigningCredentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256),
        };
        return new JsonWebTokenHandler().CreateToken(d);
    }
}

public sealed class FakeJwksHandler(TestKeys keys) : HttpMessageHandler
{
    public int Calls;
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        Interlocked.Increment(ref Calls);
        return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK)
        {
            Content = new StringContent(keys.JwksJson(), System.Text.Encoding.UTF8, "application/json"),
        });
    }
}

public static class Ids
{
    public static Guid Person(string name) => Seeder.IdFor("person", "person-" + name);
    public static Guid Eva => Person("eva");
    public static Guid Max => Person("max");
    public static Guid Ada => Person("ada");
    public static Guid Iris => Person("iris");
    public static Guid Omar => Person("omar");
    public static Guid Victor => Person("victor");
    public static Guid Wren => Person("wren");
    public static Guid Yara => Person("yara");
    public static Guid Zeno => Person("zeno");
    public static Guid Priya => Person("priya");
    public static Guid Quinn => Person("quinn");
    public static Guid Rhea => Person("rhea");
    public static Guid Nia => Person("nia");
    public static Guid Sam => Person("sam");
    public static Guid Theo => Person("theo");
    public static Guid Uma => Person("uma");
}

/// <summary>The real app, with SQLite instead of Postgres, a fake JWKS endpoint and the seeded synthetic data.</summary>
public sealed class AtlasFactory : WebApplicationFactory<Program>
{
    private readonly SqliteConnection _conn = new("DataSource=:memory:");
    public TestKeys Keys { get; } = new();
    public FakeJwksHandler Jwks { get; }
    /// <summary>Set before the first request to replace the invite e-mail sender (the default is the NoOp sender).</summary>
    public Atlas.Api.Email.IInviteEmailSender? EmailSender { get; init; }
    /// <summary>Every log line the app wrote, as text (message plus exception), so a test can prove a secret never reached the log.</summary>
    public CapturedLogs Logs { get; } = new();

    public AtlasFactory()
    {
        Jwks = new FakeJwksHandler(Keys);
        // Program reads these while it builds its services, so they go in as environment variables (public values only).
        Environment.SetEnvironmentVariable("ConnectionStrings__Core", "Host=localhost;Database=unused");
        Environment.SetEnvironmentVariable("Auth__Issuer", TestKeys.Issuer);
        Environment.SetEnvironmentVariable("Auth__Audience", TestKeys.Audience);
        Environment.SetEnvironmentVariable("Limits__AccessRequestsPerMinute", "1000"); // the dedicated throttle has its own test
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureLogging(l => l.AddProvider(Logs));
        builder.ConfigureServices(services =>
        {
            if (EmailSender is not null)
            {
                services.RemoveAll<Atlas.Api.Email.IInviteEmailSender>();
                services.AddSingleton(EmailSender);
            }
            services.RemoveAll<DbContextOptions<AtlasDbContext>>();
            services.RemoveAll<IDbContextOptionsConfiguration<AtlasDbContext>>();
            _conn.Open();
            services.AddDbContext<AtlasDbContext>(o => o.UseSqlite(_conn));
            services.AddHttpClient("jwks").ConfigurePrimaryHttpMessageHandler(() => Jwks);
            services.RemoveAll<TimeProvider>();
            services.AddSingleton<TimeProvider>(new FixedClock(Today));
        });
    }

    /// <summary>The API clock in tests: 2027-02-01 12:00 UTC, so "past" and "future" never depend on the real date.</summary>
    public static readonly DateTimeOffset Today = new(2027, 2, 1, 12, 0, 0, TimeSpan.Zero);

    protected override IHost CreateHost(IHostBuilder builder)
    {
        var host = base.CreateHost(builder);
        using var scope = host.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AtlasDbContext>();
        db.Database.EnsureCreated();
        new Seeder(db).RunAsync().GetAwaiter().GetResult();
        return host;
    }

    public HttpClient ClientFor(Guid user, string? token = null)
    {
        var c = CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token ?? Keys.Token(user));
        return c;
    }

    public async Task<T> WithDb<T>(Func<AtlasDbContext, Task<T>> f)
    {
        using var scope = Services.CreateScope();
        return await f(scope.ServiceProvider.GetRequiredService<AtlasDbContext>());
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing) _conn.Dispose();
    }
}

public sealed class FixedClock(DateTimeOffset now) : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => now;
}

/// <summary>The real app on a THROWAWAY Postgres (ATLAS_TEST_DB): drops schema core, applies the migrations, seeds.</summary>
public sealed class PgAtlasFactory : WebApplicationFactory<Program>
{
    private readonly string _cs;
    public TestKeys Keys { get; } = new();
    public FakeJwksHandler Jwks { get; }

    public PgAtlasFactory(string connectionString)
    {
        _cs = connectionString;
        Jwks = new FakeJwksHandler(Keys);
        Environment.SetEnvironmentVariable("ConnectionStrings__Core", "Host=localhost;Database=unused");
        Environment.SetEnvironmentVariable("Auth__Issuer", TestKeys.Issuer);
        Environment.SetEnvironmentVariable("Auth__Audience", TestKeys.Audience);
        Environment.SetEnvironmentVariable("Limits__AccessRequestsPerMinute", "1000"); // the dedicated throttle has its own test
    }

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Development");
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<DbContextOptions<AtlasDbContext>>();
            services.RemoveAll<IDbContextOptionsConfiguration<AtlasDbContext>>();
            services.AddDbContext<AtlasDbContext>(o => o.UseNpgsql(_cs, npg => npg.MigrationsHistoryTable("__ef_migrations_history", AtlasDbContext.Schema)));
            services.AddHttpClient("jwks").ConfigurePrimaryHttpMessageHandler(() => Jwks);
            services.RemoveAll<TimeProvider>();
            services.AddSingleton<TimeProvider>(new FixedClock(AtlasFactory.Today));
        });
    }

    protected override IHost CreateHost(IHostBuilder builder)
    {
        var host = base.CreateHost(builder);
        using var scope = host.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AtlasDbContext>();
        db.Database.ExecuteSqlRaw("DROP SCHEMA IF EXISTS core CASCADE");
        db.Database.Migrate();
        new Seeder(db).RunAsync().GetAwaiter().GetResult();
        return host;
    }

    public HttpClient ClientFor(Guid user)
    {
        var c = CreateClient();
        c.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", Keys.Token(user));
        return c;
    }

    public async Task<T> WithDb<T>(Func<AtlasDbContext, Task<T>> f)
    {
        using var scope = Services.CreateScope();
        return await f(scope.ServiceProvider.GetRequiredService<AtlasDbContext>());
    }
}

/// <summary>A fact that is skipped unless an environment variable is set (no Docker or secrets needed to run the suite).</summary>
public sealed class FactIfEnvAttribute : FactAttribute
{
    public FactIfEnvAttribute(string variable)
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(variable)))
            Skip = $"Set {variable} to a throwaway Postgres connection string to run this test.";
    }
}

public sealed class CapturedLogs : ILoggerProvider, ILogger
{
    private readonly System.Collections.Concurrent.ConcurrentQueue<string> _lines = new();
    public string All => string.Join("\n", _lines);
    public ILogger CreateLogger(string categoryName) => this;
    public void Dispose() { }
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public bool IsEnabled(LogLevel logLevel) => true;
    public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
        _lines.Enqueue($"{logLevel}: {formatter(state, exception)} {exception}");
}
