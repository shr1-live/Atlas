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
public record SetupHolidayDto(DateOnly Date, string Name, string Region);
public record SetupAllowanceDto(Guid LeaveTypeId, int PeopleWithBalance, int PeopleWithoutBalance);
public record SetupPeopleDto(int Active, int WithoutManager, int WithoutDepartment);
public record SetupDto(OrgDto Org, int Year, IReadOnlyList<SetupDepartmentDto> Departments, IReadOnlyList<LeaveTypeDto> LeaveTypes,
    IReadOnlyList<SetupHolidayDto> Holidays, IReadOnlyList<SetupAllowanceDto> Allowance, SetupPeopleDto People);
public record NameBody(string? Name);
public record CreateLeaveTypeBody(string? Name, string? Code, int? MaxDaysPerRequest, bool? NeedsApproval);
/// <summary>Documentation shape of PATCH /admin/leave-types/{id}: any of the three fields; nothing else is accepted.</summary>
public record PatchLeaveTypeBody(string? Name, int? MaxDaysPerRequest, bool? NeedsApproval);
public record CreateHolidayBody(string? Date, string? Name);
public record AllowanceBody(Guid? LeaveTypeId, int? Year, decimal? EntitledDays);
public record AllowanceResultDto(int Created, int Skipped);
public record SetBalanceBody(Guid? LeaveTypeId, int? Year, decimal? EntitledDays);
public record SetupBalanceDto(string LeaveType, int Year, decimal EntitledDays, decimal UsedDays, decimal PendingDays, decimal RemainingDays);

/// <summary>
/// Setup API (docs/SETUP-API.md, v0.5.0): an admin sets Atlas up without SQL. Admin only (403 for everyone else), the org always
/// comes from the caller, never from the body, and every write adds one audit row in the same transaction (one SaveChanges).
/// No schema change: only the existing tables orgs, departments, leave_types, leave_balances and holidays are used.
/// </summary>
public static class SetupEndpoints
{
    public const string Tag = "setup";
    public const int OrgNameMax = 80;
    public const int DepartmentNameMax = 60;
    public const int SlugMax = 30;
    public const int LeaveTypeNameMax = 80;
    public const int CodeMax = 20;
    public const int HolidayNameMax = 120;
    public const int MinYear = 2020;
    public const int MaxYear = 2100;
    public const decimal MaxEntitledDays = 365m;

    public static void MapSetup(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/admin").WithTags(Tag);
        g.MapGet("/setup", GetSetup).WithName("GetSetup").Produces<SetupDto>();
        g.MapPatch("/org", RenameOrg).WithName("RenameOrg").Accepts<NameBody>("application/json").Produces<OrgDto>();
        g.MapPost("/departments", CreateDepartment).WithName("CreateDepartment").Accepts<NameBody>("application/json").Produces<SetupDepartmentDto>(201);
        g.MapPatch("/departments/{id:guid}", RenameDepartment).WithName("RenameDepartment").Accepts<NameBody>("application/json").Produces<SetupDepartmentDto>();
        g.MapPost("/leave-types", CreateLeaveType).WithName("CreateLeaveType").Accepts<CreateLeaveTypeBody>("application/json").Produces<LeaveTypeDto>(201);
        g.MapPatch("/leave-types/{id:guid}", UpdateLeaveType).WithName("UpdateLeaveType").Accepts<PatchLeaveTypeBody>("application/json").Produces<LeaveTypeDto>();
        g.MapPost("/holidays", AddHoliday).WithName("AddHoliday").Accepts<CreateHolidayBody>("application/json").Produces<SetupHolidayDto>(201);
        g.MapDelete("/holidays/{date}", RemoveHoliday).WithName("RemoveHoliday").Produces(204);
        g.MapPost("/allowance", ApplyAllowance).WithName("ApplyAllowance").Accepts<AllowanceBody>("application/json").Produces<AllowanceResultDto>();
        g.MapPut("/users/{id:guid}/balances", SetUserBalance).WithName("SetUserBalance").Accepts<SetBalanceBody>("application/json").Produces<SetupBalanceDto>();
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

    private static int RequireYear(int? year, string field = "year")
    {
        if (year is null) throw ApiException.BadRequest("bad_request", $"{field} is required.", [new ErrorDetail(field, "required")]);
        if (year is < MinYear or > MaxYear)
            throw ApiException.BadRequest("bad_request", $"Year must be between {MinYear} and {MaxYear}.", [new ErrorDetail(field, "out_of_range")]);
        return year.Value;
    }

    private static decimal RequireEntitledDays(decimal? days)
    {
        if (days is null) throw ApiException.BadRequest("bad_request", "entitled_days is required.", [new ErrorDetail("entitled_days", "required")]);
        if (days < 0 || days > MaxEntitledDays || days.Value * 2 % 1 != 0)
            throw ApiException.BadRequest("bad_request", "entitled_days must be 0 to 365, in steps of 0.5.", [new ErrorDetail("entitled_days", "out_of_range")]);
        return days.Value;
    }

    private static int RequireMaxDays(int? days)
    {
        if (days is null) throw ApiException.BadRequest("bad_request", "max_days_per_request is required.", [new ErrorDetail("max_days_per_request", "required")]);
        if (days is < 1 or > 60)
            throw ApiException.BadRequest("bad_request", "max_days_per_request must be 1 to 60.", [new ErrorDetail("max_days_per_request", "out_of_range")]);
        return days.Value;
    }

    private static DateOnly RequireDate(string? value, string field)
    {
        if (!DateOnly.TryParseExact(value?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            throw ApiException.BadRequest("bad_request", $"{field} must be a date like 2026-12-25.", [new ErrorDetail(field, "invalid_date")]);
        if (d.Year is < MinYear or > MaxYear)
            throw ApiException.BadRequest("bad_request", $"Year must be between {MinYear} and {MaxYear}.", [new ErrorDetail(field, "out_of_range")]);
        return d;
    }

    private static async Task<LeaveType> LeaveTypeOfOrg(AtlasDbContext db, Guid orgId, Guid? id, CancellationToken ct)
    {
        if (id is null) throw ApiException.BadRequest("bad_request", "leave_type_id is required.", [new ErrorDetail("leave_type_id", "required")]);
        // a type of another organisation gets the same answer as an unknown one
        return await db.LeaveTypes.AsNoTracking().SingleOrDefaultAsync(t => t.Id == id && t.OrgId == orgId, ct)
               ?? throw ApiException.BadRequest("bad_request", "Unknown leave type.", [new ErrorDetail("leave_type_id", "unknown")]);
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

    private static async Task<SetupDto> GetSetup(HttpContext ctx, AtlasDbContext db, TimeProvider clock, int? year, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        var y = RequireYear(year ?? clock.GetUtcNow().Year);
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

        var types = await db.LeaveTypes.AsNoTracking().Where(t => t.OrgId == u.OrgId).OrderBy(t => t.Code)
            .Select(t => new LeaveTypeDto(t.Id, t.Code, t.Name, t.MaxDaysPerRequest, t.NeedsApproval)).ToListAsync(ct);

        var from = new DateOnly(y, 1, 1);
        var to = new DateOnly(y, 12, 31);
        var holidays = await db.Holidays.AsNoTracking().Where(h => h.OrgId == u.OrgId && h.OnDate >= from && h.OnDate <= to)
            .OrderBy(h => h.OnDate).ThenBy(h => h.Region).Select(h => new SetupHolidayDto(h.OnDate, h.Name, h.Region)).ToListAsync(ct);

        var withBalance = await db.LeaveBalances.AsNoTracking()
            .Where(b => b.OrgId == u.OrgId && b.Year == y && active.Any(x => x.Id == b.UserId))
            .GroupBy(b => b.LeaveTypeId).Select(g => new { g.Key, N = g.Count() }).ToDictionaryAsync(g => g.Key, g => g.N, ct);
        var allowance = types.Select(t =>
        {
            var n = withBalance.GetValueOrDefault(t.Id);
            return new SetupAllowanceDto(t.Id, n, Math.Max(0, activeCount - n));
        }).ToList();

        return new SetupDto(org, y, departments, types, holidays, allowance, new SetupPeopleDto(activeCount, withoutManager, withoutDepartment));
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

    // ---------- leave types ----------

    private static async Task<IResult> CreateLeaveType(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CreateLeaveTypeBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var name = RequireText(body.Name, "name", LeaveTypeNameMax);
        string code;
        if (body.Code is null)
        {
            code = Slugify(name, CodeMax);
            if (code.Length < 2)
                throw ApiException.BadRequest("bad_request", "The name needs at least two letters or digits, or send a code.", [new ErrorDetail("name", "invalid")]);
        }
        else
        {
            code = body.Code.Trim().ToLowerInvariant();
            if (code.Length is < 2 or > CodeMax || Slugify(code, CodeMax) != code)
                throw ApiException.BadRequest("bad_request", $"code must be 2 to {CodeMax} lower case letters, digits or dashes.", [new ErrorDetail("code", "invalid")]);
        }
        var maxDays = RequireMaxDays(body.MaxDaysPerRequest);
        var needsApproval = body.NeedsApproval ?? true;

        var conflict = new ApiException(409, "duplicate_leave_type", "A leave type with this code already exists.");
        if (await db.LeaveTypes.AsNoTracking().AnyAsync(t => t.OrgId == u.OrgId && t.Code == code, ct))
        {
            await AdminEndpoints.AuditRefusal(db, ctx, clock, u, "leave_type.created", "leave_type", code, conflict, ct);
            throw conflict;
        }
        var type = new LeaveType { Id = Guid.NewGuid(), OrgId = u.OrgId, Code = code, Name = name, MaxDaysPerRequest = maxDays, NeedsApproval = needsApproval };
        db.LeaveTypes.Add(type);
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "leave_type.created", "leave_type", type.Id.ToString(), null,
            new { code, name, max_days_per_request = maxDays, needs_approval = needsApproval });
        await SaveOr409(db, ctx, clock, u, "leave_type.created", "leave_type", code, conflict, ct);
        return Results.Created($"/api/v1/admin/leave-types/{type.Id}", new LeaveTypeDto(type.Id, code, name, maxDays, needsApproval));
    }

    private static async Task<LeaveTypeDto> UpdateLeaveType(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, JsonElement body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body.ValueKind != JsonValueKind.Object) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        string? name = null;
        int? maxDays = null;
        bool? needsApproval = null;
        var any = false;
        foreach (var p in body.EnumerateObject())
        {
            switch (p.Name)
            {
                case "name":
                    if (p.Value.ValueKind != JsonValueKind.String)
                        throw ApiException.BadRequest("bad_request", "name must be text.", [new ErrorDetail("name", "invalid")]);
                    name = RequireText(p.Value.GetString(), "name", LeaveTypeNameMax);
                    break;
                case "max_days_per_request":
                    if (p.Value.ValueKind != JsonValueKind.Number || !p.Value.TryGetInt32(out var n))
                        throw ApiException.BadRequest("bad_request", "max_days_per_request must be a whole number.", [new ErrorDetail("max_days_per_request", "invalid")]);
                    maxDays = RequireMaxDays(n);
                    break;
                case "needs_approval":
                    if (p.Value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                        throw ApiException.BadRequest("bad_request", "needs_approval must be true or false.", [new ErrorDetail("needs_approval", "invalid")]);
                    needsApproval = p.Value.GetBoolean();
                    break;
                default:
                    // the code stays (leave requests use it); the org comes from the caller
                    throw ApiException.BadRequest("bad_request", "Only name, max_days_per_request and needs_approval can be changed.", [new ErrorDetail(p.Name, "not_allowed")]);
            }
            any = true;
        }
        if (!any) throw ApiException.BadRequest("bad_request", "Send name, max_days_per_request or needs_approval.", [new ErrorDetail("body", "empty")]);

        var type = await db.LeaveTypes.SingleOrDefaultAsync(t => t.Id == id && t.OrgId == u.OrgId, ct) ?? throw ApiException.NotFound();
        var before = new { name = type.Name, max_days_per_request = type.MaxDaysPerRequest, needs_approval = type.NeedsApproval };
        if (name is not null) type.Name = name;
        if (maxDays is { } m) type.MaxDaysPerRequest = m;
        if (needsApproval is { } a) type.NeedsApproval = a;
        var after = new { name = type.Name, max_days_per_request = type.MaxDaysPerRequest, needs_approval = type.NeedsApproval };
        if (!before.Equals(after)) // value equality of the anonymous types (== would compare references)
        {
            AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "leave_type.updated", "leave_type", type.Id.ToString(), before, after);
            await db.SaveChangesAsync(ct);
        }
        return new LeaveTypeDto(type.Id, type.Code, type.Name, type.MaxDaysPerRequest, type.NeedsApproval);
    }

    // ---------- holidays ----------

    private static async Task<IResult> AddHoliday(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CreateHolidayBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var date = RequireDate(body.Date, "date");
        var name = RequireText(body.Name, "name", HolidayNameMax);
        var key = date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var conflict = new ApiException(409, "duplicate_holiday", "There is already a holiday on this date.");
        if (await db.Holidays.AsNoTracking().AnyAsync(h => h.OrgId == u.OrgId && h.OnDate == date, ct))
        {
            await AdminEndpoints.AuditRefusal(db, ctx, clock, u, "holiday.added", "holiday", key, conflict, ct);
            throw conflict;
        }
        var holiday = new Holiday { OrgId = u.OrgId, OnDate = date, Name = name, Region = "national" };
        db.Holidays.Add(holiday);
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "holiday.added", "holiday", key, null, new { date = key, name, region = holiday.Region });
        await SaveOr409(db, ctx, clock, u, "holiday.added", "holiday", key, conflict, ct);
        return Results.Created($"/api/v1/admin/holidays/{key}", new SetupHolidayDto(date, name, holiday.Region));
    }

    private static async Task<IResult> RemoveHoliday(HttpContext ctx, AtlasDbContext db, TimeProvider clock, string date, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        var d = RequireDate(date, "date");
        var rows = await db.Holidays.Where(h => h.OrgId == u.OrgId && h.OnDate == d).ToListAsync(ct);
        if (rows.Count == 0) throw ApiException.NotFound();
        var key = d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        db.Holidays.RemoveRange(rows);
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "holiday.removed", "holiday", key,
            rows.Select(h => new { date = key, name = h.Name, region = h.Region }).ToArray(), null);
        await db.SaveChangesAsync(ct);
        return Results.NoContent();
    }

    // ---------- yearly allowance ----------

    /// <summary>Creates a balance for every active person who has none for the type and year. An existing balance is never changed.</summary>
    private static async Task<AllowanceResultDto> ApplyAllowance(HttpContext ctx, AtlasDbContext db, TimeProvider clock, AllowanceBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var year = RequireYear(body.Year);
        var days = RequireEntitledDays(body.EntitledDays);
        var type = await LeaveTypeOfOrg(db, u.OrgId, body.LeaveTypeId, ct);

        var people = await db.Users.AsNoTracking().Where(x => x.OrgId == u.OrgId && x.Status == UserStatus.Active).Select(x => x.Id).ToListAsync(ct);
        var having = (await db.LeaveBalances.AsNoTracking().Where(b => b.OrgId == u.OrgId && b.LeaveTypeId == type.Id && b.Year == year)
            .Select(b => b.UserId).ToListAsync(ct)).ToHashSet();
        var missing = people.Where(p => !having.Contains(p)).ToList();
        foreach (var p in missing)
            db.LeaveBalances.Add(new LeaveBalance { UserId = p, LeaveTypeId = type.Id, Year = year, OrgId = u.OrgId, EntitledDays = days });
        var result = new AllowanceResultDto(missing.Count, people.Count - missing.Count);
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "allowance.applied", "leave_type", type.Id.ToString(), null,
            new { leave_type = type.Code, year, entitled_days = days, created = result.Created, skipped = result.Skipped });
        // someone else created one of these balances at the same moment: nothing was written, so the admin can simply try again
        await SaveOr409(db, ctx, clock, u, "allowance.applied", "leave_type", type.Id.ToString(),
            new ApiException(409, "conflict", "Balances changed at the same moment. Try again."), ct);
        return result;
    }

    /// <summary>Sets one person's entitlement (creating the balance when missing). Refused below used plus pending; optimistic on the row version.</summary>
    private static async Task<SetupBalanceDto> SetUserBalance(HttpContext ctx, AtlasDbContext db, TimeProvider clock, Guid id, SetBalanceBody? body, CancellationToken ct)
    {
        var u = AdminEndpoints.Admin(ctx);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");
        var year = RequireYear(body.Year);
        var days = RequireEntitledDays(body.EntitledDays);
        if (!await db.Users.AsNoTracking().AnyAsync(x => x.Id == id && x.OrgId == u.OrgId, ct)) throw ApiException.NotFound();
        var type = await LeaveTypeOfOrg(db, u.OrgId, body.LeaveTypeId, ct);

        var balance = await db.LeaveBalances.SingleOrDefaultAsync(b => b.UserId == id && b.LeaveTypeId == type.Id && b.Year == year && b.OrgId == u.OrgId, ct);
        object? before = null;
        if (balance is null)
        {
            balance = new LeaveBalance { UserId = id, LeaveTypeId = type.Id, Year = year, OrgId = u.OrgId, EntitledDays = days };
            db.LeaveBalances.Add(balance);
        }
        else
        {
            if (days < balance.UsedDays + balance.PendingDays)
            {
                var ex = new ApiException(409, "below_used",
                    $"The entitlement cannot be less than the days already used or waiting for a decision ({balance.UsedDays + balance.PendingDays}).");
                await AdminEndpoints.AuditRefusal(db, ctx, clock, u, "balance.set", "leave_balance", id.ToString(), ex, ct);
                throw ex;
            }
            before = new { entitled_days = balance.EntitledDays };
            balance.EntitledDays = days;
            balance.RowVersion++;
        }
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "balance.set", "leave_balance", id.ToString(), before,
            new { leave_type = type.Code, year, entitled_days = days });
        var stale = new ApiException(409, "stale_version", "This balance changed at the same moment. Load it again and retry.");
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            await AdminEndpoints.AuditRefusal(db, ctx, clock, u, "balance.set", "leave_balance", id.ToString(), stale, ct);
            throw stale;
        }
        catch (DbUpdateException e) when (AdminEndpoints.IsUniqueViolation(e))
        {
            await AdminEndpoints.AuditRefusal(db, ctx, clock, u, "balance.set", "leave_balance", id.ToString(), stale, ct);
            throw stale;
        }
        return new SetupBalanceDto(type.Code, year, balance.EntitledDays, balance.UsedDays, balance.PendingDays,
            balance.EntitledDays - balance.UsedDays - balance.PendingDays);
    }
}
