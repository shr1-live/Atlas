using System.Globalization;
using System.Text;
using System.Text.Json;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

public record OrgDto(Guid Id, string Name);
public record SetupDepartmentDto(Guid Id, string Slug, string Name, int People);
public record SetupPeopleDto(int Active, int WithoutManager, int WithoutDepartment);
public record SetupDto(OrgDto Org, IReadOnlyList<SetupDepartmentDto> Departments, SetupPeopleDto People);
public record NameBody(string? Name);

/// <summary>
/// Setup API (docs/SETUP-API.md, v0.5.0): an admin sets Atlas up without SQL. Admin only (403 for everyone else), the org always
/// comes from the caller, never from the body, and every write adds one audit row in the same transaction (one SaveChanges).
/// No schema change: only the existing tables orgs and departments are used.
/// </summary>
public static class SetupEndpoints
{
    public const string Tag = "setup";
    public const int OrgNameMax = 80;
    public const int DepartmentNameMax = 60;
    public const int SlugMax = 30;

    public static void MapSetup(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/admin").WithTags(Tag);
        g.MapGet("/setup", GetSetup).WithName("GetSetup").Produces<SetupDto>();
        g.MapPatch("/org", RenameOrg).WithName("RenameOrg").Accepts<NameBody>("application/json").Produces<OrgDto>();
        g.MapPost("/departments", CreateDepartment).WithName("CreateDepartment").Accepts<NameBody>("application/json").Produces<SetupDepartmentDto>(201);
        g.MapPatch("/departments/{id:guid}", RenameDepartment).WithName("RenameDepartment").Accepts<NameBody>("application/json").Produces<SetupDepartmentDto>();
    }

    // ---------- validation helpers ----------

    /// <summary>Trimmed text of 1 to <paramref name="max"/> characters without control characters, else 400 on <paramref name="field"/>.</summary>
    internal static string RequireText(string? value, string field, int max)
    {
        var text = value?.Trim();
        if (string.IsNullOrEmpty(text))
            throw ApiException.BadRequest("bad_request", $"{field} is required.", [new ErrorDetail(field, "required")]);
        if (text.Length > max)
            throw ApiException.BadRequest("bad_request", $"{field} must be 1 to {max} characters.", [new ErrorDetail(field, "too_long")]);
        if (text.Any(char.IsControl))
            throw ApiException.BadRequest("bad_request", $"{field} has characters that are not allowed.", [new ErrorDetail(field, "invalid")]);
        return text;
    }

    /// <summary>
    /// Lower case letters a to z, digits and single dashes; accents are dropped ("Café R&amp;D" becomes "cafe-r-d"). Cut to
    /// <paramref name="max"/> characters. May return fewer than two characters; the caller refuses that.
    /// </summary>
    public static string Slugify(string name, int max)
    {
        var sb = new StringBuilder();
        var dash = false;
        foreach (var raw in name.Normalize(NormalizationForm.FormD))
        {
            if (CharUnicodeInfo.GetUnicodeCategory(raw) == UnicodeCategory.NonSpacingMark) continue;
            var c = char.ToLowerInvariant(raw);
            if (c is >= 'a' and <= 'z' or >= '0' and <= '9')
            {
                sb.Append(c);
                dash = false;
            }
            else if (!dash && sb.Length > 0)
            {
                sb.Append('-');
                dash = true;
            }
        }
        var s = sb.ToString().TrimEnd('-');
        return s.Length > max ? s[..max].TrimEnd('-') : s;
    }

    /// <summary>Saves the pending changes; a unique clash becomes <paramref name="conflict"/>, which is audited as a refusal.</summary>
    private static async Task SaveOr409(AtlasDbContext db, HttpContext ctx, TimeProvider clock, CurrentUser u, string action, string entityType,
        string entityId, ApiException conflict, CancellationToken ct)
    {
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException e) when (AdminEndpoints.IsUniqueViolation(e))
        {
            await AdminEndpoints.AuditRefusal(db, ctx, clock, u, action, entityType, entityId, conflict, ct);
            throw conflict;
        }
    }

    private static async Task<int> PeopleIn(AtlasDbContext db, Guid orgId, Guid departmentId, CancellationToken ct) =>
        await db.UserDepartments.AsNoTracking().CountAsync(l => l.OrgId == orgId && l.DepartmentId == departmentId
            && db.Users.Any(x => x.Id == l.UserId && x.OrgId == orgId && x.Status == UserStatus.Active), ct);

    // ---------- read ----------

    private static async Task<SetupDto> GetSetup(HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        var org = await db.Orgs.AsNoTracking().Where(o => o.Id == u.OrgId).Select(o => new OrgDto(o.Id, o.Name)).SingleAsync(ct);

        var active = db.Users.AsNoTracking().Where(x => x.OrgId == u.OrgId && x.Status == UserStatus.Active);
        var activeCount = await active.CountAsync(ct);
        var withoutManager = await active.CountAsync(x => x.ManagerId == null, ct);
        var withoutDepartment = await active.CountAsync(x => !db.UserDepartments.Any(l => l.UserId == x.Id), ct);

        var deptPeople = await db.UserDepartments.AsNoTracking()
            .Where(l => l.OrgId == u.OrgId && active.Any(x => x.Id == l.UserId))
            .GroupBy(l => l.DepartmentId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.N, ct);
        var departments = (await db.Departments.AsNoTracking().Where(d => d.OrgId == u.OrgId).OrderBy(d => d.Slug).ToListAsync(ct))
            .Select(d => new SetupDepartmentDto(d.Id, d.Slug, d.Name, deptPeople.GetValueOrDefault(d.Id))).ToList();

        return new SetupDto(org, departments, new SetupPeopleDto(activeCount, withoutManager, withoutDepartment));
    }

    // ---------- company ----------

    private static async Task<OrgDto> RenameOrg(HttpContext ctx, AtlasDbContext db, TimeProvider clock, NameBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var name = RequireText(body.Name, "name", OrgNameMax);
        var org = await db.Orgs.SingleAsync(o => o.Id == u.OrgId, ct);
        if (org.Name != name)
        {
            var before = org.Name;
            org.Name = name;
            AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "org.renamed", "org", org.Id.ToString(), new { name = before }, new { name });
            await db.SaveChangesAsync(ct);
        }
        return new OrgDto(org.Id, org.Name);
    }

    // ---------- departments ----------

    private static async Task<IResult> CreateDepartment(HttpContext ctx, AtlasDbContext db, TimeProvider clock, NameBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var name = RequireText(body.Name, "name", DepartmentNameMax);
        var slug = Slugify(name, SlugMax);
        if (slug.Length < 2)
            throw ApiException.BadRequest("bad_request", "The name needs at least two letters or digits.", [new ErrorDetail("name", "invalid")]);
        var conflict = new ApiException(409, "duplicate_department", "A department with this name already exists.");
        var dept = new Department { Id = Guid.NewGuid(), OrgId = u.OrgId, Slug = slug, Name = name };
        if (await db.Departments.AsNoTracking().AnyAsync(d => d.OrgId == u.OrgId && d.Slug == slug, ct))
        {
            await AdminEndpoints.AuditRefusal(db, ctx, clock, u, "department.created", "department", slug, conflict, ct);
            throw conflict;
        }
        db.Departments.Add(dept);
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "department.created", "department", dept.Id.ToString(), null, new { slug, name });
        await SaveOr409(db, ctx, clock, u, "department.created", "department", slug, conflict, ct);
        return Results.Created($"/api/v1/admin/departments/{dept.Id}", new SetupDepartmentDto(dept.Id, slug, name, 0));
    }

    private static async Task<SetupDepartmentDto> RenameDepartment(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, NameBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var name = RequireText(body.Name, "name", DepartmentNameMax);
        var dept = await db.Departments.SingleOrDefaultAsync(d => d.Id == id && d.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        if (dept.Name != name)
        {
            var before = dept.Name;
            dept.Name = name; // the slug stays: invites and links use it
            AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "department.renamed", "department", dept.Id.ToString(), new { name = before }, new { name });
            await db.SaveChangesAsync(ct);
        }
        return new SetupDepartmentDto(dept.Id, dept.Slug, dept.Name, await PeopleIn(db, u.OrgId, dept.Id, ct));
    }
}
