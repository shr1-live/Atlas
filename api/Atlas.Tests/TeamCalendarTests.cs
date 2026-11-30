using System.Net;
using System.Text.Json;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Tests;

/// <summary>A-035: the read-only team calendar. Own department only, approved leave only, 31 days.</summary>
public class TeamCalendarTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private async Task<Guid> Insert(Guid user, string start, string end, string status = "approved", string? reason = "private reason", string? half = null)
    {
        var id = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            var org = await db.Users.Where(x => x.Id == user).Select(x => x.OrgId).SingleAsync();
            db.LeaveRequests.Add(new LeaveRequest
            {
                Id = id, OrgId = org, UserId = user, LeaveTypeId = L.Annual, StartDate = DateOnly.Parse(start), EndDate = DateOnly.Parse(end),
                HalfDay = half, WorkingDays = 1, Reason = reason, Status = status, Source = "web", IdempotencyKey = Guid.NewGuid().ToString("N"),
                CreatedAt = AtlasFactory.Today, UpdatedAt = AtlasFactory.Today,
            });
            await db.SaveChangesAsync();
            return 0;
        });
        return id;
    }

    private async Task<JsonElement> Calendar(Guid viewer, string query = "?from=2027-06-01")
    {
        var r = await f.ClientFor(viewer).GetAsync("/api/v1/team/calendar" + query);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return await L.Json(r);
    }

    private static string[] Names(JsonElement c) => c.GetProperty("entries").EnumerateArray().Select(e => e.GetProperty("display_name").GetString()!).ToArray();

    [Fact]
    public async Task Shows_approved_leave_of_the_own_department_with_a_31_day_window()
    {
        await Insert(Ids.Victor, "2027-06-07", "2027-06-08");
        var c = await Calendar(Ids.Eva);
        Assert.Equal("2027-06-01", c.GetProperty("from").GetString());
        Assert.Equal("2027-07-01", c.GetProperty("to").GetString());
        Assert.Equal(["engineering"], c.GetProperty("departments").EnumerateArray().Select(d => d.GetProperty("slug").GetString()).ToArray());
        var e = c.GetProperty("entries").EnumerateArray().Single(x => x.GetProperty("display_name").GetString() == "Victor Vale");
        Assert.Equal("Away", e.GetProperty("label").GetString());
        Assert.False(e.GetProperty("is_me").GetBoolean());
        Assert.Equal("2027-06-07", e.GetProperty("start_date").GetString());
    }

    [Fact]
    public async Task Never_reveals_the_leave_type_or_a_user_id_and_marks_only_the_caller_as_me()
    {
        await Insert(Ids.Victor, "2027-03-08", "2027-03-09");
        await Insert(Ids.Eva, "2027-03-10", "2027-03-11");
        var r = await f.ClientFor(Ids.Eva).GetAsync("/api/v1/team/calendar?from=2027-03-01");
        var text = await r.Content.ReadAsStringAsync();
        Assert.DoesNotContain("leave_type", text);
        Assert.DoesNotContain("user_id", text);
        Assert.DoesNotContain("annual", text);
        Assert.DoesNotContain(Ids.Victor.ToString(), text);
        Assert.DoesNotContain(Ids.Eva.ToString(), text);
        var entries = (await L.Json(r)).GetProperty("entries").EnumerateArray().ToList();
        Assert.Equal(["Victor Vale:False", "Eva Example:True"], entries.Select(e => e.GetProperty("display_name").GetString() + ":" + e.GetProperty("is_me").GetBoolean()).ToArray());
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Never_shows_another_department_in_either_direction()
    {
        await Insert(Ids.Omar, "2027-08-02", "2027-08-03");   // sales
        await Insert(Ids.Eva, "2027-08-04", "2027-08-05");    // engineering
        var eng = Names(await Calendar(Ids.Max, "?from=2027-08-01"));
        var sales = Names(await Calendar(Ids.Priya, "?from=2027-08-01"));
        Assert.Contains("Eva Example", eng);
        Assert.DoesNotContain("Omar Orchard", eng);
        Assert.Contains("Omar Orchard", sales);
        Assert.DoesNotContain("Eva Example", sales);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Admin_and_manager_see_only_their_own_department_too()
    {
        await Insert(Ids.Omar, "2027-09-02", "2027-09-03");   // sales
        await Insert(Ids.Theo, "2027-09-06", "2027-09-07");   // hr
        var admin = Names(await Calendar(Ids.Ada, "?from=2027-09-01"));   // ada is in hr
        Assert.Contains("Theo Thistle", admin);
        Assert.DoesNotContain("Omar Orchard", admin);
        var engManager = Names(await Calendar(Ids.Max, "?from=2027-09-01"));
        Assert.DoesNotContain("Omar Orchard", engManager);
        Assert.DoesNotContain("Theo Thistle", engManager);
    }

    [Theory]
    [InlineData("pending")]
    [InlineData("rejected")]
    [InlineData("cancelled")]
    public async Task Only_approved_leave_is_shown(string status)
    {
        await Insert(Ids.Victor, "2027-10-04", "2027-10-05", status);
        Assert.DoesNotContain("Victor Vale", Names(await Calendar(Ids.Eva, "?from=2027-10-01")));
    }

    [Fact]
    public async Task Window_edges_include_overlap_and_exclude_outside()
    {
        await Insert(Ids.Victor, "2027-11-29", "2027-12-01");  // starts before, overlaps the first day
        await Insert(Ids.Eva, "2027-12-02", "2027-12-02");     // first day + 1: inside
        await Insert(Ids.Max, "2027-12-31", "2028-01-02");     // last day of window is 2027-12-31 (from 12-01 + 30)
        await Insert(Ids.Victor, "2028-01-03", "2028-01-04");  // outside
        var c = await Calendar(Ids.Eva, "?from=2027-12-01");
        Assert.Equal("2027-12-31", c.GetProperty("to").GetString());
        Assert.Equal(3, c.GetProperty("entries").GetArrayLength());
    }

    [Fact]
    public async Task Entries_never_carry_the_reason_or_the_approver()
    {
        await Insert(Ids.Victor, "2027-05-04", "2027-05-05", reason: "secret medical note");
        var r = await f.ClientFor(Ids.Eva).GetAsync("/api/v1/team/calendar?from=2027-05-01");
        var text = await r.Content.ReadAsStringAsync();
        Assert.DoesNotContain("secret medical note", text);
        Assert.DoesNotContain("reason", text);
        Assert.DoesNotContain("approver", text);
        Assert.DoesNotContain("decision", text);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task A_department_or_user_query_value_changes_nothing()
    {
        await Insert(Ids.Omar, "2027-04-05", "2027-04-06");
        var sales = Seeder.IdFor("dept", "dept-sales");
        var c = await Calendar(Ids.Eva, $"?from=2027-04-01&department={sales}&department_id={sales}&user_id={Ids.Omar}");
        Assert.DoesNotContain("Omar Orchard", Names(c));
    }

    [Fact]
    public async Task A_person_without_a_department_gets_an_empty_calendar()
    {
        await f.WithDb(async db =>
        {
            db.UserDepartments.RemoveRange(db.UserDepartments.Where(x => x.UserId == Ids.Zeno));
            await db.SaveChangesAsync();
            return 0;
        });
        var c = await Calendar(Ids.Zeno);
        Assert.Equal(0, c.GetProperty("entries").GetArrayLength());
        Assert.Equal(0, c.GetProperty("departments").GetArrayLength());
    }

    [Theory]
    [InlineData("?from=tomorrow")]
    [InlineData("?from=2027-13-01")]
    [InlineData("?from=2027-1-1")]
    [InlineData("?from=9999-12-15")]
    [InlineData("?from=0001-01-01")]
    [InlineData("?from=2025-12-31")]   // more than 1 year before the API clock (2027-02-01 is today)
    [InlineData("?from=2029-02-02")]   // more than 2 years after
    public async Task A_bad_from_date_is_400(string q) =>
        await L.AssertError(await f.ClientFor(Ids.Eva).GetAsync("/api/v1/team/calendar" + q), HttpStatusCode.BadRequest, "bad_dates");

    [Theory]
    [InlineData("?from=2026-02-01")]
    [InlineData("?from=2029-02-01")]
    public async Task The_from_range_edges_are_allowed(string q) => await Calendar(Ids.Eva, q);

    [Fact]
    public async Task Default_window_starts_today_on_the_api_clock()
    {
        var c = await Calendar(Ids.Eva, "");
        Assert.Equal("2027-02-01", c.GetProperty("from").GetString());
        Assert.Equal("2027-03-03", c.GetProperty("to").GetString());
    }

    [Fact]
    public async Task No_token_is_401() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.CreateClient().GetAsync("/api/v1/team/calendar")).StatusCode);

    [Fact]
    public async Task The_route_is_a_read_only_get()
    {
        var c = f.ClientFor(Ids.Eva);
        Assert.Equal(HttpStatusCode.MethodNotAllowed, (await c.PostAsync("/api/v1/team/calendar", null)).StatusCode);
    }
}
