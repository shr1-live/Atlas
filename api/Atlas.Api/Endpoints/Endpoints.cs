using System.Globalization;
using System.Text;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

public record DepartmentDto(Guid Id, string Slug, string Name);
public record ManagerDto(Guid Id, string DisplayName);
public record MeDto(Guid Id, string DisplayName, string Email, string Role, IReadOnlyList<DepartmentDto> Departments, ManagerDto? Manager);
public record AuditRowDto(long Id, DateTimeOffset At, Guid? ActorId, string ActorKind, string Action, string EntityType, string EntityId, string? RequestId);
public record Page<T>(IReadOnlyList<T> Items, string? NextCursor);

public static class AtlasEndpoints
{
    public static void MapAtlas(this WebApplication app)
    {
        MapHealth(app);

        var api = app.MapGroup("/api/v1").RequireAuthorization().RequireAtlasUser();

        api.MapGet("/me", GetMe).WithName("GetMe").WithTags("me");
        api.MapGet("/audit", GetAudit).WithName("GetAudit").WithTags("audit");
        api.MapGet("/audit/export", AuditExport.Handle).WithName("ExportAuditCsv").WithTags("audit").Produces<string>(200, "text/csv");
        api.MapAdmin();
        api.MapSetup();
        api.MapChats();
        api.MapPeople();
        app.MapInviteAccept();
        app.MapAccessRequests();
    }

    private static void MapHealth(WebApplication app)
    {
        app.MapGet("/health/live", () => Results.Ok(new { status = "ok" }))
            .AllowAnonymous().WithName("HealthLive").WithTags("health");

        app.MapGet("/health/ready", async (HttpContext ctx, AtlasDbContext db, Microsoft.Extensions.Options.IOptions<AuthOptions> auth,
                IConfiguration cfg, IHttpClientFactory http) =>
            {
                if (!auth.Value.IsConfigured)
                    return Fail(ctx, "auth_not_configured", "Sign-in settings are missing.");
                // Up to 3 tries of 3 s: the first connection after a cold start can be slow (D-10).
                var dbUp = await Readiness.ProbeWithRetryAsync(t => db.Database.CanConnectAsync(t), 3,
                    TimeSpan.FromSeconds(3), TimeSpan.FromMilliseconds(500), ctx.RequestAborted);
                if (!dbUp) return Fail(ctx, "db_unavailable", "The database is not reachable.");

                // The AI service is optional here: probe it only when its health url is configured.
                var ai = "not_configured";
                var aiUrl = cfg["Ai:HealthUrl"];
                if (!string.IsNullOrWhiteSpace(aiUrl))
                {
                    try
                    {
                        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                        using var r = await http.CreateClient("ai").GetAsync(aiUrl, cts.Token);
                        ai = r.IsSuccessStatusCode ? "up" : "down";
                    }
                    catch (OperationCanceledException) { ai = "asleep"; }
                    catch { ai = "down"; }
                }
                return Results.Ok(new { status = "ok", db = "up", ai });
            })
            .AllowAnonymous().WithName("HealthReady").WithTags("health");

        static IResult Fail(HttpContext ctx, string code, string message) =>
            Results.Json(new ErrorEnvelope(new ErrorBody(code, message, RequestIds.Resolve(ctx))), statusCode: 503);
    }

    private static async Task<MeDto> GetMe(HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        var departments = await (from ud in db.UserDepartments
                                 join d in db.Departments on ud.DepartmentId equals d.Id
                                 where ud.UserId == u.Id && d.OrgId == u.OrgId
                                 orderby d.Slug
                                 select new DepartmentDto(d.Id, d.Slug, d.Name)).AsNoTracking().ToListAsync(ct);
        ManagerDto? manager = null;
        if (u.ManagerId is { } mid)
            manager = await db.Users.AsNoTracking().Where(x => x.Id == mid && x.OrgId == u.OrgId)
                .Select(x => new ManagerDto(x.Id, x.DisplayName)).SingleOrDefaultAsync(ct);
        return new MeDto(u.Id, u.DisplayName, u.Email, u.Role, departments, manager);
    }

    /// <summary>Admin only (the role is read from the database). Keyset paging on the id, newest first.</summary>
    private static async Task<Page<AuditRowDto>> GetAudit(HttpContext ctx, AtlasDbContext db, string? entity_type, string? entity_id,
        string? cursor, int? limit, CancellationToken ct)
    {
        var u = ctx.User();
        AccessRules.RequireRole(u, Roles.Admin);
        var n = Math.Clamp(limit ?? 25, 1, 50);
        long? after = null;
        if (cursor is not null)
        {
            try { after = long.Parse(Encoding.UTF8.GetString(Convert.FromBase64String(cursor)), CultureInfo.InvariantCulture); }
            catch { throw ApiException.BadRequest("bad_request", "The cursor is not valid.", [new ErrorDetail("cursor", "invalid")]); }
        }
        var q = db.AuditLogs.AsNoTracking().Where(a => a.OrgId == u.OrgId);
        if (!string.IsNullOrEmpty(entity_type)) q = q.Where(a => a.EntityType == entity_type);
        if (!string.IsNullOrEmpty(entity_id)) q = q.Where(a => a.EntityId == entity_id);
        if (after is { } last) q = q.Where(a => a.Id < last);
        var rows = await q.OrderByDescending(a => a.Id).Take(n + 1)
            .Select(a => new AuditRowDto(a.Id, a.At, a.ActorId, a.ActorKind, a.Action, a.EntityType, a.EntityId, a.RequestId))
            .ToListAsync(ct);
        string? next = null;
        if (rows.Count > n)
        {
            rows.RemoveAt(n);
            next = Convert.ToBase64String(Encoding.UTF8.GetBytes(rows[^1].Id.ToString(CultureInfo.InvariantCulture)));
        }
        return new Page<AuditRowDto>(rows, next);
    }
}
