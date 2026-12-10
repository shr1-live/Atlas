using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;
using User = Atlas.Api.Domain.User;

namespace Atlas.Tests;

/// <summary>
/// Setup API (docs/SETUP-API.md): admin only, org from the caller, every write audited, the allowance never changes an existing
/// balance. Also can_decide on the leave request objects. The tests share one seeded database, so each test uses its own names.
/// </summary>
public class SetupTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private HttpClient Ada => f.ClientFor(Ids.Ada);

    private Task<List<AuditLog>> Audits(string action, string? entityId = null) => f.WithDb(db =>
        db.AuditLogs.AsNoTracking().Where(a => a.Action == action && (entityId == null || a.EntityId == entityId)).ToListAsync());

    private Task<Guid> OurOrg() => f.WithDb(db => db.Users.Where(x => x.Id == Ids.Ada).Select(x => x.OrgId).SingleAsync());

    private static async Task<JsonElement> Ok(HttpResponseMessage r, HttpStatusCode expected = HttpStatusCode.OK)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(expected == r.StatusCode, $"expected {expected}, got {r.StatusCode}: {body}");
        return body.Length == 0 ? default : JsonDocument.Parse(body).RootElement.Clone();
    }

    private static async Task AssertError(HttpResponseMessage r, HttpStatusCode status, string code, string? field = null)
    {
        var body = await r.Content.ReadAsStringAsync();
        Assert.True(status == r.StatusCode, $"expected {status}, got {r.StatusCode}: {body}");
        var e = JsonDocument.Parse(body).RootElement.GetProperty("error");
        Assert.Equal(code, e.GetProperty("code").GetString());
        Assert.False(string.IsNullOrEmpty(e.GetProperty("message").GetString()));
        Assert.False(string.IsNullOrEmpty(e.GetProperty("request_id").GetString()));
        if (field is not null) Assert.Equal(field, e.GetProperty("details")[0].GetProperty("field").GetString());
    }

    private async Task<Guid> NewLeaveType(string name, int maxDays = 10)
    {
        var j = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/leave-types", new { name, max_days_per_request = maxDays, needs_approval = true }), HttpStatusCode.Created);
        return j.GetProperty("id").GetGuid();
    }

    // ---------- 401 and 403 ----------

    [Theory]
    [Trait("Category", "Threat")]
    [InlineData("employee")]
    [InlineData("manager")]
    public async Task Non_admins_get_403_on_every_setup_route_and_nothing_changes(string who)
    {
        var c = f.ClientFor(who == "employee" ? Ids.Eva : Ids.Max);
        var dept = await f.WithDb(db => db.Departments.Select(d => d.Id).FirstAsync());
        var auditBefore = await f.WithDb(db => db.AuditLogs.CountAsync());
        var orgBefore = await f.WithDb(db => db.Orgs.Select(o => o.Name).FirstAsync());
        var calls = new[]
        {
            await c.GetAsync("/api/v1/admin/setup"),
            await c.PatchAsJsonAsync("/api/v1/admin/org", new { name = "Taken Over" }),
            await c.PostAsJsonAsync("/api/v1/admin/departments", new { name = "Sneaky" }),
            await c.PatchAsJsonAsync($"/api/v1/admin/departments/{dept}", new { name = "Sneaky" }),
            await c.PostAsJsonAsync("/api/v1/admin/leave-types", new { name = "Sneaky", max_days_per_request = 5, needs_approval = false }),
            await c.PatchAsJsonAsync($"/api/v1/admin/leave-types/{L.Annual}", new { needs_approval = false }),
            await c.PostAsJsonAsync("/api/v1/admin/holidays", new { date = "2027-07-07", name = "Sneaky" }),
            await c.DeleteAsync("/api/v1/admin/holidays/2027-01-01"),
            await c.PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = L.Annual, year = 2028, entitled_days = 99 }),
            await c.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 99 }),
        };
        foreach (var r in calls) await AssertError(r, HttpStatusCode.Forbidden, "forbidden");
        Assert.Equal(auditBefore, await f.WithDb(db => db.AuditLogs.CountAsync()));
        Assert.Equal(orgBefore, await f.WithDb(db => db.Orgs.Select(o => o.Name).FirstAsync()));
        Assert.False(await f.WithDb(db => db.Departments.AnyAsync(d => d.Name == "Sneaky")));
        Assert.True(await f.WithDb(db => db.LeaveTypes.Where(t => t.Id == L.Annual).Select(t => t.NeedsApproval).SingleAsync()));
        Assert.True(await f.WithDb(db => db.Holidays.AnyAsync(h => h.OnDate == new DateOnly(2027, 1, 1))));
        Assert.Equal(25m, await f.WithDb(db => db.LeaveBalances.Where(b => b.UserId == Ids.Eva && b.LeaveTypeId == L.Annual && b.Year == 2027).Select(b => b.EntitledDays).SingleAsync()));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Setup_routes_need_a_token()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.CreateClient().GetAsync("/api/v1/admin/setup")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.CreateClient().PostAsJsonAsync("/api/v1/admin/departments", new { name = "Anon" })).StatusCode);
    }

    // ---------- read ----------

    [Fact]
    public async Task Get_setup_returns_the_org_lists_allowance_and_people_counts_for_the_year()
    {
        var j = await Ok(await Ada.GetAsync("/api/v1/admin/setup"));
        Assert.Equal(2027, j.GetProperty("year").GetInt32()); // the test clock is 2027-02-01
        Assert.Equal(await OurOrg(), j.GetProperty("org").GetProperty("id").GetGuid());
        Assert.False(string.IsNullOrEmpty(j.GetProperty("org").GetProperty("name").GetString()));

        var depts = j.GetProperty("departments").EnumerateArray().ToList();
        var eng = depts.Single(d => d.GetProperty("slug").GetString() == "engineering");
        var engPeople = await f.WithDb(db => db.UserDepartments.CountAsync(l => l.DepartmentId == eng.GetProperty("id").GetGuid()
            && db.Users.Any(x => x.Id == l.UserId && x.Status == UserStatus.Active)));
        Assert.Equal(engPeople, eng.GetProperty("people").GetInt32());
        Assert.True(engPeople > 0);

        var types = j.GetProperty("leave_types").EnumerateArray().ToList();
        var annual = types.Single(t => t.GetProperty("code").GetString() == "annual");
        Assert.Equal(L.Annual, annual.GetProperty("id").GetGuid());
        Assert.True(annual.TryGetProperty("max_days_per_request", out _));
        Assert.True(annual.TryGetProperty("needs_approval", out _));

        var holidays = j.GetProperty("holidays").EnumerateArray().ToList();
        Assert.Contains(holidays, h => h.GetProperty("date").GetString() == "2027-01-01" && h.GetProperty("region").GetString() == "national");
        Assert.All(holidays, h => Assert.StartsWith("2027-", h.GetProperty("date").GetString()));

        var org = await OurOrg();
        var active = await f.WithDb(db => db.Users.CountAsync(x => x.OrgId == org && x.Status == UserStatus.Active));
        var people = j.GetProperty("people");
        Assert.Equal(active, people.GetProperty("active").GetInt32());
        var noManager = await f.WithDb(db => db.Users.CountAsync(x => x.OrgId == org && x.Status == UserStatus.Active && x.ManagerId == null));
        Assert.Equal(noManager, people.GetProperty("without_manager").GetInt32());
        Assert.True(people.TryGetProperty("without_department", out _));

        var allowance = j.GetProperty("allowance").EnumerateArray().Single(a => a.GetProperty("leave_type_id").GetGuid() == L.Annual);
        var withBalance = await f.WithDb(db => db.LeaveBalances.CountAsync(b => b.LeaveTypeId == L.Annual && b.Year == 2027
            && db.Users.Any(x => x.Id == b.UserId && x.Status == UserStatus.Active)));
        Assert.Equal(withBalance, allowance.GetProperty("people_with_balance").GetInt32());
        Assert.Equal(active - withBalance, allowance.GetProperty("people_without_balance").GetInt32());

        // another year: no balances yet, so everybody is without one
        var y = await Ok(await Ada.GetAsync("/api/v1/admin/setup?year=2031"));
        Assert.Equal(2031, y.GetProperty("year").GetInt32());
        Assert.Empty(y.GetProperty("holidays").EnumerateArray());
        Assert.All(y.GetProperty("allowance").EnumerateArray(), a => Assert.Equal(0, a.GetProperty("people_with_balance").GetInt32()));
    }

    [Fact]
    public async Task Get_setup_refuses_a_year_out_of_range()
    {
        await AssertError(await Ada.GetAsync("/api/v1/admin/setup?year=2019"), HttpStatusCode.BadRequest, "bad_request", "year");
        await AssertError(await Ada.GetAsync("/api/v1/admin/setup?year=2101"), HttpStatusCode.BadRequest, "bad_request", "year");
        Assert.Equal(HttpStatusCode.BadRequest, (await Ada.GetAsync("/api/v1/admin/setup?year=abc")).StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Another_orgs_admin_sees_only_their_own_org()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "setup-read");
        var j = await Ok(await f.ClientFor(other.AdminId).GetAsync("/api/v1/admin/setup"));
        Assert.Equal(other.OrgId, j.GetProperty("org").GetProperty("id").GetGuid());
        Assert.Empty(j.GetProperty("departments").EnumerateArray());
        Assert.Empty(j.GetProperty("leave_types").EnumerateArray());
        Assert.Empty(j.GetProperty("holidays").EnumerateArray());
        Assert.Equal(2, j.GetProperty("people").GetProperty("active").GetInt32());

        var ours = await Ok(await Ada.GetAsync("/api/v1/admin/setup"));
        Assert.NotEqual(other.OrgId, ours.GetProperty("org").GetProperty("id").GetGuid());
    }

    // ---------- company ----------

    [Fact]
    public async Task Rename_org_changes_the_name_audits_and_validates()
    {
        var org = await OurOrg();
        var j = await Ok(await Ada.PatchAsJsonAsync("/api/v1/admin/org", new { name = "  Acme Test Ltd  " }));
        Assert.Equal("Acme Test Ltd", j.GetProperty("name").GetString());
        Assert.Equal(org, j.GetProperty("id").GetGuid());
        Assert.Equal("Acme Test Ltd", await f.WithDb(db => db.Orgs.Where(o => o.Id == org).Select(o => o.Name).SingleAsync()));
        var audit = Assert.Single(await Audits("org.renamed", org.ToString()));
        Assert.Equal(Ids.Ada, audit.ActorId);
        Assert.Contains("Acme Test Ltd", audit.After);

        await AssertError(await Ada.PatchAsJsonAsync("/api/v1/admin/org", new { name = "" }), HttpStatusCode.BadRequest, "bad_request", "name");
        await AssertError(await Ada.PatchAsJsonAsync("/api/v1/admin/org", new { name = new string('a', 81) }), HttpStatusCode.BadRequest, "bad_request", "name");
        await AssertError(await Ada.PatchAsJsonAsync("/api/v1/admin/org", new { name = "bad\u0001name" }), HttpStatusCode.BadRequest, "bad_request", "name");
        Assert.Equal(HttpStatusCode.BadRequest, (await Ada.PatchAsync("/api/v1/admin/org", new StringContent("", System.Text.Encoding.UTF8, "application/json"))).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Ada.PatchAsJsonAsync("/api/v1/admin/org", new { name = new string('a', 80) })).StatusCode);

        // the org id in a body is never read: only the caller's org changes
        var other = await AdminHelpers.OtherOrg(f.WithDb, "rename");
        Assert.Equal(HttpStatusCode.OK, (await Ada.PatchAsJsonAsync("/api/v1/admin/org", new { name = "Mine Only", id = other.OrgId, org_id = other.OrgId })).StatusCode);
        Assert.Equal("Other rename", await f.WithDb(db => db.Orgs.Where(o => o.Id == other.OrgId).Select(o => o.Name).SingleAsync()));
    }

    // ---------- departments ----------

    [Fact]
    public async Task Create_department_makes_the_slug_from_the_name_and_audits()
    {
        var j = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "  Customer Success!  " }), HttpStatusCode.Created);
        Assert.Equal("customer-success", j.GetProperty("slug").GetString());
        Assert.Equal("Customer Success!", j.GetProperty("name").GetString());
        Assert.Equal(0, j.GetProperty("people").GetInt32());
        var id = j.GetProperty("id").GetGuid();
        var row = await f.WithDb(db => db.Departments.AsNoTracking().SingleAsync(d => d.Id == id));
        Assert.Equal(await OurOrg(), row.OrgId);
        var audit = Assert.Single(await Audits("department.created", id.ToString()));
        Assert.Equal(Ids.Ada, audit.ActorId);

        var accents = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "Café R&D" }), HttpStatusCode.Created);
        Assert.Equal("cafe-r-d", accents.GetProperty("slug").GetString());
    }

    [Fact]
    public async Task A_department_whose_slug_exists_is_409_duplicate_department_and_the_refusal_is_audited()
    {
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "ENGINEERING" }), HttpStatusCode.Conflict, "duplicate_department");
        Assert.Single(await Audits("department.created_refused", "engineering"));
        Assert.Equal(1, await f.WithDb(db => db.Departments.CountAsync(d => d.Slug == "engineering" && db.Users.Any(a => a.Id == Ids.Ada && a.OrgId == d.OrgId))));

        await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "Legal Team" }), HttpStatusCode.Created);
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "legal  team" }), HttpStatusCode.Conflict, "duplicate_department");
    }

    [Fact]
    public async Task Create_department_validates_the_name()
    {
        foreach (var name in new[] { "", "   ", new string('a', 61), "!", "a", "é" })
            await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name }), HttpStatusCode.BadRequest, "bad_request", "name");
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { }), HttpStatusCode.BadRequest, "bad_request", "name");
        Assert.Equal(HttpStatusCode.BadRequest, (await Ada.PostAsync("/api/v1/admin/departments", new StringContent("", System.Text.Encoding.UTF8, "application/json"))).StatusCode);
        // 60 characters is the limit; the slug is cut to 30
        var j = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = new string('b', 60) }), HttpStatusCode.Created);
        Assert.Equal(30, j.GetProperty("slug").GetString()!.Length);
    }

    [Fact]
    public async Task Rename_department_keeps_the_slug_and_audits()
    {
        var id = (await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "Ops Old" }), HttpStatusCode.Created)).GetProperty("id").GetGuid();
        var j = await Ok(await Ada.PatchAsJsonAsync($"/api/v1/admin/departments/{id}", new { name = "Operations" }));
        Assert.Equal("Operations", j.GetProperty("name").GetString());
        Assert.Equal("ops-old", j.GetProperty("slug").GetString());
        var audit = Assert.Single(await Audits("department.renamed", id.ToString()));
        Assert.Contains("Ops Old", audit.Before);
        Assert.Contains("Operations", audit.After);

        // people are counted for an existing department
        var eng = await f.WithDb(db => db.Departments.Where(d => d.Slug == "engineering").Select(d => d.Id).FirstAsync());
        var e = await Ok(await Ada.PatchAsJsonAsync($"/api/v1/admin/departments/{eng}", new { name = "Engineering" }));
        Assert.True(e.GetProperty("people").GetInt32() > 0);

        await AssertError(await Ada.PatchAsJsonAsync($"/api/v1/admin/departments/{id}", new { name = "" }), HttpStatusCode.BadRequest, "bad_request", "name");
        await AssertError(await Ada.PatchAsJsonAsync($"/api/v1/admin/departments/{Guid.NewGuid()}", new { name = "Nope" }), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Renaming_a_department_of_another_org_is_404_and_changes_nothing()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "dept-rename");
        var deptId = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            db.Departments.Add(new Department { Id = deptId, OrgId = other.OrgId, Slug = "their-dept", Name = "Theirs" });
            return await db.SaveChangesAsync();
        });
        await AssertError(await Ada.PatchAsJsonAsync($"/api/v1/admin/departments/{deptId}", new { name = "Mine Now" }), HttpStatusCode.NotFound, "not_found");
        Assert.Equal("Theirs", await f.WithDb(db => db.Departments.Where(d => d.Id == deptId).Select(d => d.Name).SingleAsync()));
        Assert.Empty(await Audits("department.renamed", deptId.ToString()));

        // a slug that exists only in the other org is free in ours
        await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "Their Dept" }), HttpStatusCode.Created);
    }

    // ---------- leave types ----------

    [Fact]
    public async Task Create_leave_type_with_and_without_a_code_and_audits()
    {
        var j = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/leave-types",
            new { name = "Parental Leave", max_days_per_request = 40, needs_approval = false }), HttpStatusCode.Created);
        Assert.Equal("parental-leave", j.GetProperty("code").GetString());
        Assert.Equal("Parental Leave", j.GetProperty("name").GetString());
        Assert.Equal(40, j.GetProperty("max_days_per_request").GetInt32());
        Assert.False(j.GetProperty("needs_approval").GetBoolean());
        var id = j.GetProperty("id").GetGuid();
        Assert.Single(await Audits("leave_type.created", id.ToString()));
        Assert.Equal(await OurOrg(), await f.WithDb(db => db.LeaveTypes.Where(t => t.Id == id).Select(t => t.OrgId).SingleAsync()));

        var c = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/leave-types",
            new { name = "Study days", code = " STUDY ", max_days_per_request = 5, needs_approval = true }), HttpStatusCode.Created);
        Assert.Equal("study", c.GetProperty("code").GetString());

        // the new type is usable by people at once (GET /leave/types lists it)
        var listed = await Ok(await f.ClientFor(Ids.Eva).GetAsync("/api/v1/leave/types"));
        Assert.Contains(listed.EnumerateArray(), t => t.GetProperty("code").GetString() == "study");
    }

    [Fact]
    public async Task A_leave_type_whose_code_exists_is_409_duplicate_leave_type()
    {
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/leave-types", new { name = "Annual", max_days_per_request = 20, needs_approval = true }),
            HttpStatusCode.Conflict, "duplicate_leave_type");
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/leave-types", new { name = "Other name", code = "sick", max_days_per_request = 20, needs_approval = true }),
            HttpStatusCode.Conflict, "duplicate_leave_type");
        Assert.Single(await Audits("leave_type.created_refused", "annual"));
        Assert.Equal(1, await f.WithDb(db => db.LeaveTypes.CountAsync(t => t.Code == "annual")));
    }

    [Fact]
    public async Task Create_leave_type_validates_every_field()
    {
        var cases = new (object Body, string Field)[]
        {
            (new { max_days_per_request = 5, needs_approval = true }, "name"),
            (new { name = "", max_days_per_request = 5 }, "name"),
            (new { name = new string('x', 81), max_days_per_request = 5 }, "name"),
            (new { name = "!!", max_days_per_request = 5 }, "name"),
            (new { name = "Fine name", code = "a", max_days_per_request = 5 }, "code"),
            (new { name = "Fine name", code = "has space", max_days_per_request = 5 }, "code"),
            (new { name = "Fine name", code = "under_score", max_days_per_request = 5 }, "code"),
            (new { name = "Fine name", code = new string('c', 21), max_days_per_request = 5 }, "code"),
            (new { name = "Fine name" }, "max_days_per_request"),
            (new { name = "Fine name", max_days_per_request = 0 }, "max_days_per_request"),
            (new { name = "Fine name", max_days_per_request = 61 }, "max_days_per_request"),
        };
        foreach (var (body, field) in cases)
            await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/leave-types", body), HttpStatusCode.BadRequest, "bad_request", field);
        Assert.False(await f.WithDb(db => db.LeaveTypes.AnyAsync(t => t.Name == "Fine name")));
    }

    [Fact]
    public async Task Update_leave_type_changes_only_the_sent_fields_and_audits()
    {
        var id = await NewLeaveType("Volunteering", 3);
        var j = await Ok(await Ada.PatchAsJsonAsync($"/api/v1/admin/leave-types/{id}", new { max_days_per_request = 7 }));
        Assert.Equal(7, j.GetProperty("max_days_per_request").GetInt32());
        Assert.Equal("Volunteering", j.GetProperty("name").GetString());
        Assert.True(j.GetProperty("needs_approval").GetBoolean());
        Assert.Equal("volunteering", j.GetProperty("code").GetString());

        var k = await Ok(await Ada.PatchAsJsonAsync($"/api/v1/admin/leave-types/{id}", new { name = "Volunteer days", needs_approval = false }));
        Assert.Equal(("Volunteer days", false, 7), (k.GetProperty("name").GetString(), k.GetProperty("needs_approval").GetBoolean(), k.GetProperty("max_days_per_request").GetInt32()));
        Assert.Equal(2, (await Audits("leave_type.updated", id.ToString())).Count);

        // the same values again change nothing and write no row
        await Ok(await Ada.PatchAsJsonAsync($"/api/v1/admin/leave-types/{id}", new { needs_approval = false }));
        Assert.Equal(2, (await Audits("leave_type.updated", id.ToString())).Count);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Update_leave_type_refuses_other_fields_bad_values_and_other_orgs()
    {
        var id = await NewLeaveType("Jury duty", 5);
        var cases = new (object Body, string Field)[]
        {
            (new { code = "changed" }, "code"),
            (new { org_id = Guid.NewGuid() }, "org_id"),
            (new { name = "" }, "name"),
            (new { name = 5 }, "name"),
            (new { max_days_per_request = 0 }, "max_days_per_request"),
            (new { max_days_per_request = 61 }, "max_days_per_request"),
            (new { max_days_per_request = 2.5 }, "max_days_per_request"),
            (new { needs_approval = "yes" }, "needs_approval"),
            (new { }, "body"),
        };
        foreach (var (body, field) in cases)
            await AssertError(await Ada.PatchAsJsonAsync($"/api/v1/admin/leave-types/{id}", body), HttpStatusCode.BadRequest, "bad_request", field);
        Assert.Equal(HttpStatusCode.BadRequest, (await Ada.PatchAsync($"/api/v1/admin/leave-types/{id}", new StringContent("[]", System.Text.Encoding.UTF8, "application/json"))).StatusCode);
        Assert.Equal("jury-duty", await f.WithDb(db => db.LeaveTypes.Where(t => t.Id == id).Select(t => t.Code).SingleAsync()));

        var other = await AdminHelpers.OtherOrg(f.WithDb, "type-patch");
        var theirs = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            db.LeaveTypes.Add(new LeaveType { Id = theirs, OrgId = other.OrgId, Code = "annual", Name = "Their annual", MaxDaysPerRequest = 10, NeedsApproval = true });
            return await db.SaveChangesAsync();
        });
        await AssertError(await Ada.PatchAsJsonAsync($"/api/v1/admin/leave-types/{theirs}", new { needs_approval = false }), HttpStatusCode.NotFound, "not_found");
        await AssertError(await Ada.PatchAsJsonAsync($"/api/v1/admin/leave-types/{Guid.NewGuid()}", new { needs_approval = false }), HttpStatusCode.NotFound, "not_found");
        Assert.True(await f.WithDb(db => db.LeaveTypes.Where(t => t.Id == theirs).Select(t => t.NeedsApproval).SingleAsync()));
        // and the other org's admin cannot change ours
        await AssertError(await f.ClientFor(other.AdminId).PatchAsJsonAsync($"/api/v1/admin/leave-types/{id}", new { needs_approval = false }), HttpStatusCode.NotFound, "not_found");
    }

    // ---------- holidays ----------

    [Fact]
    public async Task Add_and_remove_a_holiday_with_audit()
    {
        var j = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/holidays", new { date = "2027-06-01", name = "Summer Start" }), HttpStatusCode.Created);
        Assert.Equal("2027-06-01", j.GetProperty("date").GetString());
        Assert.Equal("Summer Start", j.GetProperty("name").GetString());
        Assert.Equal("national", j.GetProperty("region").GetString());
        Assert.Single(await Audits("holiday.added", "2027-06-01"));

        // people see it in the normal holiday list and working-day count
        var listed = await Ok(await f.ClientFor(Ids.Eva).GetAsync("/api/v1/holidays?year=2027"));
        Assert.Contains(listed.EnumerateArray(), h => h.GetProperty("on_date").GetString() == "2027-06-01");

        Assert.Equal(HttpStatusCode.NoContent, (await Ada.DeleteAsync("/api/v1/admin/holidays/2027-06-01")).StatusCode);
        Assert.False(await f.WithDb(db => db.Holidays.AnyAsync(h => h.OnDate == new DateOnly(2027, 6, 1))));
        var removed = Assert.Single(await Audits("holiday.removed", "2027-06-01"));
        Assert.Contains("Summer Start", removed.Before);
        await AssertError(await Ada.DeleteAsync("/api/v1/admin/holidays/2027-06-01"), HttpStatusCode.NotFound, "not_found");
        Assert.Single(await Audits("holiday.removed", "2027-06-01"));
    }

    [Fact]
    public async Task A_second_holiday_on_the_same_date_is_409_duplicate_holiday()
    {
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/holidays", new { date = "2027-01-01", name = "Again" }), HttpStatusCode.Conflict, "duplicate_holiday");
        Assert.Equal("First Light Day", await f.WithDb(db => db.Holidays.Where(h => h.OnDate == new DateOnly(2027, 1, 1)).Select(h => h.Name).SingleAsync()));
        Assert.Single(await Audits("holiday.added_refused", "2027-01-01"));
    }

    [Fact]
    public async Task Holiday_input_is_validated()
    {
        var cases = new (object Body, string Field)[]
        {
            (new { name = "No date" }, "date"),
            (new { date = "25/12/2027", name = "Wrong format" }, "date"),
            (new { date = "2027-02-30", name = "No such day" }, "date"),
            (new { date = "2019-12-25", name = "Too early" }, "date"),
            (new { date = "2027-09-09" }, "name"),
            (new { date = "2027-09-09", name = new string('h', 121) }, "name"),
        };
        foreach (var (body, field) in cases)
            await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/holidays", body), HttpStatusCode.BadRequest, "bad_request", field);
        await AssertError(await Ada.DeleteAsync("/api/v1/admin/holidays/not-a-date"), HttpStatusCode.BadRequest, "bad_request", "date");
        Assert.False(await f.WithDb(db => db.Holidays.AnyAsync(h => h.OnDate == new DateOnly(2027, 9, 9))));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Holidays_of_another_org_cannot_be_removed_and_do_not_block_ours()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "holiday");
        await f.WithDb(async db =>
        {
            db.Holidays.Add(new Holiday { OrgId = other.OrgId, OnDate = new DateOnly(2027, 10, 10), Name = "Their Day", Region = "national" });
            return await db.SaveChangesAsync();
        });
        await AssertError(await Ada.DeleteAsync("/api/v1/admin/holidays/2027-10-10"), HttpStatusCode.NotFound, "not_found");
        Assert.True(await f.WithDb(db => db.Holidays.AnyAsync(h => h.OrgId == other.OrgId && h.OnDate == new DateOnly(2027, 10, 10))));
        // the same date is free in our org
        await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/holidays", new { date = "2027-10-10", name = "Our Day" }), HttpStatusCode.Created);
        Assert.Equal("Their Day", await f.WithDb(db => db.Holidays.Where(h => h.OrgId == other.OrgId).Select(h => h.Name).SingleAsync()));
    }

    // ---------- yearly allowance ----------

    [Fact]
    public async Task Allowance_creates_balances_only_for_active_people_without_one_and_never_changes_an_existing_balance()
    {
        var type = await NewLeaveType("Wellbeing", 5);
        var org = await OurOrg();
        // one disabled person in our org: never gets a balance
        var disabled = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            db.Users.Add(new User { Id = disabled, OrgId = org, Email = "disabled.allowance@example.com", DisplayName = "Disabled Person", Role = Roles.Employee,
                Status = UserStatus.Disabled, CreatedAt = AtlasFactory.Today, UpdatedAt = AtlasFactory.Today });
            return await db.SaveChangesAsync();
        });
        var active = await f.WithDb(db => db.Users.CountAsync(x => x.OrgId == org && x.Status == UserStatus.Active));

        // Eva already has a balance of this type: it must stay as it is
        await Ok(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}/balances", new { leave_type_id = type, year = 2027, entitled_days = 30 }));

        var j = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = type, year = 2027, entitled_days = 12.5 }));
        Assert.Equal(active - 1, j.GetProperty("created").GetInt32());
        Assert.Equal(1, j.GetProperty("skipped").GetInt32());

        var rows = await f.WithDb(db => db.LeaveBalances.AsNoTracking().Where(b => b.LeaveTypeId == type && b.Year == 2027).ToListAsync());
        Assert.Equal(active, rows.Count);
        Assert.Equal(30m, rows.Single(b => b.UserId == Ids.Eva).EntitledDays);
        Assert.All(rows.Where(b => b.UserId != Ids.Eva), b => Assert.Equal((12.5m, 0m, 0m), (b.EntitledDays, b.UsedDays, b.PendingDays)));
        Assert.All(rows, b => Assert.Equal(org, b.OrgId));
        Assert.DoesNotContain(rows, b => b.UserId == disabled);

        var audit = Assert.Single(await Audits("allowance.applied", type.ToString()));
        Assert.Equal(Ids.Ada, audit.ActorId);
        using (var after = JsonDocument.Parse(audit.After!))
        {
            Assert.Equal(active - 1, after.RootElement.GetProperty("created").GetInt32());
            Assert.Equal(1, after.RootElement.GetProperty("skipped").GetInt32());
        }

        // a second run creates nothing and changes nothing
        var again = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = type, year = 2027, entitled_days = 99 }));
        Assert.Equal((0, active), (again.GetProperty("created").GetInt32(), again.GetProperty("skipped").GetInt32()));
        Assert.Equal(30m, await f.WithDb(db => db.LeaveBalances.Where(b => b.UserId == Ids.Eva && b.LeaveTypeId == type && b.Year == 2027).Select(b => b.EntitledDays).SingleAsync()));
        Assert.Equal(0, await f.WithDb(db => db.LeaveBalances.CountAsync(b => b.LeaveTypeId == type && b.EntitledDays == 99m)));
        Assert.Equal(2, (await Audits("allowance.applied", type.ToString())).Count);

        // the seeded annual balances for 2027 exist for everybody: all skipped, Eva keeps her 25
        var seeded = await Ok(await Ada.PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = L.Annual, year = 2027, entitled_days = 1 }));
        Assert.Equal(0, seeded.GetProperty("created").GetInt32());
        Assert.Equal(25m, await f.WithDb(db => db.LeaveBalances.Where(b => b.UserId == Ids.Eva && b.LeaveTypeId == L.Annual && b.Year == 2027).Select(b => b.EntitledDays).SingleAsync()));

        // the setup overview now shows the type as fully allocated
        var setup = await Ok(await Ada.GetAsync("/api/v1/admin/setup?year=2027"));
        var row = setup.GetProperty("allowance").EnumerateArray().Single(a => a.GetProperty("leave_type_id").GetGuid() == type);
        Assert.Equal((active, 0), (row.GetProperty("people_with_balance").GetInt32(), row.GetProperty("people_without_balance").GetInt32()));
    }

    [Fact]
    public async Task Allowance_input_is_validated()
    {
        var cases = new (object Body, string Field)[]
        {
            (new { year = 2027, entitled_days = 10 }, "leave_type_id"),
            (new { leave_type_id = Guid.NewGuid(), year = 2027, entitled_days = 10 }, "leave_type_id"),
            (new { leave_type_id = L.Annual, entitled_days = 10 }, "year"),
            (new { leave_type_id = L.Annual, year = 2019, entitled_days = 10 }, "year"),
            (new { leave_type_id = L.Annual, year = 2101, entitled_days = 10 }, "year"),
            (new { leave_type_id = L.Annual, year = 2028 }, "entitled_days"),
            (new { leave_type_id = L.Annual, year = 2028, entitled_days = -1 }, "entitled_days"),
            (new { leave_type_id = L.Annual, year = 2028, entitled_days = 365.5 }, "entitled_days"),
            (new { leave_type_id = L.Annual, year = 2028, entitled_days = 10.3 }, "entitled_days"),
        };
        foreach (var (body, field) in cases)
            await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/allowance", body), HttpStatusCode.BadRequest, "bad_request", field);
        Assert.Equal(0, await f.WithDb(db => db.LeaveBalances.CountAsync(b => b.Year == 2028 && b.LeaveTypeId == L.Annual)));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Allowance_with_a_leave_type_of_another_org_is_refused_and_touches_no_one()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "allowance");
        var theirs = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            db.LeaveTypes.Add(new LeaveType { Id = theirs, OrgId = other.OrgId, Code = "annual", Name = "Theirs", MaxDaysPerRequest = 10, NeedsApproval = true });
            return await db.SaveChangesAsync();
        });
        await AssertError(await Ada.PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = theirs, year = 2027, entitled_days = 10 }),
            HttpStatusCode.BadRequest, "bad_request", "leave_type_id");
        Assert.Equal(0, await f.WithDb(db => db.LeaveBalances.CountAsync(b => b.LeaveTypeId == theirs)));

        // their admin, on their own type, gives balances only to their own two people
        var j = await Ok(await f.ClientFor(other.AdminId).PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = theirs, year = 2027, entitled_days = 10 }));
        Assert.Equal(2, j.GetProperty("created").GetInt32());
        Assert.All(await f.WithDb(db => db.LeaveBalances.AsNoTracking().Where(b => b.LeaveTypeId == theirs).ToListAsync()),
            b => Assert.Contains(b.UserId, new[] { other.AdminId, other.UserId }));
    }

    // ---------- one person's balance ----------

    [Fact]
    public async Task Set_balance_updates_or_creates_the_row_and_audits()
    {
        var before = await f.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(b => b.UserId == Ids.Iris && b.LeaveTypeId == L.Sick && b.Year == 2027));
        var j = await Ok(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Iris}/balances", new { leave_type_id = L.Sick, year = 2027, entitled_days = 12.5 }));
        Assert.Equal("sick", j.GetProperty("leave_type").GetString());
        Assert.Equal(2027, j.GetProperty("year").GetInt32());
        Assert.Equal(12.5m, j.GetProperty("entitled_days").GetDecimal());
        Assert.Equal(before.UsedDays, j.GetProperty("used_days").GetDecimal());
        Assert.Equal(before.PendingDays, j.GetProperty("pending_days").GetDecimal());
        Assert.Equal(12.5m - before.UsedDays - before.PendingDays, j.GetProperty("remaining_days").GetDecimal());
        var row = await f.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(b => b.UserId == Ids.Iris && b.LeaveTypeId == L.Sick && b.Year == 2027));
        Assert.Equal(12.5m, row.EntitledDays);
        Assert.Equal(before.RowVersion + 1, row.RowVersion);
        var audit = Assert.Single(await Audits("balance.set", Ids.Iris.ToString()));
        Assert.Contains("entitled_days", audit.Before);

        // a missing row is created
        var created = await Ok(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Iris}/balances", new { leave_type_id = L.Annual, year = 2029, entitled_days = 20 }));
        Assert.Equal((20m, 0m, 0m, 20m), (created.GetProperty("entitled_days").GetDecimal(), created.GetProperty("used_days").GetDecimal(),
            created.GetProperty("pending_days").GetDecimal(), created.GetProperty("remaining_days").GetDecimal()));
        Assert.Equal(await OurOrg(), await f.WithDb(db => db.LeaveBalances.Where(b => b.UserId == Ids.Iris && b.Year == 2029).Select(b => b.OrgId).SingleAsync()));
        Assert.Equal(2, (await Audits("balance.set", Ids.Iris.ToString())).Count);

        // Iris sees the new number in her own balance
        var mine = await Ok(await f.ClientFor(Ids.Iris).GetAsync("/api/v1/leave/balance?year=2027"));
        Assert.Equal(12.5m, mine.EnumerateArray().Single(b => b.GetProperty("leave_type").GetString() == "sick").GetProperty("entitled_days").GetDecimal());
    }

    [Fact]
    public async Task Set_balance_below_used_plus_pending_is_409_below_used()
    {
        // Wren: 4 used days on annual 2027, then a pending request of 5 more days
        await f.WithDb(async db =>
        {
            var b = await db.LeaveBalances.SingleAsync(x => x.UserId == Ids.Wren && x.LeaveTypeId == L.Annual && x.Year == 2027);
            b.UsedDays = 4m;
            b.RowVersion++;
            return await db.SaveChangesAsync();
        });
        await L.Make(f.ClientFor(Ids.Wren), 6);
        var bal = await f.WithDb(db => db.LeaveBalances.AsNoTracking().SingleAsync(x => x.UserId == Ids.Wren && x.LeaveTypeId == L.Annual && x.Year == 2027));
        Assert.Equal((4m, 5m), (bal.UsedDays, bal.PendingDays));

        await AssertError(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Wren}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 8.5 }),
            HttpStatusCode.Conflict, "below_used");
        Assert.Equal(bal.EntitledDays, await f.WithDb(db => db.LeaveBalances.Where(x => x.UserId == Ids.Wren && x.LeaveTypeId == L.Annual && x.Year == 2027).Select(x => x.EntitledDays).SingleAsync()));
        Assert.Single(await Audits("balance.set_refused", Ids.Wren.ToString()));
        Assert.Empty(await Audits("balance.set", Ids.Wren.ToString()));

        // exactly used plus pending is allowed: nothing left
        var j = await Ok(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Wren}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 9 }));
        Assert.Equal(0m, j.GetProperty("remaining_days").GetDecimal());
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Set_balance_for_a_person_of_another_org_or_an_unknown_person_is_404_and_bad_input_is_400()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "balance");
        await AssertError(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{other.UserId}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 10 }),
            HttpStatusCode.NotFound, "not_found");
        await AssertError(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Guid.NewGuid()}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 10 }),
            HttpStatusCode.NotFound, "not_found");
        Assert.Equal(0, await f.WithDb(db => db.LeaveBalances.CountAsync(b => b.UserId == other.UserId)));
        // their admin cannot set ours
        await AssertError(await f.ClientFor(other.AdminId).PutAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 99 }),
            HttpStatusCode.NotFound, "not_found");

        var cases = new (object Body, string Field)[]
        {
            (new { year = 2027, entitled_days = 10 }, "leave_type_id"),
            (new { leave_type_id = Guid.NewGuid(), year = 2027, entitled_days = 10 }, "leave_type_id"),
            (new { leave_type_id = L.Annual, entitled_days = 10 }, "year"),
            (new { leave_type_id = L.Annual, year = 1999, entitled_days = 10 }, "year"),
            (new { leave_type_id = L.Annual, year = 2027 }, "entitled_days"),
            (new { leave_type_id = L.Annual, year = 2027, entitled_days = 400 }, "entitled_days"),
            (new { leave_type_id = L.Annual, year = 2027, entitled_days = 0.25 }, "entitled_days"),
        };
        foreach (var (body, field) in cases)
            await AssertError(await Ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Theo}/balances", body), HttpStatusCode.BadRequest, "bad_request", field);
        Assert.Empty(await Audits("balance.set", Ids.Theo.ToString()));
    }

    // ---------- can_decide ----------

    private static bool CanDecideIn(JsonElement page, Guid id) =>
        page.GetProperty("items").EnumerateArray().Single(i => i.GetProperty("id").GetGuid() == id).GetProperty("can_decide").GetBoolean();

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Can_decide_is_true_only_for_the_managers_view_of_a_pending_request()
    {
        // Eva's manager is Max; the admin may not decide because Eva has a manager
        var id = await L.Make(f.ClientFor(Ids.Eva), 8);
        Assert.True((await Ok(await f.ClientFor(Ids.Max).GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
        Assert.True(CanDecideIn(await Ok(await f.ClientFor(Ids.Max).GetAsync("/api/v1/leave/requests?status=pending&limit=50")), id));
        Assert.False((await Ok(await Ada.GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
        Assert.False(CanDecideIn(await Ok(await Ada.GetAsync("/api/v1/leave/requests?status=pending&limit=50")), id));
        Assert.False((await Ok(await f.ClientFor(Ids.Eva).GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
        Assert.False(CanDecideIn(await Ok(await f.ClientFor(Ids.Eva).GetAsync("/api/v1/leave/requests?scope=mine&limit=50")), id));

        // the flag matches the approve route: the admin is refused, the manager succeeds
        Assert.Equal(HttpStatusCode.Forbidden, (await L.Approve(Ada, id)).StatusCode);
        var approved = await Ok(await L.Approve(f.ClientFor(Ids.Max), id));
        Assert.False(approved.GetProperty("can_decide").GetBoolean());
        // once decided, nobody can decide any more
        Assert.False((await Ok(await f.ClientFor(Ids.Max).GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
    }

    [Fact]
    public async Task Can_decide_is_true_for_the_admin_when_the_requester_has_no_manager()
    {
        // Max has no manager: the admin decides; Max never decides his own request
        var id = await L.Make(f.ClientFor(Ids.Max), 9);
        Assert.True((await Ok(await Ada.GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
        Assert.False((await Ok(await f.ClientFor(Ids.Max).GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
        Assert.False(CanDecideIn(await Ok(await f.ClientFor(Ids.Max).GetAsync("/api/v1/leave/requests?limit=50")), id));

        // cancelled: false for everyone
        Assert.Equal(HttpStatusCode.OK, (await L.Cancel(f.ClientFor(Ids.Max), id)).StatusCode);
        Assert.False((await Ok(await Ada.GetAsync($"/api/v1/leave/requests/{id}"))).GetProperty("can_decide").GetBoolean());
    }

    [Fact]
    public void Slugify_keeps_letters_digits_and_single_dashes()
    {
        Assert.Equal("customer-success", SetupEndpoints.Slugify("  Customer   Success!! ", 30));
        Assert.Equal("cafe-r-d", SetupEndpoints.Slugify("Café R&D", 30));
        Assert.Equal("q3-2027", SetupEndpoints.Slugify("--Q3 2027--", 30));
        Assert.Equal("", SetupEndpoints.Slugify("!!!", 30));
        Assert.Equal("abc", SetupEndpoints.Slugify("abc-def", 4));
    }

    // ---------- contract ----------

    [Fact]
    public async Task Committed_openapi_file_lists_the_setup_routes_and_can_decide()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var paths = doc.RootElement.GetProperty("paths");
        foreach (var (path, method) in new[]
        {
            ("/api/v1/admin/setup", "get"), ("/api/v1/admin/org", "patch"), ("/api/v1/admin/departments", "post"),
            ("/api/v1/admin/departments/{id}", "patch"), ("/api/v1/admin/leave-types", "post"), ("/api/v1/admin/leave-types/{id}", "patch"),
            ("/api/v1/admin/holidays", "post"), ("/api/v1/admin/holidays/{date}", "delete"), ("/api/v1/admin/allowance", "post"),
            ("/api/v1/admin/users/{id}/balances", "put"),
        })
            Assert.True(paths.GetProperty(path).TryGetProperty(method, out _), $"{method} {path}");
        var dto = doc.RootElement.GetProperty("components").GetProperty("schemas").GetProperty("LeaveRequestDto").GetProperty("properties");
        Assert.Equal("boolean", dto.GetProperty("can_decide").GetProperty("type").GetString());
    }
}

/// <summary>The setup writes on real Postgres: unique indexes, the balance check constraint, numeric(5,1) and the audit rows.</summary>
[Collection("postgres")]
public class SetupPostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Setup_writes_work_on_Postgres()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        Assert.Equal(HttpStatusCode.Created, (await ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "Pg Dept" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await ada.PostAsJsonAsync("/api/v1/admin/departments", new { name = "pg dept" })).StatusCode);
        var type = JsonDocument.Parse(await (await ada.PostAsJsonAsync("/api/v1/admin/leave-types",
            new { name = "Pg Type", max_days_per_request = 5, needs_approval = true })).Content.ReadAsStringAsync()).RootElement.GetProperty("id").GetGuid();
        var allowance = await ada.PostAsJsonAsync("/api/v1/admin/allowance", new { leave_type_id = type, year = 2027, entitled_days = 12.5 });
        Assert.Equal(HttpStatusCode.OK, allowance.StatusCode);
        Assert.Equal(16, JsonDocument.Parse(await allowance.Content.ReadAsStringAsync()).RootElement.GetProperty("created").GetInt32());
        Assert.Equal(HttpStatusCode.Conflict, (await ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await ada.PutAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}/balances", new { leave_type_id = L.Annual, year = 2027, entitled_days = 26.5 })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await ada.PostAsJsonAsync("/api/v1/admin/holidays", new { date = "2027-06-01", name = "Pg Day" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await ada.PostAsJsonAsync("/api/v1/admin/holidays", new { date = "2027-06-01", name = "Again" })).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await ada.DeleteAsync("/api/v1/admin/holidays/2027-06-01")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await ada.GetAsync("/api/v1/admin/setup")).StatusCode);
        var actions = await f.WithDb(db => db.AuditLogs.AsNoTracking().Select(a => a.Action).ToListAsync());
        foreach (var a in new[] { "department.created", "department.created_refused", "leave_type.created", "allowance.applied", "balance.set", "balance.set_refused", "holiday.added", "holiday.removed" })
            Assert.Contains(a, actions);
    }
}
