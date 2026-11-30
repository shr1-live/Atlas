using System.Globalization;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

public record TeamLeaveEntryDto(string DisplayName, string Label, bool IsMe, DateOnly StartDate, DateOnly EndDate, string? HalfDay, decimal WorkingDays);
public record TeamCalendarDto(DateOnly From, DateOnly To, IReadOnlyList<DepartmentDto> Departments, IReadOnlyList<TeamLeaveEntryDto> Entries);

/// <summary>
/// Read-only team calendar (A-035, ADR-0037, ADR-0004): approved leave of people who share a department with the caller,
/// 31 days. The departments come from the database; no query value can pick another department or person.
/// </summary>
public static class TeamCalendarEndpoints
{
    public const int WindowDays = 31;

    /// <summary>Colleagues see only this generic label, never the leave type (privacy decision, review W4).</summary>
    public const string AwayLabel = "Away";

    public static void MapTeamCalendar(this RouteGroupBuilder api) =>
        api.MapGet("/team/calendar", Get).WithName("GetTeamCalendar").WithTags("team").Produces<TeamCalendarDto>();

    private static async Task<TeamCalendarDto> Get(HttpContext ctx, AtlasDbContext db, TimeProvider clock, string? from, CancellationToken ct)
    {
        var u = ctx.User();
        DateOnly start;
        if (string.IsNullOrWhiteSpace(from)) start = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        else if (!DateOnly.TryParseExact(from, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out start))
            throw ApiException.BadRequest("bad_dates", "from must be a date like 2027-01-12.", [new ErrorDetail("from", "invalid_date")]);
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        if (start < today.AddYears(-1) || start > today.AddYears(2))
            throw ApiException.BadRequest("bad_dates", "from must be within one year before and two years after today.", [new ErrorDetail("from", "out_of_range")]);
        var end = start.AddDays(WindowDays - 1);

        var departments = await (from ud in db.UserDepartments
                                 join d in db.Departments on ud.DepartmentId equals d.Id
                                 where ud.UserId == u.Id && d.OrgId == u.OrgId
                                 orderby d.Slug
                                 select new DepartmentDto(d.Id, d.Slug, d.Name)).AsNoTracking().ToListAsync(ct);
        var deptIds = departments.Select(d => d.Id).ToList();

        var rows = deptIds.Count == 0 ? [] : await (
            from r in db.LeaveRequests
            join p in db.Users on r.UserId equals p.Id
            where r.OrgId == u.OrgId && p.OrgId == u.OrgId && p.Status != UserStatus.Disabled
                  && r.Status == LeaveStatus.Approved && r.StartDate <= end && r.EndDate >= start
                  && db.UserDepartments.Any(ud => ud.UserId == p.Id && deptIds.Contains(ud.DepartmentId))
            select new { r.UserId, p.DisplayName, r.StartDate, r.EndDate, r.HalfDay, r.WorkingDays, r.Id })
            .AsNoTracking().ToListAsync(ct);

        var entries = rows.OrderBy(r => r.StartDate).ThenBy(r => r.DisplayName, StringComparer.Ordinal).ThenBy(r => r.Id)
            .Select(r => new TeamLeaveEntryDto(r.DisplayName, AwayLabel, r.UserId == u.Id, r.StartDate, r.EndDate, r.HalfDay, r.WorkingDays)).ToList();
        return new TeamCalendarDto(start, end, departments, entries);
    }
}
