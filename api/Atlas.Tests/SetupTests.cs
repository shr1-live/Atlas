using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;
using User = Atlas.Api.Domain.User;

namespace Atlas.Tests;

/// <summary>
/// Setup API (docs/SETUP-API.md): admin only, org from the caller, every write audited. The tests share one seeded database, so each test uses its own names.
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
        };
        foreach (var r in calls) await AssertError(r, HttpStatusCode.Forbidden, "forbidden");
        Assert.Equal(auditBefore, await f.WithDb(db => db.AuditLogs.CountAsync()));
        Assert.Equal(orgBefore, await f.WithDb(db => db.Orgs.Select(o => o.Name).FirstAsync()));
        Assert.False(await f.WithDb(db => db.Departments.AnyAsync(d => d.Name == "Sneaky")));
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
    public async Task Get_setup_returns_the_org_departments_and_people_counts()
    {
        var j = await Ok(await Ada.GetAsync("/api/v1/admin/setup"));
        Assert.Equal(await OurOrg(), j.GetProperty("org").GetProperty("id").GetGuid());
        Assert.False(string.IsNullOrEmpty(j.GetProperty("org").GetProperty("name").GetString()));

        var depts = j.GetProperty("departments").EnumerateArray().ToList();
        var eng = depts.Single(d => d.GetProperty("slug").GetString() == "engineering");
        var engPeople = await f.WithDb(db => db.UserDepartments.CountAsync(l => l.DepartmentId == eng.GetProperty("id").GetGuid()
            && db.Users.Any(x => x.Id == l.UserId && x.Status == UserStatus.Active)));
        Assert.Equal(engPeople, eng.GetProperty("people").GetInt32());
        Assert.True(engPeople > 0);

        var org = await OurOrg();
        var active = await f.WithDb(db => db.Users.CountAsync(x => x.OrgId == org && x.Status == UserStatus.Active));
        var people = j.GetProperty("people");
        Assert.Equal(active, people.GetProperty("active").GetInt32());
        var noManager = await f.WithDb(db => db.Users.CountAsync(x => x.OrgId == org && x.Status == UserStatus.Active && x.ManagerId == null));
        Assert.Equal(noManager, people.GetProperty("without_manager").GetInt32());
        Assert.True(people.TryGetProperty("without_department", out _));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Another_orgs_admin_sees_only_their_own_org()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "setup-read");
        var j = await Ok(await f.ClientFor(other.AdminId).GetAsync("/api/v1/admin/setup"));
        Assert.Equal(other.OrgId, j.GetProperty("org").GetProperty("id").GetGuid());
        Assert.Empty(j.GetProperty("departments").EnumerateArray());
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

    // ---------- holidays ----------

    // ---------- one person's balance ----------

    // ---------- can_decide ----------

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
    public async Task Committed_openapi_file_lists_the_setup_routes_and_no_leave_routes()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var paths = doc.RootElement.GetProperty("paths");
        foreach (var (path, method) in new[]
        {
            ("/api/v1/admin/setup", "get"), ("/api/v1/admin/org", "patch"), ("/api/v1/admin/departments", "post"),
            ("/api/v1/admin/departments/{id}", "patch"),
        })
            Assert.True(paths.GetProperty(path).TryGetProperty(method, out _), $"{method} {path}");
        Assert.False(paths.EnumerateObject().Any(p => p.Name.Contains("leave") || p.Name.Contains("holiday") || p.Name.Contains("allowance")));
    }
}

/// <summary>The setup writes on real Postgres: the unique index and the audit rows.</summary>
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
        Assert.Equal(HttpStatusCode.OK, (await ada.GetAsync("/api/v1/admin/setup")).StatusCode);
        var actions = await f.WithDb(db => db.AuditLogs.AsNoTracking().Select(a => a.Action).ToListAsync());
        foreach (var a in new[] { "department.created", "department.created_refused" })
            Assert.Contains(a, actions);
    }
}
