using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

/// <summary>A colleague, as every signed-in person may see them. No e-mail, role or department: those stay with the admins.</summary>
/// <param name="Active">False for somebody who left: only so that old work still shows a name. Nobody can give them new work.</param>
/// <param name="ReportsToMe">True when the caller is this person's manager.</param>
public record PersonDto(Guid Id, string Name, bool Active, bool ReportsToMe);

/// <summary>The colleagues of the caller, for giving somebody a task (ADR-0081). Same company only; people who were invited and never came are left out.</summary>
public static class PeopleEndpoints
{
    public const int Max = 1000;

    public static void MapPeople(this RouteGroupBuilder api) =>
        api.MapGet("/people", List).WithName("ListPeople").WithTags("people").Produces<List<PersonDto>>();

    private static async Task<List<PersonDto>> List(HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        return await db.Users.AsNoTracking()
            .Where(x => x.OrgId == u.OrgId && x.Status != UserStatus.Invited)
            .OrderBy(x => x.Status == UserStatus.Active ? 0 : 1).ThenBy(x => x.DisplayName).ThenBy(x => x.Id)
            .Take(Max)
            .Select(x => new PersonDto(x.Id, x.DisplayName, x.Status == UserStatus.Active, x.ManagerId == u.Id))
            .ToListAsync(ct);
    }
}
