using System.Text.Json;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Email;
using Atlas.Api.Endpoints;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

// Command line (run by CI or by hand, never by the running service; D-022):
//   dotnet run --project Atlas.Api -- migrate   apply EF Core migrations (needs ConnectionStrings__Core)
//   dotnet run --project Atlas.Api -- seed      load the synthetic data (needs ConnectionStrings__Core)
//   dotnet run --project Atlas.Api -- bootstrap-admin --email X --supabase-user-id Y --name Z [--org-name N]
//                                               create the first admin, only while no admin exists (needs ConnectionStrings__Core)
var builder = WebApplication.CreateBuilder(args);

// Fewer settings on the host: one SUPABASE_URL gives the token issuer, and Render's own RENDER=true turns on the proxy
// headers. An explicit Auth__Issuer or Proxy__ForwardedHeaders always wins.
var hostDefaults = Atlas.Api.Http.HostDefaults.From(Environment.GetEnvironmentVariable, builder.Configuration);
if (hostDefaults.Count > 0) builder.Configuration.AddInMemoryCollection(hostDefaults);

// Error tracking only when a DSN is set (SENTRY_DSN or Sentry__Dsn). Without one, Sentry is never started.
var sentryDsn = Monitoring.Dsn(builder.Configuration, Environment.GetEnvironmentVariable);
if (sentryDsn is not null) builder.WebHost.UseSentry(o => Monitoring.Configure(o, sentryDsn, Environment.GetEnvironmentVariable));

builder.Services.ConfigureHttpJsonOptions(o =>
{
    o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower;
    o.SerializerOptions.DictionaryKeyPolicy = JsonNamingPolicy.SnakeCaseLower;
});
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHttpClient("ai", c => c.Timeout = TimeSpan.FromSeconds(3));

// The connection string comes from the environment (ConnectionStrings__Core); it is never stored in a file.
// GSS (Kerberos) encryption is switched off: Supabase does not use it, and the Render image has no libgssapi, so the
// driver's probe logged an error line on every start.
var coreConnection = new Npgsql.NpgsqlConnectionStringBuilder(builder.Configuration.GetConnectionString("Core")
        ?? throw new InvalidOperationException("ConnectionStrings__Core is not set."))
    { GssEncryptionMode = Npgsql.GssEncryptionMode.Disable }.ConnectionString;
builder.Services.AddDbContext<AtlasDbContext>(o =>
    o.UseNpgsql(coreConnection, npg => npg.MigrationsHistoryTable("__ef_migrations_history", AtlasDbContext.Schema)));

// Atlas signs in with bearer tokens only (no cookies, no antiforgery), so nothing needs persisted Data Protection keys.
// An in-memory provider says so on purpose and stops the "keys not persisted" warning on every start.
Microsoft.AspNetCore.DataProtection.DataProtectionBuilderExtensions.UseEphemeralDataProtectionProvider(builder.Services.AddDataProtection());
// The framework still warms up a file key ring at start and logs two "may not be persisted" warnings (seen live on 2026-12-17).
// Nothing here is signed with those keys, so only real Data Protection errors are worth a log line.
builder.Logging.AddFilter("Microsoft.AspNetCore.DataProtection", LogLevel.Error);

builder.Services.AddAtlasAuth(builder.Configuration);
builder.Services.Configure<AdminOptions>(builder.Configuration.GetSection(AdminOptions.Section));
builder.Services.AddAtlasEmail(builder.Configuration);
builder.Services.AddAtlasOpenApi();
builder.Services.AddAtlasLimits(builder.Configuration);
builder.Services.AddAtlasProxy(builder.Configuration);

var origins = builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [];
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
{
    if (origins.Length > 0) p.WithOrigins(origins).WithHeaders("Authorization", "Content-Type", "Idempotency-Key", "X-Request-Id").WithMethods("GET", "POST", "PUT", "PATCH", "DELETE").WithExposedHeaders("Content-Disposition", "X-Row-Limit-Reached");
}));

var app = builder.Build();

if (args.Length > 0 && args[0] is "migrate" or "seed" or "bootstrap-admin")
{
    using var scope = app.Services.CreateScope();
    var db = scope.ServiceProvider.GetRequiredService<AtlasDbContext>();
    if (args[0] == "migrate")
    {
        await db.Database.MigrateAsync();
        Console.WriteLine("migrations applied");
    }
    else if (args[0] == "bootstrap-admin")
    {
        var result = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(args), TimeProvider.System);
        (result.ExitCode == 0 ? Console.Out : Console.Error).WriteLine(result.Message);
        Environment.ExitCode = result.ExitCode;
    }
    else
    {
        var ids = Seeder.LoadAuthIds(Environment.GetEnvironmentVariable("ATLAS_SEED_AUTH_IDS"));
        var counts = await new Seeder(db, Environment.GetEnvironmentVariable("ATLAS_SEED_DIR"), ids).RunAsync();
        Console.WriteLine("seeded: " + string.Join(", ", counts.Select(c => c.Key + "=" + c.Value)));
    }
    return;
}

if (!app.Services.GetRequiredService<Microsoft.Extensions.Options.IOptions<AuthOptions>>().Value.IsConfigured)
    app.Logger.LogWarning("Auth:Issuer is not set. Every token will be refused and /health/ready will report 503.");

app.UseAtlasForwardedHeaders();
app.UseAtlasHttp();
app.UseAtlasBodyCap();
app.UseCors();
app.UseAuthentication();
app.UseAtlasRateLimit();
app.UseAuthorization();

app.MapOpenApi("/openapi/{documentName}.json").AllowAnonymous();
app.MapAtlas();

app.Run();

public partial class Program;
