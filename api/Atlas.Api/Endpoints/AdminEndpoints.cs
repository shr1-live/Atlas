using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.RegularExpressions;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Atlas.Api.Endpoints;

public record CreateInviteBody(string? Email, string? Role, IReadOnlyList<string>? Departments, Guid? ManagerId, int? ExpiresInDays);
/// <summary>The only reply that ever carries the token. It is not stored and cannot be read again. EmailSent says whether the invite e-mail was handed to the mail server (false when e-mail is off or failed; the invite exists either way).</summary>
public record InviteCreatedDto(Guid Id, string Email, string Role, IReadOnlyList<DepartmentDto> Departments, Guid? ManagerId, string Status,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, string Token, bool EmailSent = false);
public record InviteDto(Guid Id, string Email, string Role, IReadOnlyList<DepartmentDto> Departments, Guid? ManagerId, string Status,
    DateTimeOffset CreatedAt, DateTimeOffset ExpiresAt, DateTimeOffset? RevokedAt, DateTimeOffset? AcceptedAt);
public record AdminUserDto(Guid Id, string DisplayName, string Email, string Role, string Status, IReadOnlyList<DepartmentDto> Departments,
    Guid? ManagerId, DateTimeOffset CreatedAt);
public record PatchUserBody(string? Status);
public record AcceptInviteBody(string? Token, string? DisplayName);

/// <summary>
/// Section "Admin" (env Admin__RequireEmailVerified). Accepting an invite trusts the email claim of the token, so the token must
/// say the address is verified. true (default): the claim email_verified (top level, or inside user_metadata as Supabase sends it)
/// must be true. false: only an explicit false is refused and an absent claim is allowed. Use false only while the identity provider
/// confirms every address before it issues a token and does not put the claim into the token (review finding 16).
/// </summary>
public class AdminOptions
{
    public const string Section = "Admin";
    public bool RequireEmailVerified { get; set; } = true;
}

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
    public const int DefaultPageSize = 100;
    public const int MaxPageSize = 200;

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

    internal static CurrentUser Admin(HttpContext ctx)
    {
        var u = ctx.User();
        AccessRules.RequireRole(u, Roles.Admin);
        return u;
    }

    public static string HashToken(string token) => Convert.ToHexStringLower(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(token)));

    private static string NewToken() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');

    private static string InviteStatus(Invite i, DateTimeOffset now) =>
        i.AcceptedAt is not null ? "accepted" : i.RevokedAt is not null ? "revoked" : i.ExpiresAt <= now ? "expired" : "pending";

    internal static void Audit(AtlasDbContext db, HttpContext ctx, TimeProvider clock, Guid orgId, Guid actor, string action, string entityType,
        string entityId, object? before, object? after) =>
        db.AuditLogs.Add(new AuditLog
        {
            OrgId = orgId, At = clock.GetUtcNow(), ActorId = actor, ActorKind = "user", Action = action, EntityType = entityType, EntityId = entityId,
            RequestId = RequestIds.Resolve(ctx), Before = before is null ? null : JsonSerializer.Serialize(before), After = after is null ? null : JsonSerializer.Serialize(after),
        });

    /// <summary>Writes the audit row of a refused action. The caller still gets the original refusal, but a failed audit write is logged.</summary>
    internal static async Task AuditRefusal(AtlasDbContext db, HttpContext ctx, TimeProvider clock, CurrentUser u, string action, string entityType,
        string entityId, ApiException ex, CancellationToken ct)
    {
        try
        {
            db.ChangeTracker.Clear();
            Audit(db, ctx, clock, u.OrgId, u.Id, action + "_refused", entityType, entityId, null, new { result = ex.Status, code = ex.Code });
            await db.SaveChangesAsync(ct);
        }
        catch (Exception audit)
        {
            ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Atlas.Admin")
                .LogError(audit, "Audit of the refused action {Action} on {EntityType} {EntityId} failed (the refusal {Code} was still returned)",
                    action, entityType, entityId, ex.Code);
        }
    }

    /// <summary>True when the exception is a unique constraint violation (Postgres 23505, SQLite constraint error).</summary>
    public static bool IsUniqueViolation(DbUpdateException e) => e.InnerException switch
    {
        Npgsql.PostgresException pg => pg.SqlState == Npgsql.PostgresErrorCodes.UniqueViolation,
        // SQLite (tests only; the API project does not reference its package)
        { } other => other.GetType().Name == "SqliteException" && other.Message.Contains("UNIQUE constraint failed", StringComparison.OrdinalIgnoreCase),
        _ => false,
    };

    private static int PageSize(int? limit) => Math.Clamp(limit ?? DefaultPageSize, 1, MaxPageSize);

    /// <summary>Cursor = UTC ticks of created_at and the id, base64. Lists are newest first, ties broken by id.</summary>
    private static string EncodeCursor(DateTimeOffset at, Guid id) =>
        Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(at.UtcTicks.ToString(CultureInfo.InvariantCulture) + "|" + id.ToString("D")));

    private static (DateTimeOffset At, Guid Id)? DecodeCursor(string? cursor)
    {
        if (string.IsNullOrEmpty(cursor)) return null;
        try
        {
            var parts = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(cursor)).Split('|');
            if (parts.Length != 2) throw new FormatException();
            return (new DateTimeOffset(long.Parse(parts[0], CultureInfo.InvariantCulture), TimeSpan.Zero), Guid.Parse(parts[1]));
        }
        catch (Exception e) when (e is FormatException or ArgumentException or OverflowException)
        {
            throw ApiException.BadRequest("bad_request", "The cursor is not valid.", [new ErrorDetail("cursor", "invalid")]);
        }
    }

    private static async Task<Dictionary<Guid, DepartmentDto>> DepartmentsOf(AtlasDbContext db, Guid orgId, CancellationToken ct) =>
        await db.Departments.AsNoTracking().Where(d => d.OrgId == orgId).ToDictionaryAsync(d => d.Id, d => new DepartmentDto(d.Id, d.Slug, d.Name), ct);

    private static List<DepartmentDto> DepartmentList(List<Guid>? ids, Dictionary<Guid, DepartmentDto> depts) =>
        (ids ?? []).Where(depts.ContainsKey).Select(i => depts[i]).OrderBy(d => d.Slug).ToList();

    // ---------- invites ----------

    private static async Task<IResult> CreateInvite(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CreateInviteBody? body, CancellationToken ct)
    {
        var u = Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var dto = await CreateInviteCore(ctx, db, clock, u, body, null, ct);
        return Results.Created($"/api/v1/admin/invites/{dto.Id}", dto);
    }

    /// <summary>
    /// The one invite code path. When <paramref name="accessRequestId"/> is set (approving an access request), the request is flipped
    /// from pending to approved inside the same transaction, so an invite and its approved request never exist apart.
    /// </summary>
    internal static async Task<InviteCreatedDto> CreateInviteCore(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CurrentUser u,
        CreateInviteBody body, Guid? accessRequestId, CancellationToken ct)
    {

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

        var token = NewToken();
        var invite = new Invite
        {
            Id = Guid.NewGuid(), OrgId = u.OrgId, Email = email, Role = role, ManagerId = body.ManagerId, TokenHash = HashToken(token),
            CreatedBy = u.Id, CreatedAt = now, ExpiresAt = now.AddDays(days),
        };
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // The database allows one invite per person that is not accepted and not revoked (partial unique index). An expired invite
        // that nobody revoked still counts, so it is closed here before the new one goes in.
        var expired = await db.Invites.AsNoTracking()
            .Where(i => i.OrgId == u.OrgId && i.Email == email && i.AcceptedAt == null && i.RevokedAt == null && i.ExpiresAt <= now)
            .Select(i => i.Id).ToListAsync(ct);
        if (expired.Count > 0)
        {
            await db.Invites.Where(i => expired.Contains(i.Id) && i.AcceptedAt == null && i.RevokedAt == null)
                .ExecuteUpdateAsync(set => set.SetProperty(i => i.RevokedAt, now), ct);
            foreach (var eid in expired)
                Audit(db, ctx, clock, u.OrgId, u.Id, "admin.invite_revoke", "invite", eid.ToString(), new { status = "expired" },
                    new { status = "revoked", reason = "replaced_by_new_invite" });
        }
        db.Invites.Add(invite);
        foreach (var d in depts) db.InviteDepartments.Add(new InviteDepartment { InviteId = invite.Id, DepartmentId = d.Id });
        Audit(db, ctx, clock, u.OrgId, u.Id, "admin.invite_create", "invite", invite.Id.ToString(), null,
            new { email, role, departments = slugs.Order().ToArray(), manager_id = body.ManagerId, expires_at = invite.ExpiresAt });
        try
        {
            await db.SaveChangesAsync(ct);
            if (accessRequestId is { } requestId)
            {
                var flipped = await db.AccessRequests.Where(x => x.Id == requestId && x.OrgId == u.OrgId && x.Status == AccessRequestStatus.Pending)
                    .ExecuteUpdateAsync(set => set.SetProperty(x => x.Status, AccessRequestStatus.Approved).SetProperty(x => x.DecidedAt, now)
                        .SetProperty(x => x.DecidedBy, u.Id).SetProperty(x => x.InviteId, invite.Id), ct);
                if (flipped != 1) throw new ApiException(409, "request_not_pending", "This request was already decided.");
                Audit(db, ctx, clock, u.OrgId, u.Id, "admin.access_request_approve", "access_request", requestId.ToString(), new { status = "pending" },
                    new { status = "approved", invite_id = invite.Id, email, role, departments = slugs.Order().ToArray() });
                await db.SaveChangesAsync(ct);
            }
            await tx.CommitAsync(ct);
        }
        catch (DbUpdateException e) when (IsUniqueViolation(e))
        {
            // someone created the pending invite for this email at the same moment: the index let only one through
            await tx.RollbackAsync(CancellationToken.None);
            var ex = new ApiException(409, "invite_exists", "There is already a pending invite for this email. Revoke it first.");
            await AuditRefusal(db, ctx, clock, u, "admin.invite_create", "invite", invite.Id.ToString(), ex, ct);
            throw ex;
        }

        // The invite is committed. A mail problem must never fail the request or lose it: the sender never throws for delivery.
        var sent = false;
        try { sent = await ctx.RequestServices.GetRequiredService<Email.IInviteEmailSender>().SendAsync(new Email.InviteEmail(email, role, invite.ExpiresAt, token), ct); }
        catch (Exception ex) when (ex is not OperationCanceledException) { ctx.RequestServices.GetRequiredService<ILoggerFactory>().CreateLogger("Atlas.Admin").LogWarning("Invite e-mail failed ({ErrorType}).", ex.GetType().Name); }

        return new InviteCreatedDto(invite.Id, email, role, depts.OrderBy(d => d.Slug).Select(d => new DepartmentDto(d.Id, d.Slug, d.Name)).ToList(),
            invite.ManagerId, "pending", invite.CreatedAt, invite.ExpiresAt, token, sent);
    }

    private static async Task<Page<InviteDto>> ListInvites(HttpContext ctx, AtlasDbContext db, TimeProvider clock, string? cursor, int? limit, CancellationToken ct)
    {
        var u = Admin(ctx);
        var now = clock.GetUtcNow();
        var n = PageSize(limit);
        var after = DecodeCursor(cursor);
        var q = db.Invites.AsNoTracking().Where(i => i.OrgId == u.OrgId);
        if (after is { } c) q = q.Where(i => i.CreatedAt < c.At || (i.CreatedAt == c.At && i.Id.CompareTo(c.Id) < 0));
        var invites = await q.OrderByDescending(i => i.CreatedAt).ThenByDescending(i => i.Id).Take(n + 1).ToListAsync(ct);
        string? next = null;
        if (invites.Count > n)
        {
            invites.RemoveAt(n);
            next = EncodeCursor(invites[^1].CreatedAt, invites[^1].Id);
        }
        var ids = invites.Select(i => i.Id).ToList();
        var links = (await db.InviteDepartments.AsNoTracking().Where(x => ids.Contains(x.InviteId)).ToListAsync(ct))
            .GroupBy(l => l.InviteId).ToDictionary(g => g.Key, g => g.Select(l => l.DepartmentId).ToList());
        var depts = await DepartmentsOf(db, u.OrgId, ct);
        var items = invites.Select(i => new InviteDto(i.Id, i.Email, i.Role, DepartmentList(links.GetValueOrDefault(i.Id), depts),
            i.ManagerId, InviteStatus(i, now), i.CreatedAt, i.ExpiresAt, i.RevokedAt, i.AcceptedAt)).ToList();
        return new Page<InviteDto>(items, next);
    }

    private static async Task<IResult> RevokeInvite(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, CancellationToken ct)
    {
        var u = Admin(ctx);
        var invite = await db.Invites.AsNoTracking().SingleOrDefaultAsync(i => i.Id == id && i.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        var now = clock.GetUtcNow();
        var before = InviteStatus(invite, now);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // Conditional update: it cannot race with an accept, so a row never ends up both accepted and revoked.
        var changed = await db.Invites.Where(i => i.Id == id && i.OrgId == u.OrgId && i.AcceptedAt == null && i.RevokedAt == null)
            .ExecuteUpdateAsync(s => s.SetProperty(i => i.RevokedAt, now), ct);
        if (changed == 1)
        {
            Audit(db, ctx, clock, u.OrgId, u.Id, "admin.invite_revoke", "invite", id.ToString(), new { status = before }, new { status = "revoked" });
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
            return Results.NoContent();
        }
        await tx.RollbackAsync(CancellationToken.None);
        var current = await db.Invites.AsNoTracking().SingleOrDefaultAsync(i => i.Id == id && i.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        if (current.AcceptedAt is not null)
        {
            var ex = new ApiException(409, "invite_accepted", "This invite was already accepted.");
            await AuditRefusal(db, ctx, clock, u, "admin.invite_revoke", "invite", id.ToString(), ex, ct);
            throw ex;
        }
        return Results.NoContent(); // already revoked: the same answer again
    }

    // ---------- accept (the sign-in link flow) ----------

    private static async Task<IResult> AcceptInvite(HttpContext ctx, AtlasDbContext db, TimeProvider clock, IOptions<AdminOptions> options,
        AcceptInviteBody? body, CancellationToken ct)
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
        // One answer for unknown, used, revoked, expired, wrong-email and unverified-email: nothing to learn from the difference.
        if (invite is null || InviteStatus(invite, now) != "pending" || tokenEmail is null || tokenEmail != invite.Email
            || !EmailIsVerified(ctx.User, options.Value.RequireEmailVerified))
            throw ApiException.NotFound("This invite is not valid.");
        if (await db.Users.AsNoTracking().AnyAsync(x => x.Id == sub || (x.OrgId == invite.OrgId && x.Email == invite.Email), ct))
            throw new ApiException(409, "user_exists", "This person already has an Atlas account.");

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // Single use: only one caller can flip the row from pending (also under concurrent calls), and never after it expired.
        var flipped = await db.Invites.Where(i => i.Id == invite.Id && i.AcceptedAt == null && i.RevokedAt == null && i.ExpiresAt > now)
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
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch (DbUpdateException e) when (IsUniqueViolation(e))
        {
            // the same person accepted two invites at the same moment (primary key or e-mail clash): the other one won
            await tx.RollbackAsync(CancellationToken.None);
            throw new ApiException(409, "user_exists", "This person already has an Atlas account.");
        }

        var depts = await DepartmentsOf(db, invite.OrgId, ct);
        ManagerDto? mgr = null;
        if (user.ManagerId is { } m)
            mgr = await db.Users.AsNoTracking().Where(x => x.Id == m).Select(x => new ManagerDto(x.Id, x.DisplayName)).SingleOrDefaultAsync(ct);
        var me = new MeDto(user.Id, user.DisplayName, user.Email, user.Role, DepartmentList(links.Select(l => l.DepartmentId).ToList(), depts), mgr);
        return Results.Created("/api/v1/me", me);
    }

    /// <summary>
    /// email_verified at the top of the token or inside user_metadata (where Supabase puts it). When <paramref name="required"/> it must
    /// be true; otherwise only an explicit false refuses and an absent claim passes.
    /// </summary>
    internal static bool EmailIsVerified(ClaimsPrincipal user, bool required)
    {
        bool? claim = null;
        if (bool.TryParse(user.FindFirstValue("email_verified"), out var top)) claim = top;
        else if (user.FindFirstValue("user_metadata") is { Length: > 0 } meta)
        {
            try
            {
                using var doc = JsonDocument.Parse(meta);
                if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("email_verified", out var v)
                    && v.ValueKind is JsonValueKind.True or JsonValueKind.False) claim = v.GetBoolean();
            }
            catch (JsonException)
            {
                // an unreadable claim counts as absent
            }
        }
        return claim ?? !required;
    }

    // ---------- users ----------

    private static async Task<AdminUserDto> ToUserDto(AtlasDbContext db, Guid orgId, Domain.User x, CancellationToken ct)
    {
        var depts = await DepartmentsOf(db, orgId, ct);
        var ids = await db.UserDepartments.AsNoTracking().Where(l => l.UserId == x.Id).Select(l => l.DepartmentId).ToListAsync(ct);
        return new AdminUserDto(x.Id, x.DisplayName, x.Email, x.Role, x.Status, DepartmentList(ids, depts), x.ManagerId, x.CreatedAt);
    }

    private static async Task<Page<AdminUserDto>> ListUsers(HttpContext ctx, AtlasDbContext db, string? cursor, int? limit, CancellationToken ct)
    {
        var u = Admin(ctx);
        var n = PageSize(limit);
        var after = DecodeCursor(cursor);
        var q = db.Users.AsNoTracking().Where(x => x.OrgId == u.OrgId);
        if (after is { } c) q = q.Where(x => x.CreatedAt < c.At || (x.CreatedAt == c.At && x.Id.CompareTo(c.Id) < 0));
        var users = await q.OrderByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id).Take(n + 1).ToListAsync(ct);
        string? next = null;
        if (users.Count > n)
        {
            users.RemoveAt(n);
            next = EncodeCursor(users[^1].CreatedAt, users[^1].Id);
        }
        var ids = users.Select(x => x.Id).ToList();
        var depts = await DepartmentsOf(db, u.OrgId, ct);
        var links = (await db.UserDepartments.AsNoTracking().Where(l => l.OrgId == u.OrgId && ids.Contains(l.UserId)).ToListAsync(ct))
            .GroupBy(l => l.UserId).ToDictionary(g => g.Key, g => g.Select(l => l.DepartmentId).ToList());
        var items = users.Select(x => new AdminUserDto(x.Id, x.DisplayName, x.Email, x.Role, x.Status,
            DepartmentList(links.GetValueOrDefault(x.Id), depts), x.ManagerId, x.CreatedAt)).ToList();
        return new Page<AdminUserDto>(items, next);
    }

    /// <summary>
    /// Disables a person with the last-admin guard inside one transaction. The guard is part of the UPDATE (the last active admin is
    /// not matched) and, on Postgres, an advisory lock per organisation makes two admins who disable each other queue up: the second
    /// one then sees the committed change of the first and is refused (review finding 6). Pending invites that a disabled admin
    /// created are revoked in the same transaction and audited (finding 14).
    /// </summary>
    private static async Task DisableAtomically(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CurrentUser actor, Domain.User target, CancellationToken ct)
    {
        var org = actor.OrgId;
        var now = clock.GetUtcNow();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        if (db.Database.IsNpgsql())
        {
            var lockKey = "atlas.last_admin:" + org;
            await db.Database.ExecuteSqlInterpolatedAsync($"select pg_advisory_xact_lock(hashtextextended({lockKey}, 0))", ct);
        }
        var changed = await db.Users.Where(x => x.Id == target.Id && x.OrgId == org && x.Status != UserStatus.Disabled
                && (x.Role != Roles.Admin || db.Users.Any(o => o.OrgId == org && o.Id != target.Id && o.Role == Roles.Admin && o.Status == UserStatus.Active)))
            .ExecuteUpdateAsync(s => s.SetProperty(x => x.Status, UserStatus.Disabled).SetProperty(x => x.UpdatedAt, now), ct);
        if (changed == 0)
        {
            await tx.RollbackAsync(CancellationToken.None);
            var cur = await db.Users.AsNoTracking().Where(x => x.Id == target.Id).Select(x => new { x.Status }).SingleOrDefaultAsync(ct);
            if (cur is null) throw ApiException.NotFound();
            if (cur.Status == UserStatus.Disabled) return; // someone else disabled the person first: nothing left to do
            throw new ApiException(409, "last_admin", "The last active admin cannot be disabled.");
        }
        Audit(db, ctx, clock, org, actor.Id, "admin.user_disable", "user", target.Id.ToString(), new { status = target.Status }, new { status = UserStatus.Disabled });
        if (target.Role == Roles.Admin)
        {
            var open = await db.Invites.AsNoTracking()
                .Where(i => i.OrgId == org && i.CreatedBy == target.Id && i.AcceptedAt == null && i.RevokedAt == null)
                .Select(i => i.Id).ToListAsync(ct);
            if (open.Count > 0)
            {
                await db.Invites.Where(i => open.Contains(i.Id) && i.AcceptedAt == null && i.RevokedAt == null)
                    .ExecuteUpdateAsync(s => s.SetProperty(i => i.RevokedAt, now), ct);
                foreach (var iid in open)
                    Audit(db, ctx, clock, org, actor.Id, "admin.invite_revoke", "invite", iid.ToString(), new { status = "pending" },
                        new { status = "revoked", reason = "creator_disabled", creator_id = target.Id });
            }
        }
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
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
            if (status == UserStatus.Disabled && target.Status != UserStatus.Disabled)
                await DisableAtomically(ctx, db, clock, u, target, ct);
        }
        catch (ApiException ex)
        {
            await AuditRefusal(db, ctx, clock, u, action, "user", id.ToString(), ex, ct);
            throw;
        }

        if (status == UserStatus.Active && target.Status != status)
        {
            var before = target.Status;
            target.Status = status;
            target.UpdatedAt = clock.GetUtcNow();
            Audit(db, ctx, clock, u.OrgId, u.Id, action, "user", id.ToString(), new { status = before }, new { status });
            await db.SaveChangesAsync(ct);
        }
        await db.Entry(target).ReloadAsync(ct);
        return await ToUserDto(db, u.OrgId, target, ct);
    }
}
