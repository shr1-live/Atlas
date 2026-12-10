using Atlas.Api.Data;
using Atlas.Api.Domain;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Tests;

/// <summary>The bootstrap-admin command: first admin only, idempotent, refuses otherwise. SQLite for the rules, Postgres for the real schema.</summary>
public class AdminBootstrapTests : IDisposable
{
    private readonly SqliteConnection _conn = new("DataSource=:memory:");
    private readonly FixedClock _clock = new(AtlasFactory.Today);
    private static readonly Guid SubA = Guid.Parse("11111111-2222-3333-4444-555555555555");

    public AdminBootstrapTests() => _conn.Open();
    public void Dispose() => _conn.Dispose();

    private AtlasDbContext Db(bool create = true)
    {
        var db = new AtlasDbContext(new DbContextOptionsBuilder<AtlasDbContext>().UseSqlite(_conn).Options);
        if (create) db.Database.EnsureCreated();
        return db;
    }

    private static string[] Cmd(params string[] a) => ["bootstrap-admin", .. a];

    [Fact]
    public void Parse_reads_the_four_options_and_rejects_unknown_ones()
    {
        var a = AdminBootstrap.Parse(Cmd("--email", "a@example.com", "--supabase-user-id", SubA.ToString(), "--name", "Ann A", "--org-name", "Acme"));
        Assert.Equal(("a@example.com", SubA.ToString(), "Ann A", "Acme", (string?)null), (a.Email, a.SupabaseUserId, a.Name, a.OrgName, a.Error));
        Assert.NotNull(AdminBootstrap.Parse(Cmd("--password", "x")).Error);
        Assert.NotNull(AdminBootstrap.Parse(Cmd("--email")).Error);
        Assert.NotNull(AdminBootstrap.Parse(Cmd("--email", "--name", "x")).Error);
    }

    [Fact]
    public async Task Creates_the_org_and_the_first_admin_on_an_empty_database()
    {
        using var db = Db();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "Owner@Example.com", "--supabase-user-id", SubA.ToString(), "--name", "Olive Owner", "--org-name", "Acme")), _clock);
        Assert.Equal(BootstrapOutcome.Created, r.Outcome);
        Assert.Equal(0, r.ExitCode);
        var u = await db.Users.SingleAsync();
        Assert.Equal((SubA, "owner@example.com", "Olive Owner", Roles.Admin, UserStatus.Active), (u.Id, u.Email, u.DisplayName, u.Role, u.Status));
        var org = await db.Orgs.SingleAsync();
        Assert.Equal(("Acme", org.Id), (org.Name, u.OrgId));
        var audit = await db.AuditLogs.SingleAsync();
        Assert.Equal(("system", "system.bootstrap_admin", SubA.ToString()), (audit.ActorKind, audit.Action, audit.EntityId));
    }

    [Fact]
    public async Task Uses_the_existing_org_and_defaults_the_name()
    {
        using var db = Db();
        db.Orgs.Add(new Org { Id = Guid.NewGuid(), Name = "Existing", CreatedAt = AtlasFactory.Today });
        await db.SaveChangesAsync();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "o@example.com", "--supabase-user-id", SubA.ToString(), "--org-name", "Ignored")), _clock);
        Assert.Equal(BootstrapOutcome.Created, r.Outcome);
        Assert.Equal(1, await db.Orgs.CountAsync());
        Assert.Equal("Existing", (await db.Orgs.SingleAsync()).Name);
        Assert.Equal("o", (await db.Users.SingleAsync()).DisplayName);
    }

    [Fact]
    public async Task Running_it_again_with_the_same_person_changes_nothing_and_succeeds()
    {
        using var db = Db();
        var args = AdminBootstrap.Parse(Cmd("--email", "o@example.com", "--supabase-user-id", SubA.ToString(), "--name", "O"));
        await AdminBootstrap.RunAsync(db, args, _clock);
        var again = await AdminBootstrap.RunAsync(db, args, _clock);
        Assert.Equal(BootstrapOutcome.AlreadyDone, again.Outcome);
        Assert.Equal(0, again.ExitCode);
        Assert.Equal((1, 1, 1), (await db.Users.CountAsync(), await db.Orgs.CountAsync(), await db.AuditLogs.CountAsync()));
    }

    [Fact]
    public async Task Refuses_when_another_admin_exists_even_a_disabled_one()
    {
        using var db = Db();
        await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "first@example.com", "--supabase-user-id", SubA.ToString())), _clock);
        (await db.Users.SingleAsync()).Status = UserStatus.Disabled;
        await db.SaveChangesAsync();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "second@example.com", "--supabase-user-id", Guid.NewGuid().ToString())), _clock);
        Assert.Equal(BootstrapOutcome.Refused, r.Outcome);
        Assert.Equal(1, r.ExitCode);
        Assert.Equal(1, await db.Users.CountAsync());
    }

    [Fact]
    public async Task Refuses_the_seeded_database_because_it_already_has_an_admin()
    {
        using var db = Db();
        await new Seeder(db).RunAsync();
        var users = await db.Users.CountAsync();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "new@example.com", "--supabase-user-id", Guid.NewGuid().ToString())), _clock);
        Assert.Equal(BootstrapOutcome.Refused, r.Outcome);
        Assert.Equal(users, await db.Users.CountAsync());
    }

    [Fact]
    public async Task Never_promotes_an_existing_non_admin()
    {
        using var db = Db();
        db.Orgs.Add(new Org { Id = Guid.NewGuid(), Name = "O", CreatedAt = AtlasFactory.Today });
        await db.SaveChangesAsync();
        db.Users.Add(new User { Id = SubA, OrgId = (await db.Orgs.SingleAsync()).Id, Email = "emp@example.com", DisplayName = "Emp", Role = Roles.Employee, CreatedAt = AtlasFactory.Today, UpdatedAt = AtlasFactory.Today });
        await db.SaveChangesAsync();
        foreach (var (email, id) in new[] { ("emp@example.com", Guid.NewGuid()), ("other@example.com", SubA) })
        {
            var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", email, "--supabase-user-id", id.ToString())), _clock);
            Assert.Equal(BootstrapOutcome.Refused, r.Outcome);
        }
        Assert.Equal(Roles.Employee, (await db.Users.SingleAsync()).Role);
    }

    [Theory]
    [InlineData("not-an-email", "11111111-2222-3333-4444-555555555555")]
    [InlineData("a@example.com", "not-a-uuid")]
    [InlineData("a@example.com", "00000000-0000-0000-0000-000000000000")]
    [InlineData("", "11111111-2222-3333-4444-555555555555")]
    public async Task Rejects_bad_input_with_exit_code_2_and_writes_nothing(string email, string id)
    {
        using var db = Db();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", email, "--supabase-user-id", id)), _clock);
        Assert.Equal((BootstrapOutcome.Invalid, 2), (r.Outcome, r.ExitCode));
        Assert.Equal((0, 0), (await db.Users.CountAsync(), await db.Orgs.CountAsync()));
    }

    [Fact]
    public async Task Rejects_names_that_are_too_long()
    {
        using var db = Db();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "a@example.com", "--supabase-user-id", SubA.ToString(), "--name", new string('n', 81))), _clock);
        Assert.Equal(BootstrapOutcome.Invalid, r.Outcome);
    }

    [Fact]
    public async Task The_message_has_no_secret_material()
    {
        using var db = Db();
        var r = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(Cmd("--email", "a@example.com", "--supabase-user-id", SubA.ToString(), "--name", "A")), _clock);
        Assert.DoesNotContain("Password", r.Message, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Host=", r.Message);
    }
}

/// <summary>On real Postgres (ATLAS_TEST_DB): the migrated schema accepts the rows, and the second run is a no-op.</summary>
[Collection("postgres")]
public class AdminBootstrapPostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Bootstrap_on_a_migrated_empty_Postgres_creates_one_admin_who_can_call_me()
    {
        using var f = new PgAtlasFactory(Cs!);
        f.CreateClient();
        var id = Guid.NewGuid();
        var clock = new FixedClock(AtlasFactory.Today);
        var result = await f.WithDb(async db =>
        {
            // empty the people tables (the factory seeds), keeping the migrated schema
            await db.Database.ExecuteSqlRawAsync("truncate table core.orgs cascade");
            var first = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(["bootstrap-admin", "--email", "pg.owner@example.com", "--supabase-user-id", id.ToString(), "--name", "Pg Owner", "--org-name", "Pg Org"]), clock);
            var again = await AdminBootstrap.RunAsync(db, AdminBootstrap.Parse(["bootstrap-admin", "--email", "pg.owner@example.com", "--supabase-user-id", id.ToString(), "--name", "Pg Owner"]), clock);
            return (first.Outcome, again.Outcome, await db.Users.CountAsync(), await db.Orgs.CountAsync());
        });
        Assert.Equal((BootstrapOutcome.Created, BootstrapOutcome.AlreadyDone, 1, 1), result);
        var me = await f.ClientFor(id).GetAsync("/api/v1/me");
        Assert.Equal(System.Net.HttpStatusCode.OK, me.StatusCode);
        Assert.Contains("\"role\":\"admin\"", await me.Content.ReadAsStringAsync());
    }
}
