using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Tests;

public class AuthTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private static async Task AssertError(HttpResponseMessage r, HttpStatusCode status, string code)
    {
        Assert.Equal(status, r.StatusCode);
        var doc = JsonDocument.Parse(await r.Content.ReadAsStringAsync());
        var err = doc.RootElement.GetProperty("error");
        Assert.Equal(code, err.GetProperty("code").GetString());
        Assert.False(string.IsNullOrWhiteSpace(err.GetProperty("message").GetString()));
        Assert.Matches("^[A-Za-z0-9-]{8,64}$", err.GetProperty("request_id").GetString()!);
        Assert.Equal(err.GetProperty("request_id").GetString(), r.Headers.GetValues("X-Request-Id").Single());
    }

    private Task<HttpResponseMessage> Me(string token)
    {
        var c = f.CreateClient();
        c.DefaultRequestHeaders.Authorization = new("Bearer", token);
        return c.GetAsync("/api/v1/me");
    }

    [Fact]
    public async Task Valid_token_is_accepted()
    {
        var r = await Me(f.Keys.Token(Ids.Eva));
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
    }

    [Fact]
    public async Task No_token_is_401_with_the_standard_body() =>
        await AssertError(await f.CreateClient().GetAsync("/api/v1/me"), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Expired_token_is_401() =>
        await AssertError(await Me(f.Keys.Token(Ids.Eva, lifetime: TimeSpan.FromMinutes(-10))), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Wrong_audience_is_401() =>
        await AssertError(await Me(f.Keys.Token(Ids.Eva, audience: "somebody-else")), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    public async Task Wrong_issuer_is_401() =>
        await AssertError(await Me(f.Keys.Token(Ids.Eva, issuer: "https://evil.example/auth/v1")), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Bad_signature_is_401() =>
        await AssertError(await Me(f.Keys.Token(Ids.Eva, signWith: f.Keys.OtherRsa)), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    public async Task Unknown_key_id_with_an_unknown_key_is_401() =>
        await AssertError(await Me(f.Keys.Token(Ids.Eva, kid: "no-such-key", signWith: f.Keys.OtherRsa)), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    public async Task Symmetric_algorithm_is_refused() =>
        await AssertError(await Me(f.Keys.Hs256Token(Ids.Eva)), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    public async Task Garbage_token_is_401() =>
        await AssertError(await Me("not.a.jwt"), HttpStatusCode.Unauthorized, "unauthorized");

    [Fact]
    public async Task Valid_token_without_an_atlas_account_is_403()
    {
        var r = await Me(f.Keys.Token(Guid.NewGuid()));
        await AssertError(r, HttpStatusCode.Forbidden, "no_account");
    }

    [Fact]
    public async Task Disabled_account_is_403()
    {
        var zeno = Ids.Person("zeno");
        await f.WithDb(async db => { (await db.Users.FindAsync(zeno))!.Status = UserStatus.Disabled; await db.SaveChangesAsync(); return 0; });
        try
        {
            await AssertError(await Me(f.Keys.Token(zeno)), HttpStatusCode.Forbidden, "account_disabled");
        }
        finally
        {
            await f.WithDb(async db => { (await db.Users.FindAsync(zeno))!.Status = UserStatus.Active; await db.SaveChangesAsync(); return 0; });
        }
    }
}

public class RoleTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private static readonly Dictionary<string, object> AdminClaims = new()
    {
        ["role"] = "admin",
        ["user_role"] = "admin",
        ["app_metadata"] = new Dictionary<string, object> { ["role"] = "admin" },
    };

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Token_that_claims_admin_does_not_make_an_employee_admin()
    {
        var c = f.ClientFor(Ids.Eva, f.Keys.Token(Ids.Eva, claims: AdminClaims));
        Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync("/api/v1/audit")).StatusCode);
    }

    [Fact]
    public async Task Me_reports_the_database_role_not_the_token_role()
    {
        var c = f.ClientFor(Ids.Eva, f.Keys.Token(Ids.Eva, claims: AdminClaims));
        var me = await c.GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal("employee", me.GetProperty("role").GetString());
    }

    [Fact]
    public async Task Admin_in_the_database_can_read_the_audit_log() =>
        Assert.Equal(HttpStatusCode.OK, (await f.ClientFor(Ids.Ada).GetAsync("/api/v1/audit")).StatusCode);

    [Fact]
    public async Task Manager_cannot_read_the_audit_log() =>
        Assert.Equal(HttpStatusCode.Forbidden, (await f.ClientFor(Ids.Max).GetAsync("/api/v1/audit")).StatusCode);

    [Fact]
    public async Task Role_change_in_the_database_applies_to_the_same_token()
    {
        var c = f.ClientFor(Ids.Iris);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync("/api/v1/audit")).StatusCode);
        await f.WithDb(async db => { (await db.Users.FindAsync(Ids.Iris))!.Role = Roles.Admin; await db.SaveChangesAsync(); return 0; });
        try { Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/v1/audit")).StatusCode); }
        finally { await f.WithDb(async db => { (await db.Users.FindAsync(Ids.Iris))!.Role = Roles.Employee; await db.SaveChangesAsync(); return 0; }); }
    }

    [Fact]
    public async Task Me_has_departments_and_manager()
    {
        var me = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/me");
        Assert.Equal("eva@example.com", me.GetProperty("email").GetString());
        Assert.Equal("engineering", me.GetProperty("departments")[0].GetProperty("slug").GetString());
        Assert.Equal("Max Measure", me.GetProperty("manager").GetProperty("display_name").GetString());
    }

    [Theory]
    [InlineData("eva", "eva", true)]     // self
    [InlineData("max", "eva", true)]     // manager of a direct report
    [InlineData("max", "omar", false)]   // manager of another department
    [InlineData("eva", "max", false)]    // employee, someone else
    [InlineData("ada", "omar", true)]    // admin
    public async Task CanSeePerson_follows_the_role_rules(string viewer, string target, bool expected)
    {
        var (v, t) = await f.WithDb(async db => (await db.Users.FindAsync(Ids.Person(viewer)), await db.Users.FindAsync(Ids.Person(target))));
        var cu = new CurrentUser(v!.Id, v.OrgId, v.Role, v.Status, v.Email, v.DisplayName, v.ManagerId);
        Assert.Equal(expected, AccessRules.CanSeePerson(cu, t!.Id, t.OrgId, t.ManagerId));
    }

    [Fact]
    public void CanSeePerson_is_false_across_organisations()
    {
        var admin = new CurrentUser(Guid.NewGuid(), Guid.NewGuid(), Roles.Admin, "active", "a@example.com", "A", null);
        Assert.False(AccessRules.CanSeePerson(admin, Guid.NewGuid(), Guid.NewGuid(), null));
    }

    [Fact]
    public void RequireRole_throws_403_for_a_missing_role()
    {
        var u = new CurrentUser(Guid.NewGuid(), Guid.NewGuid(), Roles.Employee, "active", "a@example.com", "A", null);
        var ex = Assert.Throws<Atlas.Api.Http.ApiException>(() => AccessRules.RequireRole(u, Roles.Admin));
        Assert.Equal(403, ex.Status);
    }
}

public class LeaveTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    [Fact]
    public async Task Balance_is_the_callers_own()
    {
        var rows = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/leave/balance?year=2027");
        Assert.Equal(2, rows.GetArrayLength());
        var annual = rows.EnumerateArray().Single(r => r.GetProperty("leave_type").GetString() == "annual");
        Assert.Equal(25m, annual.GetProperty("entitled_days").GetDecimal());
        Assert.Equal(3m, annual.GetProperty("used_days").GetDecimal());
        Assert.Equal(0m, annual.GetProperty("pending_days").GetDecimal());
        Assert.Equal(22m, annual.GetProperty("available_days").GetDecimal());
    }

    [Fact]
    public async Task Another_persons_id_in_the_query_is_ignored()
    {
        var own = await f.ClientFor(Ids.Eva).GetStringAsync("/api/v1/leave/balance?year=2027");
        var spoof = await f.ClientFor(Ids.Eva).GetStringAsync($"/api/v1/leave/balance?year=2027&user_id={Ids.Ada}");
        Assert.Equal(own, spoof);
        var ada = await f.ClientFor(Ids.Ada).GetStringAsync("/api/v1/leave/balance?year=2027");
        Assert.NotEqual(ada, spoof); // Ada used 0.5 annual days, Eva 3
    }

    [Fact]
    public async Task Pending_days_come_from_the_seeded_pending_requests()
    {
        var rows = await f.ClientFor(Ids.Omar).GetFromJsonAsync<JsonElement>("/api/v1/leave/balance?year=2027");
        var annual = rows.EnumerateArray().Single(r => r.GetProperty("leave_type").GetString() == "annual");
        Assert.Equal(2m, annual.GetProperty("pending_days").GetDecimal());
        Assert.Equal(annual.GetProperty("entitled_days").GetDecimal() - 2m, annual.GetProperty("available_days").GetDecimal());
    }

    [Fact]
    public async Task Balance_for_a_year_without_data_is_empty()
    {
        var rows = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/leave/balance?year=2030");
        Assert.Equal(0, rows.GetArrayLength());
    }

    [Fact]
    public async Task Balance_with_a_silly_year_is_400() =>
        Assert.Equal(HttpStatusCode.BadRequest, (await f.ClientFor(Ids.Eva).GetAsync("/api/v1/leave/balance?year=1999")).StatusCode);

    [Fact]
    public async Task Leave_types_lists_annual_and_sick()
    {
        var rows = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/leave/types");
        Assert.Equal(new[] { "annual", "sick" }, rows.EnumerateArray().Select(r => r.GetProperty("code").GetString()!).ToArray());
        Assert.True(rows[0].GetProperty("needs_approval").GetBoolean());
    }

    [Fact]
    public async Task Working_days_skip_weekends_and_public_holidays()
    {
        // Tue 12 Jan to Wed 20 Jan 2027: 7 weekdays, minus Founders Day (Mon 18 Jan); 16 and 17 are the weekend.
        var r = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/leave/working-days?start_date=2027-01-12&end_date=2027-01-20");
        Assert.Equal(6, r.GetProperty("working_days").GetInt32());
        Assert.Equal("Founders Day", r.GetProperty("excluded_holidays")[0].GetProperty("name").GetString());
    }

    [Fact]
    public async Task Working_days_of_a_weekend_is_zero()
    {
        var r = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/leave/working-days?start_date=2027-01-16&end_date=2027-01-17");
        Assert.Equal(0, r.GetProperty("working_days").GetInt32());
    }

    [Theory]
    [InlineData("start_date=2027-01-20&end_date=2027-01-12")]
    [InlineData("start_date=nonsense&end_date=2027-01-12")]
    [InlineData("end_date=2027-01-12")]
    [InlineData("start_date=2027-01-01&end_date=2029-01-01")]
    public async Task Working_days_with_bad_dates_is_400(string query)
    {
        var r = await f.ClientFor(Ids.Eva).GetAsync("/api/v1/leave/working-days?" + query);
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        var err = JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("error");
        Assert.Equal("bad_dates", err.GetProperty("code").GetString());
    }

    [Fact]
    public async Task Holidays_for_a_year()
    {
        var rows = await f.ClientFor(Ids.Eva).GetFromJsonAsync<JsonElement>("/api/v1/holidays?year=2027");
        Assert.Equal(6, rows.GetArrayLength());
        Assert.Equal("2027-01-01", rows[0].GetProperty("on_date").GetString());
        Assert.Equal("national", rows[0].GetProperty("region").GetString());
    }

    [Fact]
    public async Task Holidays_need_a_token() =>
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.CreateClient().GetAsync("/api/v1/holidays?year=2027")).StatusCode);

    [Fact]
    public void Working_days_unit_weekend_only() =>
        Assert.Equal(0, WorkingDays.Count(new(2027, 1, 16), new(2027, 1, 17), new HashSet<DateOnly>()));

    [Fact]
    public void Working_days_unit_holiday_on_a_weekday() =>
        Assert.Equal(0, WorkingDays.Count(new(2027, 1, 18), new(2027, 1, 18), new HashSet<DateOnly> { new(2027, 1, 18) }));

    [Fact]
    public void Working_days_unit_full_week() =>
        Assert.Equal(5, WorkingDays.Count(new(2027, 1, 11), new(2027, 1, 17), new HashSet<DateOnly>()));

    [Fact]
    public void Working_days_unit_holiday_on_a_weekend_changes_nothing() =>
        Assert.Equal(5, WorkingDays.Count(new(2027, 1, 11), new(2027, 1, 17), new HashSet<DateOnly> { new(2027, 1, 16) }));

    [Fact]
    public void Working_days_unit_rejects_reversed_range() =>
        Assert.Throws<ArgumentException>(() => WorkingDays.Count(new(2027, 1, 2), new(2027, 1, 1), new HashSet<DateOnly>()));
}

public class PlatformTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    [Fact]
    public async Task Health_live_needs_no_token()
    {
        var r = await f.CreateClient().GetAsync("/health/live");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("ok", (await r.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("status").GetString());
    }

    [Fact]
    public async Task Health_ready_reports_the_database()
    {
        var r = await f.CreateClient().GetAsync("/health/ready");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var body = await r.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("up", body.GetProperty("db").GetString());
    }

    [Fact]
    public async Task Unknown_route_is_404_with_the_standard_body()
    {
        var r = await f.ClientFor(Ids.Eva).GetAsync("/api/v1/nothing-here");
        Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        var err = JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.GetProperty("error");
        Assert.Equal("not_found", err.GetProperty("code").GetString());
    }

    [Fact]
    public async Task A_valid_request_id_is_kept_and_a_bad_one_is_replaced()
    {
        var c = f.CreateClient();
        var good = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        good.Headers.Add("X-Request-Id", "abc12345-def");
        Assert.Equal("abc12345-def", (await c.SendAsync(good)).Headers.GetValues("X-Request-Id").Single());
        var bad = new HttpRequestMessage(HttpMethod.Get, "/health/live");
        bad.Headers.Add("X-Request-Id", "x y!");
        Assert.NotEqual("x y!", (await c.SendAsync(bad)).Headers.GetValues("X-Request-Id").Single());
    }

    [Fact]
    public async Task Api_responses_carry_security_headers()
    {
        var r = await f.ClientFor(Ids.Eva).GetAsync("/api/v1/leave/types");
        Assert.Equal("nosniff", r.Headers.GetValues("X-Content-Type-Options").Single());
        Assert.Equal("no-referrer", r.Headers.GetValues("Referrer-Policy").Single());
        Assert.Contains("no-store", r.Headers.CacheControl!.ToString());
    }

    [Fact]
    public async Task Committed_openapi_file_lists_the_same_routes_as_the_app()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json")))
            dir = Path.GetDirectoryName(dir);
        Assert.NotNull(dir);
        var committed = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var live = await f.CreateClient().GetFromJsonAsync<JsonElement>("/openapi/v1.json");
        static string[] Routes(JsonElement root) => root.GetProperty("paths").EnumerateObject()
            .SelectMany(p => p.Value.EnumerateObject().Select(m => m.Name.ToUpperInvariant() + " " + p.Name)).Order().ToArray();
        Assert.Equal(Routes(live), Routes(committed.RootElement));
    }
}

public class SeederTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    [Fact]
    public async Task Seed_loads_the_synthetic_data_from_seed_py()
    {
        var counts = await f.WithDb(async db => new[]
        {
            await db.Orgs.CountAsync(), await db.Departments.CountAsync(), await db.Users.CountAsync(),
            await db.LeaveTypes.CountAsync(), await db.LeaveBalances.CountAsync(), await db.Holidays.CountAsync(),
        });
        Assert.Equal([1, 3, 16, 2, 32, 6], counts);
    }

    [Fact]
    public async Task Seed_is_repeatable()
    {
        var before = await f.WithDb(db => db.Users.CountAsync());
        await f.WithDb(async db => { await new Seeder(db).RunAsync(); return 0; });
        Assert.Equal(before, await f.WithDb(db => db.Users.CountAsync()));
        Assert.Equal(32, await f.WithDb(db => db.LeaveBalances.CountAsync()));
    }

    [Fact]
    public async Task Seed_roles_and_managers_match_the_seed_script()
    {
        var (eva, max, ada) = await f.WithDb(async db => (await db.Users.FindAsync(Ids.Eva), await db.Users.FindAsync(Ids.Max), await db.Users.FindAsync(Ids.Ada)));
        Assert.Equal(("employee", Ids.Max), (eva!.Role, eva.ManagerId!.Value));
        Assert.Equal(("manager", (Guid?)null), (max!.Role, max.ManagerId));
        Assert.Equal("admin", ada!.Role);
    }

    [Fact]
    public void Ids_are_stable_and_distinct()
    {
        Assert.Equal(Seeder.IdFor("person", "person-eva"), Seeder.IdFor("person", "person-eva"));
        Assert.NotEqual(Seeder.IdFor("person", "person-eva"), Seeder.IdFor("person", "person-max"));
        Assert.NotEqual(Seeder.IdFor("person", "x"), Seeder.IdFor("dept", "x"));
    }

    [Fact]
    public async Task A_supplied_auth_id_replaces_the_generated_id()
    {
        var real = Guid.NewGuid();
        using var conn = new Microsoft.Data.Sqlite.SqliteConnection("DataSource=:memory:");
        conn.Open();
        var opts = new DbContextOptionsBuilder<AtlasDbContext>().UseSqlite(conn).Options;
        using var db = new AtlasDbContext(opts);
        db.Database.EnsureCreated();
        await new Seeder(db, null, new Dictionary<string, Guid> { ["eva@example.com"] = real }).RunAsync();
        Assert.NotNull(await db.Users.FindAsync(real));
        Assert.Null(await db.Users.FindAsync(Ids.Eva));
    }
}

[Collection("postgres")]
public class PostgresIntegrationTests
{
    /// <summary>Runs only when ATLAS_TEST_DB is set to a THROWAWAY database (it applies the migrations and seeds it).</summary>
    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Migrations_apply_seed_loads_and_the_audit_log_is_append_only()
    {
        var cs = Environment.GetEnvironmentVariable("ATLAS_TEST_DB")!;
        var opts = new DbContextOptionsBuilder<AtlasDbContext>().UseNpgsql(cs, npg => npg.MigrationsHistoryTable("__ef_migrations_history", AtlasDbContext.Schema)).Options;
        await using var db = new AtlasDbContext(opts);
        // fresh start so the test can run twice in a row (the history table lives in the core schema)
        await db.Database.ExecuteSqlRawAsync("DROP SCHEMA IF EXISTS core CASCADE");
        await db.Database.MigrateAsync();
        await new Seeder(db).RunAsync();
        Assert.Equal(16, await db.Users.CountAsync());

        // the AI service view exists and shows role and department ids
        var rows = await db.Database.SqlQueryRaw<int>("select count(*)::int as \"Value\" from core.v_user_access where active").ToListAsync();
        Assert.Equal(16, rows.Single());

        db.AuditLogs.Add(new AuditLog { OrgId = (await db.Orgs.FirstAsync()).Id, ActorKind = "system", Action = "test.append", EntityType = "test", EntityId = "1" });
        await db.SaveChangesAsync();
        var ex = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("update core.audit_log set action = 'x'"));
        Assert.Contains("append only", ex.ToString());
        var ex2 = await Assert.ThrowsAnyAsync<Exception>(() => db.Database.ExecuteSqlRawAsync("delete from core.audit_log"));
        Assert.Contains("append only", ex2.ToString());
    }
}
