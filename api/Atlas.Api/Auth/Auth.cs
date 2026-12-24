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
/// </summary>
public sealed class JwksConfigurationManager(IHttpClientFactory http, Microsoft.Extensions.Options.IOptions<AuthOptions> options)
    : IConfigurationManager<OpenIdConnectConfiguration>
{
    public const string ClientName = "jwks";
    private static readonly TimeSpan Ttl = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan MinRefresh = TimeSpan.FromSeconds(30);
    private readonly SemaphoreSlim _gate = new(1, 1);
    private OpenIdConnectConfiguration? _cached;
    private DateTimeOffset _fetched;
    private bool _stale;

    public async Task<OpenIdConnectConfiguration> GetConfigurationAsync(CancellationToken cancel)
    {
        var o = options.Value;
        if (!o.IsConfigured) throw new InvalidOperationException("Auth:Issuer is not configured.");
        var now = DateTimeOffset.UtcNow;
        if (_cached is not null && !_stale && now - _fetched < Ttl) return _cached;
        await _gate.WaitAsync(cancel);
        try
        {
            now = DateTimeOffset.UtcNow;
            if (_cached is not null && !_stale && now - _fetched < Ttl) return _cached;
            if (_cached is not null && now - _fetched < MinRefresh) return _cached;
            try
            {
                var json = await FetchAsync(o.ResolvedJwksUrl, firstLoad: _cached is null, cancel);
                var set = new JsonWebKeySet(json);
                var cfg = new OpenIdConnectConfiguration { Issuer = o.Issuer, JsonWebKeySet = set };
                foreach (var key in set.GetSigningKeys()) cfg.SigningKeys.Add(key);
                _cached = cfg;
                _fetched = now;
                _stale = false;
            }
            catch when (_cached is not null)
            {
                _fetched = now; // keep the old keys, retry after the minimum interval
            }
            return _cached ?? throw new InvalidOperationException("JWKS could not be loaded.");
        }
        finally
        {
            _gate.Release();
        }
    }

    public void RequestRefresh() => _stale = true;

    /// <summary>
    /// The first load happens right after a free-tier host wakes up, when the server is still busy starting and the
    /// call can be slow. With no keys yet, try up to three times (the client allows 15 s each). A refresh with old keys
    /// in hand makes one try; failing then is harmless because the old keys are kept.
    /// </summary>
    private async Task<string> FetchAsync(string url, bool firstLoad, CancellationToken cancel)
    {
        var attempts = firstLoad ? 3 : 1;
        for (var i = 1; ; i++)
        {
            try { return await http.CreateClient(ClientName).GetStringAsync(url, cancel); }
            catch (Exception) when (i < attempts && !cancel.IsCancellationRequested)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(500 * i), cancel);
            }
        }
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
