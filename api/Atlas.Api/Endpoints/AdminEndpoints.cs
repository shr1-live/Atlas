using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

public record CreateInviteBody(string? Email, string? Role, IReadOnlyList<string>? Departments, Guid? ManagerId, int? ExpiresInDays);
/// <summary>The only reply that ever carries the token. It is not stored and cannot be read again.</summary>
public record InviteCreatedDto(Guid Id, string Email, string Role, IReadOnlyList<DepartmentDto> Departments, Guid? ManagerId, string Status,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, string Token);
public record InviteDto(Guid Id, string Email, string Role, IReadOnlyList<DepartmentDto> Departments, Guid? ManagerId, string Status,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, DateTimeOffset? RevokedAt, DateTimeOffset? AcceptedAt);
public record AdminUserDto(Guid Id, string DisplayName, string Email, string Role, string Status, IReadOnlyList<DepartmentDto> Departments,
    Guid? ManagerId, DateTimeOffset CreatedAt);
public record PatchUserBody(string? Status);
public record AcceptInviteBody(string? Token, string? DisplayName);

/// <summary>
/// Admin API (ADR-0007, ADR-0070, ADR-0001): invites and user status. Admin only (403 for everyone else), org scoped on
/// every query, and every action writes an append-only audit row. No e-mail is sent in v1: the admin gets the token once.
/// Role and department changes of an existing person are not defined by any ADR, so PATCH accepts only status.
/// </summary>
public static partial class AdminEndpoints
{
    public const int DefaultExpiryDays = 7;
    public const int MaxExpiryDays = 30;
    public const int MaxDepartments = 10;

    [GeneratedRegex(@"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
    private static partial Regex EmailShape();

    public static void MapAdmin(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/admin").WithTags("admin");
        g.MapPost("/invites", CreateInvite).WithName("CreateInvite").Produces<InviteCreatedDto>(201);
        g.MapGet("/invites", ListInvites).WithName("ListInvites").Produces<Page<InviteDto>>();
        g.MapDelete("/invites/{id:guid}", RevokeInvite).WithName("RevokeInvite").Produces(204);
        g.MapGet("/users", ListUsers).WithName("ListAdminUsers").Produces<Page<AdminUserDto>>();
        g.MapPatch("/users/{id:guid}", PatchUser).WithName("PatchAdminUser").Accepts<PatchUserBody>("application/json").Produces<AdminUserDto>();
    }

    /// <summary>Accepting needs a signed-in token (the magic link sign-in of ADR-0070) but no Atlas account yet.</summary>
    public static void MapInviteAccept(this WebApplication app)
    {
        app.MapPost("/api/v1/invites/accept", AcceptInvite).RequireAuthorization().WithName("AcceptInvite").WithTags("invites")
            .Produces<MeDto>(201);
    }

    // ---------- helpers ----------

    private static CurrentUser Admin(HttpContext ctx)
    {
        var u = ctx.User();
        AccessRules.RequireRole(u, Roles.Admin);
        return u;
    }

    public static string HashToken(string token) => Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(token)));

    private static string NewToken() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string InviteStatus(Invite i, DateTimeOffset now) =>
        i.AcceptedAt is not null ? "accepted" : i.RevokedAt is not null ? "revoked" : i.ExpiresAt <= now ? "expired" : "pending";

    private static void Audit(AtlasDbContext db, HttpContext ctx, TimeProvider clock, Guid orgId, Guid actor, string action, string entityType,
        string entityId, object? before, object? after) =>
        db.AuditLogs.Add(new AuditLog
        {
            OrgId = orgId, At = clock.GetUtcNow(), ActorId = actor, ActorKind = "user", Action = action, EntityType = entityType, EntityId = entityId,
            RequestId = RequestIds.Resolve(ctx), Before = before is null ? null : JsonSerializer.Serialize(before), After = after is null ? null : JsonSerializer.Serialize(after),
        });

    private static async Task AuditRefusal(AtlasDbContext db, HttpContext ctx, TimeProvider clock, CurrentUser u, string action, string entityType,
        string entityId, ApiException ex, CancellationToken ct)
    {
        try
        {
            db.ChangeTracker.Clear();
            Audit(db, ctx, clock, u.OrgId, u.Id, action + "_refused", entityType, entityId, null, new { result = ex.Status, code = ex.Code });
            await db.SaveChangesAsync(ct);
        }
        catch
        {
            // the original refusal is what the caller must see
        }
    }

    private static async Task<Dictionary<Guid, DepartmentDto>> DepartmentsOf(AtlasDbContext db, Guid orgId, CancellationToken ct) =>
        await db.Departments.AsNoTracking().Where(d => d.OrgId == orgId).ToDictionaryAsync(d => d.Id, d => new DepartmentDto(d.Id, d.Slug, d.Name), ct);

    // ---------- invites ----------

    private static async Task<IResult> CreateInvite(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CreateInviteBody? body, CancellationToken ct)
    {
        var u = Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");

        var email = body.Email?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(email))
            throw ApiException.BadRequest("bad_request", "email is required.", [new ErrorDetail("email", "required")]);
        if (email.Length > 254 || !EmailShape().IsMatch(email))
            throw ApiException.BadRequest("bad_request", "email is not valid.", [new ErrorDetail("email", "invalid")]);
        var role = body.Role?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(role))
            throw ApiException.BadRequest("bad_request", "role is required.", [new ErrorDetail("role", "required")]);
        if (!Roles.All.Contains(role))
            throw ApiException.BadRequest("bad_request", "role must be employee, manager or admin.", [new ErrorDetail("role", "invalid")]);
        var days = body.ExpiresInDays ?? DefaultExpiryDays;
        if (days is < 1 or > MaxExpiryDays)
            throw ApiException.BadRequest("bad_request", $"expires_in_days must be 1 to {MaxExpiryDays}.", [new ErrorDetail("expires_in_days", "out_of_range")]);

        var slugs = (body.Departments ?? []).Select(s => s?.Trim().ToLowerInvariant() ?? "").Distinct().ToList();
        if (slugs.Any(s => s.Length == 0))
            throw ApiException.BadRequest("bad_request", "departments must be non-empty slugs.", [new ErrorDetail("departments", "invalid")]);
        if (slugs.Count > MaxDepartments)
            throw ApiException.BadRequest("bad_request", $"At most {MaxDepartments} departments.", [new ErrorDetail("departments", "too_many")]);
        if (slugs.Count == 0 && role != Roles.Admin)
            throw ApiException.BadRequest("bad_request", "At least one department is required.", [new ErrorDetail("departments", "required")]);
        var depts = await db.Departments.AsNoTracking().Where(d => d.OrgId == u.OrgId && slugs.Contains(d.Slug)).ToListAsync(ct);
        if (depts.Count != slugs.Count)
            throw ApiException.BadRequest("bad_request", "Unknown department.", [new ErrorDetail("departments", "unknown")]);

        if (body.ManagerId is { } mid)
        {
            var ok = await db.Users.AsNoTracking().AnyAsync(x => x.Id == mid && x.OrgId == u.OrgId && x.Status == UserStatus.Active
                && (x.Role == Roles.Manager || x.Role == Roles.Admin), ct);
            if (!ok) throw ApiException.BadRequest("bad_request", "manager_id is not an active manager in your organisation.", [new ErrorDetail("manager_id", "unknown")]);
        }

        if (await db.Users.AsNoTracking().AnyAsync(x => x.OrgId == u.OrgId && x.Email == email, ct))
            throw new ApiException(409, "user_exists", "A person with this email already exists.");
        var now = clock.GetUtcNow();
        var sameEmail = await db.Invites.AsNoTracking().Where(i => i.OrgId == u.OrgId && i.Email == email).ToListAsync(ct);
        if (sameEmail.Any(i => InviteStatus(i, now) == "pending"))
            throw new ApiException(409, "invite_exists", "There is already a pending invite for this email. Revoke it first.");

        var token = NewToken();
        var invite = new Invite
        {
            Id = Guid.NewGuid(), OrgId = u.OrgId, Email = email, Role = role, ManagerId = body.ManagerId, TokenHash = HashToken(token),
            CreatedBy = u.Id, CreatedAt = now, ExpiresAt = now.AddDays(days),
        };
        db.Invites.Add(invite);
        foreach (var d in depts) db.InviteDepartments.Add(new InviteDepartment { InviteId = invite.Id, DepartmentId = d.Id });
        Audit(db, ctx, clock, u.OrgId, u.Id, "admin.invite_create", "invite", invite.Id.ToString(), null,
            new { email, role, departments = slugs.Order().ToArray(), manager_id = body.ManagerId, expires_at = invite.ExpiresAt });
        await db.SaveChangesAsync(ct);

        var dto = new InviteCreatedDto(invite.Id, email, role, depts.OrderBy(d => d.Slug).Select(d => new DepartmentDto(d.Id, d.Slug, d.Name)).ToList(),
            invite.ManagerId, "pending", invite.CreatedAt, invite.ExpiresAt, token);
        return Results.Created($"/api/v1/admin/invites/{invite.Id}", dto);
    }

    private static async Task<Page<InviteDto>> ListInvites(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var u = Admin(ctx);
        var now = clock.GetUtcNow();
        var invites = await db.Invites.AsNoTracking().Where(i => i.OrgId == u.OrgId).ToListAsync(ct);
        var ids = invites.Select(i => i.Id).ToList();
        var links = await db.InviteDepartments.AsNoTracking().Where(x => ids.Contains(x.InviteId)).ToListAsync(ct);
        var depts = await DepartmentsOf(db, u.OrgId, ct);
        var items = invites.OrderByDescending(i => i.CreatedAt).ThenBy(i => i.Id).Select(i => new InviteDto(i.Id, i.Email, i.Role,
            links.Where(l => l.InviteId == i.Id && depts.ContainsKey(l.DepartmentId)).Select(l => depts[l.DepartmentId]).OrderBy(d => d.Slug).ToList(),
            i.ManagerId, InviteStatus(i, now), i.CreatedAt, i.ExpiresAt, i.RevokedAt, i.AcceptedAt)).ToList();
        return new Page<InviteDto>(items, null);
    }

    private static async Task<IResult> RevokeInvite(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, CancellationToken ct)
    {
        var u = Admin(ctx);
        var invite = await db.Invites.SingleOrDefaultAsync(i => i.Id == id && i.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        var now = clock.GetUtcNow();
        var before = InviteStatus(invite, now);
        if (before == "accepted")
        {
            var ex = new ApiException(409, "invite_accepted", "This invite was already accepted.");
            await AuditRefusal(db, ctx, clock, u, "admin.invite_revoke", "invite", id.ToString(), ex, ct);
            throw ex;
        }
        if (before != "revoked")
        {
            invite.RevokedAt = now;
            Audit(db, ctx, clock, u.OrgId, u.Id, "admin.invite_revoke", "invite", id.ToString(), new { status = before }, new { status = "revoked" });
            await db.SaveChangesAsync(ct);
        }
        return Results.NoContent();
    }

    // ---------- accept (the sign-in link flow) ----------

    private static async Task<IResult> AcceptInvite(HttpContext ctx, AtlasDbContext db, TimeProvider clock, AcceptInviteBody? body, CancellationToken ct)
    {
        if (!Guid.TryParse(ctx.User.FindFirstValue("sub"), out var sub)) throw ApiException.Unauthorized();
        var tokenEmail = ctx.User.FindFirstValue("email")?.Trim().ToLowerInvariant();
        if (body is null || string.IsNullOrWhiteSpace(body.Token) || body.Token.Length > 200)
            throw ApiException.BadRequest("bad_request", "token is required.", [new ErrorDetail("token", "required")]);
        var name = body.DisplayName?.Trim();
        if (name is { Length: > 80 })
            throw ApiException.BadRequest("bad_request", "display_name must be 80 characters or fewer.", [new ErrorDetail("display_name", "too_long")]);

        var hash = HashToken(body.Token.Trim());
        var now = clock.GetUtcNow();
        var invite = await db.Invites.AsNoTracking().SingleOrDefaultAsync(i => i.TokenHash == hash, ct);
        // One answer for unknown, used, revoked, expired and wrong-email: nothing to learn from the difference.
        if (invite is null || InviteStatus(invite, now) != "pending" || tokenEmail is null || tokenEmail != invite.Email)
            throw ApiException.NotFound("This invite is not valid.");
        if (await db.Users.AsNoTracking().AnyAsync(x => x.Id == sub || (x.OrgId == invite.OrgId && x.Email == invite.Email), ct))
            throw new ApiException(409, "user_exists", "This person already has an Atlas account.");

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // Single use: only one caller can flip the row from pending (also under concurrent calls).
        var flipped = await db.Invites.Where(i => i.Id == invite.Id && i.AcceptedAt == null && i.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(i => i.AcceptedAt, now).SetProperty(i => i.AcceptedBy, sub), ct);
        if (flipped != 1) throw ApiException.NotFound("This invite is not valid.");

        var links = await db.InviteDepartments.AsNoTracking().Where(x => x.InviteId == invite.Id).ToListAsync(ct);
        var user = new Domain.User
        {
            Id = sub, OrgId = invite.OrgId, Email = invite.Email, DisplayName = string.IsNullOrEmpty(name) ? invite.Email.Split('@')[0] : name,
            Role = invite.Role, ManagerId = invite.ManagerId, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now,
        };
        db.Users.Add(user);
        foreach (var l in links) db.UserDepartments.Add(new UserDepartment { UserId = sub, DepartmentId = l.DepartmentId, OrgId = invite.OrgId });
        Audit(db, ctx, clock, invite.OrgId, sub, "invite.accept", "invite", invite.Id.ToString(), new { status = "pending" }, new { status = "accepted", user_id = sub });
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);

        var depts = await DepartmentsOf(db, invite.OrgId, ct);
        ManagerDto? mgr = null;
        if (user.ManagerId is { } m)
            mgr = await db.Users.AsNoTracking().Where(x => x.Id == m).Select(x => new ManagerDto(x.Id, x.DisplayName)).SingleOrDefaultAsync(ct);
        var me = new MeDto(user.Id, user.DisplayName, user.Email, user.Role,
            links.Where(l => depts.ContainsKey(l.DepartmentId)).Select(l => depts[l.DepartmentId]).OrderBy(d => d.Slug).ToList(), mgr);
        return Results.Created("/api/v1/me", me);
    }

    // ---------- users ----------

    private static async Task<AdminUserDto> ToUserDto(AtlasDbContext db, Guid orgId, Domain.User x, CancellationToken ct)
    {
        var depts = await DepartmentsOf(db, orgId, ct);
        var ids = await db.UserDepartments.AsNoTracking().Where(l => l.UserId == x.Id).Select(l => l.DepartmentId).ToListAsync(ct);
        return new AdminUserDto(x.Id, x.DisplayName, x.Email, x.Role, x.Status,
            ids.Where(depts.ContainsKey).Select(i => depts[i]).OrderBy(d => d.Slug).ToList(), x.ManagerId, x.CreatedAt);
    }

    private static async Task<Page<AdminUserDto>> ListUsers(HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = Admin(ctx);
        var users = await db.Users.AsNoTracking().Where(x => x.OrgId == u.OrgId).OrderBy(x => x.DisplayName).ThenBy(x => x.Id).ToListAsync(ct);
        var depts = await DepartmentsOf(db, u.OrgId, ct);
        var links = await db.UserDepartments.AsNoTracking().Where(l => l.OrgId == u.OrgId).ToListAsync(ct);
        var items = users.Select(x => new AdminUserDto(x.Id, x.DisplayName, x.Email, x.Role, x.Status,
            links.Where(l => l.UserId == x.Id && depts.ContainsKey(l.DepartmentId)).Select(l => depts[l.DepartmentId]).OrderBy(d => d.Slug).ToList(),
            x.ManagerId, x.CreatedAt)).ToList();
        return new Page<AdminUserDto>(items, null);
    }

    private static async Task<AdminUserDto> PatchUser(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, JsonElement body, CancellationToken ct)
    {
        var u = Admin(ctx);
        if (body.ValueKind != JsonValueKind.Object) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        // Only "status" is allowed: no ADR lets an admin change role or departments here.
        foreach (var p in body.EnumerateObject())
            if (p.Name != "status")
                throw ApiException.BadRequest("bad_request", "Only status can be changed.", [new ErrorDetail(p.Name, "not_allowed")]);
        string? status = body.TryGetProperty("status", out var sv) && sv.ValueKind == JsonValueKind.String ? sv.GetString()!.Trim().ToLowerInvariant() : null;
        if (status is not (UserStatus.Active or UserStatus.Disabled))
            throw ApiException.BadRequest("bad_request", "status must be active or disabled.", [new ErrorDetail("status", "invalid")]);

        var target = await db.Users.SingleOrDefaultAsync(x => x.Id == id && x.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        var action = status == UserStatus.Disabled ? "admin.user_disable" : "admin.user_enable";
        try
        {
            if (status == UserStatus.Disabled && target.Id == u.Id)
                throw new ApiException(409, "cannot_disable_self", "You cannot disable your own account.");
            if (status == UserStatus.Active && target.Status == UserStatus.Invited)
                throw new ApiException(409, "not_accepted", "This person has not accepted the invite yet.");
            if (status == UserStatus.Disabled && target.Role == Roles.Admin && target.Status == UserStatus.Active
                && !await db.Users.AsNoTracking().AnyAsync(x => x.OrgId == u.OrgId && x.Id != target.Id && x.Role == Roles.Admin && x.Status == UserStatus.Active, ct))
                throw new ApiException(409, "last_admin", "The last active admin cannot be disabled.");
        }
        catch (ApiException ex)
        {
            await AuditRefusal(db, ctx, clock, u, action, "user", id.ToString(), ex, ct);
            throw;
        }

        if (target.Status != status)
        {
            var before = target.Status;
            target.Status = status;
            target.UpdatedAt = clock.GetUtcNow();
            Audit(db, ctx, clock, u.OrgId, u.Id, action, "user", id.ToString(), new { status = before }, new { status });
            await db.SaveChangesAsync(ct);
        }
        return await ToUserDto(db, u.OrgId, target, ct);
    }
}
