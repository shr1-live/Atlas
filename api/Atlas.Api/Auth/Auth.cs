using System.Security.Claims;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Protocols;
using Microsoft.IdentityModel.Protocols.OpenIdConnect;
using Microsoft.IdentityModel.Tokens;

namespace Atlas.Api.Auth;

/// <summary>
/// Supabase JWT settings (section "Auth"). Public values only; no secret is ever needed because the
/// signature is checked with the project's public JWKS (D-039).
/// Env names: Auth__Issuer, Auth__Audience, Auth__JwksUrl.
/// </summary>
public class AuthOptions
{
    public const string Section = "Auth";
    /// <summary>Token issuer, for Supabase "https://[ref].supabase.co/auth/v1".</summary>
    public string? Issuer { get; set; }
    public string Audience { get; set; } = "authenticated";
    /// <summary>Defaults to Issuer + "/.well-known/jwks.json".</summary>
    public string? JwksUrl { get; set; }
    public int ClockSkewSeconds { get; set; } = 30;
    public string[] Algorithms { get; set; } = ["ES256", "RS256"];

    public bool IsConfigured => !string.IsNullOrWhiteSpace(Issuer);
    public string ResolvedJwksUrl => !string.IsNullOrWhiteSpace(JwksUrl) ? JwksUrl! : Issuer!.TrimEnd('/') + "/.well-known/jwks.json";
}

/// <summary>
/// Fetches the project's JWKS over HTTP (named client "jwks", replaceable in tests) and hands the keys to
/// the JWT handler. Cached for 10 minutes; an unknown key id asks for a refresh (at most one per 30 s).
/// The very first download happens right after a free-tier host wakes up, when the server is slow: it is one shared
/// load with its own 50 s limit and up to three tries (so a request that gives up does not cancel it, and several
/// requests at once do not start several loads). After a failed first load the next one waits a few seconds.
/// A refresh with keys already cached makes one try of at most 5 s and keeps the old keys if it fails.
/// </summary>
public sealed class JwksConfigurationManager(
    IHttpClientFactory http,
    Microsoft.Extensions.Options.IOptions<AuthOptions> options,
    ILogger<JwksConfigurationManager>? log = null,
    Func<int, TimeSpan>? backoff = null,
    TimeSpan? minRefresh = null)
    : IConfigurationManager<OpenIdConnectConfiguration>
{
    public const string ClientName = "jwks";
    private const int FirstLoadTries = 3;
    private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan FirstLoadLimit = TimeSpan.FromSeconds(50);
    private static readonly TimeSpan RefreshLimit = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan FailureCooldown = TimeSpan.FromSeconds(5);
    private readonly TimeSpan _minRefresh = minRefresh ?? TimeSpan.FromSeconds(30);
    private readonly Func<int, TimeSpan> _backoff = backoff ?? (n => TimeSpan.FromMilliseconds(500 * n));
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly object _lock = new();
    private OpenIdConnectConfiguration? _cached;
    private DateTimeOffset _fetched;
    private bool _stale;
    private Task<OpenIdConnectConfiguration>? _firstLoad;
    private DateTimeOffset _firstFailedAt;

    public async Task<OpenIdConnectConfiguration> GetConfigurationAsync(CancellationToken cancel)
    {
        var o = options.Value;
        if (!o.IsConfigured) throw new InvalidOperationException("Auth:Issuer is not configured.");
        var now = DateTimeOffset.UtcNow;
        var cached = _cached;
        if (cached is not null && !_stale && now - _fetched < Ttl) return cached;
        if (cached is null) return await FirstLoad(o).WaitAsync(cancel);

        await _gate.WaitAsync(cancel);
        try
        {
            now = DateTimeOffset.UtcNow;
            if (!_stale && now - _fetched < Ttl) return _cached!;
            if (now - _fetched < _minRefresh) return _cached!;
            try
            {
                using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancel);
                limit.CancelAfter(RefreshLimit);
                var cfg = Build(await Fetch(o.ResolvedJwksUrl, limit.Token), o);
                _cached = cfg;
                _stale = false;
            }
            catch (Exception e) when (!cancel.IsCancellationRequested)
            {
                log?.LogWarning(e, "JWKS refresh failed; keeping the old keys");
            }
            _fetched = DateTimeOffset.UtcNow; // after the try, so a slow or failed refresh waits a full interval
            return _cached!;
        }
        finally
        {
            _gate.Release();
        }
    }

    public void RequestRefresh() => _stale = true;

    /// <summary>The one shared first load. A caller only waits for it; its own cancellation never stops the download.</summary>
    private Task<OpenIdConnectConfiguration> FirstLoad(AuthOptions o)
    {
        lock (_lock)
        {
            var running = _firstLoad;
            if (running is not null && (!running.IsCompleted || DateTimeOffset.UtcNow - _firstFailedAt < FailureCooldown))
                return running;
            return _firstLoad = LoadFirstAsync(o);
        }
    }

    private async Task<OpenIdConnectConfiguration> LoadFirstAsync(AuthOptions o)
    {
        try
        {
            using var limit = new CancellationTokenSource(FirstLoadLimit);
            for (var i = 1; ; i++)
            {
                try
                {
                    var cfg = Build(await Fetch(o.ResolvedJwksUrl, limit.Token), o);
                    _cached = cfg;
                    _fetched = DateTimeOffset.UtcNow;
                    _stale = false;
                    return cfg;
                }
                catch (Exception e) when (i < FirstLoadTries && !limit.IsCancellationRequested && Transient(e))
                {
                    var wait = _backoff(i);
                    log?.LogWarning(e, "JWKS first load failed (try {Try} of {Tries}); trying again in {Wait} ms", i, FirstLoadTries, (int)wait.TotalMilliseconds);
                    await Task.Delay(wait, limit.Token);
                }
            }
        }
        catch (Exception e)
        {
            _firstFailedAt = DateTimeOffset.UtcNow;
            log?.LogError(e, "JWKS first load failed; the next try is allowed in {Seconds} s", (int)FailureCooldown.TotalSeconds);
            throw;
        }
    }

    private Task<string> Fetch(string url, CancellationToken cancel) => http.CreateClient(ClientName).GetStringAsync(url, cancel);

    /// <summary>Worth trying again: no answer, a timeout, a server error, "too many requests". A 401, 403 or 404 will not get better.</summary>
    private static bool Transient(Exception e) => e switch
    {
        HttpRequestException h => h.StatusCode is null || (int)h.StatusCode >= 500
            || h.StatusCode is System.Net.HttpStatusCode.RequestTimeout or System.Net.HttpStatusCode.TooManyRequests,
        TaskCanceledException => true, // the HttpClient's own 15 s limit
        _ => false,
    };

    private static OpenIdConnectConfiguration Build(string json, AuthOptions o)
    {
        var set = new JsonWebKeySet(json);
        var cfg = new OpenIdConnectConfiguration { Issuer = o.Issuer, JsonWebKeySet = set };
        foreach (var key in set.GetSigningKeys()) cfg.SigningKeys.Add(key);
        return cfg;
    }
}

/// <summary>The signed-in person, loaded from the database. Nothing here comes from the token body except the id.</summary>
public record CurrentUser(Guid Id, Guid OrgId, string Role, string Status, string Email, string DisplayName, Guid? ManagerId);

public static class AuthSetup
{
    private const string UserKey = "atlas.user";

    public static IServiceCollection AddAtlasAuth(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<AuthOptions>(config.GetSection(AuthOptions.Section));
        services.AddHttpClient(JwksConfigurationManager.ClientName, c => c.Timeout = TimeSpan.FromSeconds(15));
        services.AddSingleton<JwksConfigurationManager>();

        services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer();
        services.AddOptions<JwtBearerOptions>(JwtBearerDefaults.AuthenticationScheme)
            .Configure<Microsoft.Extensions.Options.IOptions<AuthOptions>, JwksConfigurationManager>((jwt, auth, manager) =>
            {
                var a = auth.Value;
                jwt.MapInboundClaims = false;
                jwt.RequireHttpsMetadata = false; // metadata is our own JWKS url, checked by TokenValidationParameters
                jwt.ConfigurationManager = manager;
                jwt.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = a.Issuer ?? "unconfigured",
                    ValidateAudience = true,
                    ValidAudience = a.Audience,
                    ValidateLifetime = true,
                    RequireExpirationTime = true,
                    RequireSignedTokens = true,
                    ValidateIssuerSigningKey = true,
                    ValidAlgorithms = a.Algorithms,
                    ClockSkew = TimeSpan.FromSeconds(a.ClockSkewSeconds),
                    NameClaimType = "sub",
                };
                jwt.Events = new JwtBearerEvents
                {
                    OnChallenge = ctx =>
                    {
                        ctx.HandleResponse();
                        return ErrorWriter.Write(ctx.HttpContext, 401, "unauthorized", "Sign in again.");
                    },
                };
            });
        services.AddAuthorization(o => o.FallbackPolicy = new Microsoft.AspNetCore.Authorization.AuthorizationPolicyBuilder()
            .RequireAuthenticatedUser().Build());
        return services;
    }

    /// <summary>
    /// Endpoint filter: loads the person by the token's "sub" from the database. Unknown or disabled people
    /// are refused. Role, department and manager always come from the database (D-039).
    /// </summary>
    public static async ValueTask<object?> LoadCurrentUser(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var http = ctx.HttpContext;
        var sub = http.User.FindFirstValue("sub");
        if (!Guid.TryParse(sub, out var id)) throw ApiException.Unauthorized();
        var db = http.RequestServices.GetRequiredService<AtlasDbContext>();
        var u = await db.Users.AsNoTracking().Where(x => x.Id == id)
            .Select(x => new CurrentUser(x.Id, x.OrgId, x.Role, x.Status, x.Email, x.DisplayName, x.ManagerId))
            .SingleOrDefaultAsync(http.RequestAborted);
        if (u is null) throw ApiException.Forbidden("no_account", "This sign-in has no Atlas account.");
        if (u.Status != UserStatus.Active) throw ApiException.Forbidden("account_disabled", "This account is not active.");
        http.Items[UserKey] = u;
        return await next(ctx);
    }

    public static CurrentUser User(this HttpContext ctx) =>
        ctx.Items[UserKey] as CurrentUser ?? throw ApiException.Unauthorized();

    public static TBuilder RequireAtlasUser<TBuilder>(this TBuilder b) where TBuilder : IEndpointConventionBuilder
        => b.AddEndpointFilter(LoadCurrentUser);
}

/// <summary>Role rules (D-001, D-004, D-005). Pure functions, unit tested.</summary>
public static class AccessRules
{
    public static bool IsAdmin(CurrentUser u) => u.Role == Roles.Admin;

    /// <summary>Admin always; a manager for their direct reports; everyone for themselves. Same org only.</summary>
    public static bool CanSeePerson(CurrentUser viewer, Guid targetId, Guid targetOrgId, Guid? targetManagerId)
    {
        if (viewer.OrgId != targetOrgId) return false;
        if (viewer.Id == targetId) return true;
        if (viewer.Role == Roles.Admin) return true;
        return viewer.Role == Roles.Manager && targetManagerId == viewer.Id;
    }

    /// <summary>403 for an action the role lacks (D-005); the caller maps "cannot see" to 404.</summary>
    public static void RequireRole(CurrentUser u, params string[] allowed)
    {
        if (!allowed.Contains(u.Role)) throw ApiException.Forbidden();
    }
}
