using System.Globalization;
using System.Text.Json;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Atlas.Api.Endpoints;

/// <summary>The one reply of the public form. It is the same for a new address, a repeat, a known person and a pending invite.</summary>
public record AccessRequestReceivedDto(string Status, string Message);
public record AccessRequestDto(Guid Id, string Email, string FullName, string? Department, string? Reason, string Status,
    DateTimeOffset CreatedAt, DateTimeOffset? DecidedAt);
public record ApproveAccessRequestBody(string? Role, IReadOnlyList<string>? Departments, Guid? ManagerId, int? ExpiresInDays);

/// <summary>
/// Request access (ADR-0072, refines D-096). Public sign-up stays OFF: the anonymous POST only leaves a note for the admins and never
/// creates a user, an invite or a role. An admin approves (which makes the normal invite, ADR-0007) or rejects. Anonymous callers get no
/// signal about whether an address already exists: the reply and status code are identical in every accepted case.
/// </summary>
public static partial class AdminEndpoints
{
    public const int AccessRequestMaxBodyBytes = 8 * 1024;
    public const int MaxFullName = 80;
    public const int MaxDepartmentText = 80;
    public const int MaxReason = 500;
    public const string AccessRequestReceivedMessage = "An admin will review it. You will get an invite by email.";

    public static void MapAccessRequests(this WebApplication app)
    {
        var g = app.MapGroup("/api/v1/access-requests").WithTags("access-requests");
        g.MapPost("", SubmitAccessRequest).AllowAnonymous().WithName("SubmitAccessRequest").Produces<AccessRequestReceivedDto>(202);
        g.MapGet("", ListAccessRequests).RequireAuthorization().RequireAtlasUser().WithName("ListAccessRequests").Produces<Page<AccessRequestDto>>();
        g.MapPost("{id:guid}/approve", ApproveAccessRequest).RequireAuthorization().RequireAtlasUser().WithName("ApproveAccessRequest")
            .Accepts<ApproveAccessRequestBody>("application/json").Produces<InviteCreatedDto>();
        g.MapPost("{id:guid}/reject", RejectAccessRequest).RequireAuthorization().RequireAtlasUser().WithName("RejectAccessRequest").Produces(204);
    }

    // ---------- the anonymous form ----------

    private static async Task<IResult> SubmitAccessRequest(HttpContext ctx, AtlasDbContext db, TimeProvider clock, RateLimiter limiter,
        IOptions<LimitOptions> limits, IConfiguration config, ILoggerFactory logs, CancellationToken ct)
    {
        var perMinute = limits.Value.AccessRequestsPerMinute;
        if (perMinute > 0)
        {
            var wait = limiter.Hit("ar:ip:" + (ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown"), perMinute);
            if (wait > 0)
            {
                // Written here, not thrown: the error handler resets headers and Retry-After must survive.
                ctx.Response.Headers["Retry-After"] = wait.ToString(CultureInfo.InvariantCulture);
                await ErrorWriter.Write(ctx, 429, "rate_limited", "Too many requests. Try again in a moment.");
                return Results.Empty;
            }
        }

        var raw = await ReadCapped(ctx, ct);
        var (email, name, department, reason) = ParseAccessRequest(raw);

        var orgId = await DefaultOrgId(db, config, ct);
        if (orgId is null)
        {
            // No single default organisation: nothing can be stored, and the caller still sees the normal reply.
            logs.CreateLogger("Atlas.AccessRequests").LogWarning("An access request was dropped: no single default organisation and AccessRequests:OrgId is not set.");
            return Received();
        }

        // Known people and pending invites need no request. They get the same reply, so the form reveals nothing about them.
        var now = clock.GetUtcNow();
        var known = await db.Users.AsNoTracking().AnyAsync(x => x.OrgId == orgId && x.Email == email, ct)
            || await db.Invites.AsNoTracking().AnyAsync(i => i.OrgId == orgId && i.Email == email && i.AcceptedAt == null && i.RevokedAt == null && i.ExpiresAt > now, ct);
        if (known) return Received();

        if (await db.AccessRequests.AsNoTracking().AnyAsync(x => x.OrgId == orgId && x.Email == email && x.Status == AccessRequestStatus.Pending, ct))
            return Received();
        db.AccessRequests.Add(new AccessRequest
        {
            Id = Guid.NewGuid(), OrgId = orgId.Value, Email = email, FullName = name, Department = department, Reason = reason,
            Status = AccessRequestStatus.Pending, CreatedAt = now,
        });
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException e) when (IsUniqueViolation(e))
        {
            // the same address was requested at the same moment: the index let one through, the reply stays the same
        }
        return Received();
    }

    private static IResult Received() => Results.Accepted(null as string, new AccessRequestReceivedDto("received", AccessRequestReceivedMessage));

    /// <summary>Reads at most 8 KB. A longer body is 413 even when the client sent no length.</summary>
    private static async Task<byte[]> ReadCapped(HttpContext ctx, CancellationToken ct)
    {
        if (ctx.Request.ContentLength > AccessRequestMaxBodyBytes)
            throw new ApiException(413, "too_large", "The request body is too large.");
        using var ms = new MemoryStream();
        var buffer = new byte[2048];
        try
        {
            int n;
            while ((n = await ctx.Request.Body.ReadAsync(buffer, ct)) > 0)
            {
                ms.Write(buffer, 0, n);
                if (ms.Length > AccessRequestMaxBodyBytes) throw new ApiException(413, "too_large", "The request body is too large.");
            }
        }
        catch (BadHttpRequestException)
        {
            throw new ApiException(413, "too_large", "The request body is too large.");
        }
        return ms.ToArray();
    }

    private static (string Email, string Name, string? Department, string? Reason) ParseAccessRequest(byte[] raw)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(raw);
        }
        catch (JsonException)
        {
            throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        }
        using (doc)
        {
            if (doc.RootElement.ValueKind != JsonValueKind.Object)
                throw ApiException.BadRequest("bad_request", "A JSON object is required.");
            // Only these four fields are ever read. Anything else (role, org_id, status ...) is ignored.
            var email = TextField(doc.RootElement, "email", 254, false)?.ToLowerInvariant();
            if (string.IsNullOrEmpty(email))
                throw ApiException.BadRequest("bad_request", "email is required.", [new ErrorDetail("email", "required")]);
            if (!EmailShape().IsMatch(email))
                throw ApiException.BadRequest("bad_request", "email is not valid.", [new ErrorDetail("email", "invalid")]);
            var name = TextField(doc.RootElement, "full_name", MaxFullName, false);
            if (string.IsNullOrEmpty(name))
                throw ApiException.BadRequest("bad_request", "full_name is required.", [new ErrorDetail("full_name", "required")]);
            var department = TextField(doc.RootElement, "department", MaxDepartmentText, false);
            var reason = TextField(doc.RootElement, "reason", MaxReason, true);
            return (email, name, string.IsNullOrEmpty(department) ? null : department, string.IsNullOrEmpty(reason) ? null : reason);
        }
    }

    /// <summary>A trimmed string field: null when absent or null, 400 when it is not a string, too long, or holds control characters.</summary>
    private static string? TextField(JsonElement root, string field, int max, bool allowNewlines)
    {
        if (!root.TryGetProperty(field, out var el) || el.ValueKind == JsonValueKind.Null) return null;
        if (el.ValueKind != JsonValueKind.String)
            throw ApiException.BadRequest("bad_request", $"{field} must be text.", [new ErrorDetail(field, "invalid")]);
        var text = el.GetString()!.Trim();
        if (text.Length > max)
            throw ApiException.BadRequest("bad_request", $"{field} must be {max} characters or fewer.", [new ErrorDetail(field, "too_long")]);
        foreach (var c in text)
            if (char.IsControl(c) && !(allowNewlines && c is '\n' or '\r' or '\t'))
                throw ApiException.BadRequest("bad_request", $"{field} has characters that are not allowed.", [new ErrorDetail(field, "invalid")]);
        return text;
    }

    /// <summary>The configured organisation (AccessRequests:OrgId), else the only organisation there is, else none.</summary>
    private static async Task<Guid?> DefaultOrgId(AtlasDbContext db, IConfiguration config, CancellationToken ct)
    {
        if (Guid.TryParse(config["AccessRequests:OrgId"], out var configured)
            && await db.Orgs.AsNoTracking().AnyAsync(o => o.Id == configured, ct)) return configured;
        var ids = await db.Orgs.AsNoTracking().Select(o => o.Id).Take(2).ToListAsync(ct);
        return ids.Count == 1 ? ids[0] : null;
    }

    // ---------- admin ----------

    private static async Task<Page<AccessRequestDto>> ListAccessRequests(HttpContext ctx, AtlasDbContext db, string? status, string? cursor, int? limit, CancellationToken ct)
    {
        var u = Admin(ctx);
        var filter = (status ?? AccessRequestStatus.Pending).Trim().ToLowerInvariant();
        if (filter != "all" && !AccessRequestStatus.All.Contains(filter))
            throw ApiException.BadRequest("bad_request", "status must be pending, approved, rejected or all.", [new ErrorDetail("status", "invalid")]);
        var n = PageSize(limit);
        var after = DecodeCursor(cursor);
        var q = db.AccessRequests.AsNoTracking().Where(x => x.OrgId == u.OrgId);
        if (filter != "all") q = q.Where(x => x.Status == filter);
        if (after is { } c) q = q.Where(x => x.CreatedAt < c.At || (x.CreatedAt == c.At && x.Id.CompareTo(c.Id) < 0));
        var rows = await q.OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id).Take(n + 1).ToListAsync(ct);
        string? next = null;
        if (rows.Count > n)
        {
            rows.RemoveAt(n);
            next = EncodeCursor(rows[^1].CreatedAt, rows[^1].Id);
        }
        return new Page<AccessRequestDto>(rows.Select(x => new AccessRequestDto(x.Id, x.Email, x.FullName, x.Department, x.Reason, x.Status, x.CreatedAt, x.DecidedAt)).ToList(), next);
    }

    private static async Task<AccessRequest> LoadPending(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CurrentUser u, Guid id, string action, CancellationToken ct)
    {
        var req = await db.AccessRequests.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id && x.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        if (req.Status != AccessRequestStatus.Pending)
        {
            var ex = new ApiException(409, "request_not_pending", "This request was already decided.");
            await AuditRefusal(db, ctx, clock, u, action, "access_request", id.ToString(), ex, ct);
            throw ex;
        }
        return req;
    }

    private static async Task<IResult> ApproveAccessRequest(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, ApproveAccessRequestBody? body, CancellationToken ct)
    {
        var u = Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var req = await LoadPending(ctx, db, clock, u, id, "admin.access_request_approve", ct);
        // The invite is made by the normal invite code path with the role and departments the admin chose, never anything the requester typed.
        var invite = await CreateInviteCore(ctx, db, clock, u, new CreateInviteBody(req.Email, body.Role, body.Departments, body.ManagerId, body.ExpiresInDays), id, ct);
        return Results.Ok(invite);
    }

    private static async Task<IResult> RejectAccessRequest(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, CancellationToken ct)
    {
        var u = Admin(ctx);
        await LoadPending(ctx, db, clock, u, id, "admin.access_request_reject", ct);
        var now = clock.GetUtcNow();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var changed = await db.AccessRequests.Where(x => x.Id == id && x.OrgId == u.OrgId && x.Status == AccessRequestStatus.Pending)
            .ExecuteUpdateAsync(set => set.SetProperty(x => x.Status, AccessRequestStatus.Rejected).SetProperty(x => x.DecidedAt, now).SetProperty(x => x.DecidedBy, u.Id), ct);
        if (changed != 1)
        {
            await tx.RollbackAsync(CancellationToken.None);
            var ex = new ApiException(409, "request_not_pending", "This request was already decided.");
            await AuditRefusal(db, ctx, clock, u, "admin.access_request_reject", "access_request", id.ToString(), ex, ct);
            throw ex;
        }
        Audit(db, ctx, clock, u.OrgId, u.Id, "admin.access_request_reject", "access_request", id.ToString(), new { status = "pending" }, new { status = "rejected" });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return Results.NoContent();
    }
}
