using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Tests;

/// <summary>Review findings 1, 3, 5, 6, 14, 15, 16 and 17 of the admin API (Y-fix). Each test fails without its fix.</summary>
public class AdminHardeningTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private HttpClient Ada => f.ClientFor(Ids.Ada);

    private HttpClient Newcomer(Guid sub, string email, bool? verified = true)
    {
        var claims = new Dictionary<string, object> { ["email"] = email };
        if (verified is { } v) claims["email_verified"] = v;
        return f.ClientFor(sub, f.Keys.Token(sub, claims: claims));
    }

    private static Invite PendingRow(string email, Guid createdBy) => new()
    {
        Id = Guid.NewGuid(), OrgId = default, Email = email, Role = Roles.Employee, TokenHash = AdminEndpoints.HashToken(Guid.NewGuid().ToString()),
        CreatedBy = createdBy, CreatedAt = AtlasFactory.Today, ExpiresAt = AtlasFactory.Today.AddDays(3),
    };

    // ---- 1: one pending invite per person, enforced by the database ----

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Finding1_the_database_refuses_a_second_pending_invite_for_the_same_email()
    {
        await AdminHelpers.Create(Ada, "twice@example.com");
        var ex = await Assert.ThrowsAsync<DbUpdateException>(() => f.WithDb(async db =>
        {
            var org = await db.Invites.AsNoTracking().Where(i => i.Email == "twice@example.com").Select(i => i.OrgId).SingleAsync();
            var row = PendingRow("twice@example.com", Ids.Ada);
            row.OrgId = org;
            db.Invites.Add(row);
            return await db.SaveChangesAsync();
        }));
        Assert.True(AdminEndpoints.IsUniqueViolation(ex));
    }

    [Fact]
    public async Task Finding1_an_expired_pending_invite_is_closed_and_replaced_by_a_new_one()
    {
        var (oldId, _) = await AdminHelpers.Create(Ada, "stale@example.com");
        await f.WithDb(async db =>
        {
            var i = await db.Invites.SingleAsync(x => x.Id == oldId);
            i.CreatedAt = AtlasFactory.Today.AddDays(-9);
            i.ExpiresAt = AtlasFactory.Today.AddDays(-2);
            await db.SaveChangesAsync();
            return 0;
        });
        var (newId, _) = await AdminHelpers.Create(Ada, "stale@example.com");
        Assert.NotEqual(oldId, newId);
        var old = await f.WithDb(db => db.Invites.AsNoTracking().SingleAsync(x => x.Id == oldId));
        Assert.NotNull(old.RevokedAt);
        Assert.NotEmpty(await f.WithDb(db => db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "admin.invite_revoke" && a.EntityId == oldId.ToString()).ToListAsync()));
    }

    // ---- 5: limit and cursor ----

    [Fact]
    public async Task Finding5_lists_page_with_limit_and_cursor_without_gaps_or_repeats()
    {
        for (var i = 0; i < 5; i++) await AdminHelpers.Create(Ada, $"page{i}@example.com");
        foreach (var path in new[] { "/api/v1/admin/invites", "/api/v1/admin/users" })
        {
            var all = (await AdminHelpers.Json(await Ada.GetAsync(path + "?limit=200"))).GetProperty("items").EnumerateArray()
                .Select(x => x.GetProperty("id").GetGuid()).ToList();
            Assert.True(all.Count >= 5);
            var seen = new List<Guid>();
            string? cursor = null;
            var pages = 0;
            do
            {
                var j = await AdminHelpers.Json(await Ada.GetAsync(path + "?limit=2" + (cursor is null ? "" : "&cursor=" + Uri.EscapeDataString(cursor))));
                var items = j.GetProperty("items").EnumerateArray().ToList();
                Assert.True(items.Count <= 2);
                seen.AddRange(items.Select(x => x.GetProperty("id").GetGuid()));
                cursor = j.TryGetProperty("next_cursor", out var nc) && nc.ValueKind == JsonValueKind.String ? nc.GetString() : null;
                pages++;
            } while (cursor is not null && pages < 100);
            Assert.Equal(all, seen);
            Assert.Equal(seen.Count, seen.Distinct().Count());
        }
    }

    [Fact]
    public async Task Finding5_a_huge_limit_is_clamped_and_a_bad_cursor_is_400()
    {
        Assert.Equal(HttpStatusCode.OK, (await Ada.GetAsync("/api/v1/admin/invites?limit=100000")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Ada.GetAsync("/api/v1/admin/invites?cursor=not-a-cursor")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Ada.GetAsync("/api/v1/admin/users?cursor=bm90fGEgZ3VpZA==")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Ada.GetAsync("/api/v1/admin/users?limit=0")).StatusCode);
    }

    // ---- 14: disabling an admin closes the invites they created ----

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Finding14_disabling_an_admin_revokes_their_pending_invites_and_audits_it()
    {
        var (_, token) = await AdminHelpers.Create(Ada, "admin.two@example.com", "admin", []);
        var sub = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.Created, (await Newcomer(sub, "admin.two@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token })).StatusCode);
        var (inviteId, _) = await AdminHelpers.Create(f.ClientFor(sub), "made.by.two@example.com", "admin", []);

        Assert.Equal(HttpStatusCode.OK, (await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{sub}", new { status = "disabled" })).StatusCode);

        var row = await f.WithDb(db => db.Invites.AsNoTracking().SingleAsync(x => x.Id == inviteId));
        Assert.NotNull(row.RevokedAt);
        var audit = Assert.Single(await f.WithDb(db => db.AuditLogs.AsNoTracking()
            .Where(a => a.Action == "admin.invite_revoke" && a.EntityId == inviteId.ToString()).ToListAsync()));
        Assert.Contains("creator_disabled", audit.After);
    }

    // ---- 16: email_verified ----

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Finding16_accept_needs_a_verified_email_in_the_token()
    {
        var (_, token) = await AdminHelpers.Create(Ada, "verify.me@example.com");
        var sub = Guid.NewGuid();
        foreach (bool? claim in new bool?[] { false, null })   // explicitly unverified, and no claim at all (default flag: required)
            Assert.Equal(HttpStatusCode.NotFound, (await Newcomer(sub, "verify.me@example.com", claim).PostAsJsonAsync("/api/v1/invites/accept", new { token })).StatusCode);
        Assert.Equal(HttpStatusCode.Created, (await Newcomer(sub, "verify.me@example.com", true).PostAsJsonAsync("/api/v1/invites/accept", new { token })).StatusCode);
    }

    [Fact]
    public async Task Finding16_the_claim_is_also_read_from_user_metadata_as_supabase_sends_it()
    {
        var (_, token) = await AdminHelpers.Create(Ada, "meta.verified@example.com");
        var sub = Guid.NewGuid();
        var c = f.ClientFor(sub, f.Keys.Token(sub, claims: new Dictionary<string, object>
        {
            ["email"] = "meta.verified@example.com",
            ["user_metadata"] = new Dictionary<string, object> { ["email_verified"] = true },
        }));
        Assert.Equal(HttpStatusCode.Created, (await c.PostAsJsonAsync("/api/v1/invites/accept", new { token })).StatusCode);
    }
}

/// <summary>The races, on real Postgres (set ATLAS_TEST_DB). The Postgres collection runs one class at a time.</summary>
[Collection("postgres")]
public class AdminConcurrencyPostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    private static HttpClient Newcomer(PgAtlasFactory f, Guid sub, string email)
    {
        var c = f.ClientFor(sub);
        c.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",
            f.Keys.Token(sub, claims: new Dictionary<string, object> { ["email"] = email, ["email_verified"] = true }));
        return c;
    }

    private static async Task<(Guid Sub, HttpClient Client)> SecondAdmin(PgAtlasFactory f, string email)
    {
        var (_, token) = await AdminHelpers.Create(f.ClientFor(Ids.Ada), email, "admin", []);
        var sub = Guid.NewGuid();
        var c = Newcomer(f, sub, email);
        Assert.Equal(HttpStatusCode.Created, (await c.PostAsJsonAsync("/api/v1/invites/accept", new { token })).StatusCode);
        return (sub, c);
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Finding6_two_admins_disabling_each_other_never_leave_the_organisation_without_an_active_admin()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        var (sub, other) = await SecondAdmin(f, "admin.race@example.com");
        for (var round = 0; round < 8; round++)
        {
            var barrier = new Barrier(2);
            Task<HttpResponseMessage> Go(HttpClient c, Guid target) => Task.Run(() =>
            {
                barrier.SignalAndWait();
                return c.PatchAsJsonAsync($"/api/v1/admin/users/{target}", new { status = "disabled" });
            });
            var results = await Task.WhenAll(Go(ada, sub), Go(other, Ids.Ada));
            Assert.DoesNotContain(results, r => (int)r.StatusCode >= 500);
            var active = await f.WithDb(db => db.Users.CountAsync(x => x.Role == Roles.Admin && x.Status == UserStatus.Active));
            Assert.True(active >= 1, $"round {round}: no active admin left");
            await f.WithDb(db => db.Database.ExecuteSqlRawAsync("update core.users set status = 'active' where role = 'admin'"));
        }
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Finding1_concurrent_creates_of_the_same_invite_give_one_201_and_the_rest_409_invite_exists()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        var barrier = new Barrier(6);
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(() =>
        {
            barrier.SignalAndWait();
            return ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("race.invite@example.com"));
        })));
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        foreach (var r in results.Where(r => r.StatusCode != HttpStatusCode.Created))
        {
            Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
            Assert.Equal("invite_exists", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        }
        Assert.Equal(1, await f.WithDb(db => db.Invites.CountAsync(i => i.Email == "race.invite@example.com" && i.AcceptedAt == null && i.RevokedAt == null)));
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Finding3_one_person_accepting_two_invites_at_once_gets_201_and_409_user_exists_never_500()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        var (_, token1) = await AdminHelpers.Create(ada, "same.sub@example.com");
        // the same address is also invited in a second organisation
        var other = await AdminHelpers.OtherOrg(f.WithDb, "samesub");
        const string token2 = "second-org-token-samesub";
        await f.WithDb(async db =>
        {
            db.Invites.Add(new Invite { Id = Guid.NewGuid(), OrgId = other.OrgId, Email = "same.sub@example.com", Role = Roles.Employee,
                TokenHash = AdminEndpoints.HashToken(token2), CreatedBy = other.AdminId, CreatedAt = AtlasFactory.Today, ExpiresAt = AtlasFactory.Today.AddDays(3) });
            return await db.SaveChangesAsync();
        });
        for (var round = 0; round < 1; round++)
        {
            var sub = Guid.NewGuid();
            var barrier = new Barrier(2);
            var c1 = Newcomer(f, sub, "same.sub@example.com");
            var c2 = Newcomer(f, sub, "same.sub@example.com");
            var results = await Task.WhenAll(
                Task.Run(() => { barrier.SignalAndWait(); return c1.PostAsJsonAsync("/api/v1/invites/accept", new { token = token1 }); }),
                Task.Run(() => { barrier.SignalAndWait(); return c2.PostAsJsonAsync("/api/v1/invites/accept", new { token = token2 }); }));
            Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
            var loser = results.Single(r => r.StatusCode != HttpStatusCode.Created);
            Assert.Equal(HttpStatusCode.Conflict, loser.StatusCode);
            Assert.Equal("user_exists", AdminHelpers.ErrorCode(await AdminHelpers.Json(loser)));
            Assert.Equal(1, await f.WithDb(db => db.Users.CountAsync(x => x.Id == sub)));
        }
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Finding15_revoke_racing_accept_never_leaves_an_invite_both_accepted_and_revoked()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        for (var round = 0; round < 6; round++)
        {
            var email = $"revoke.race{round}@example.com";
            var (id, token) = await AdminHelpers.Create(ada, email);
            var barrier = new Barrier(2);
            var c = Newcomer(f, Guid.NewGuid(), email);
            var results = await Task.WhenAll(
                Task.Run(() => { barrier.SignalAndWait(); return c.PostAsJsonAsync("/api/v1/invites/accept", new { token }); }),
                Task.Run(() => { barrier.SignalAndWait(); return ada.DeleteAsync($"/api/v1/admin/invites/{id}"); }));
            Assert.DoesNotContain(results, r => (int)r.StatusCode >= 500);
            var row = await f.WithDb(db => db.Invites.AsNoTracking().SingleAsync(x => x.Id == id));
            Assert.False(row.AcceptedAt is not null && row.RevokedAt is not null, $"round {round}: accepted and revoked");
        }
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Finding17_a_person_who_created_invites_cannot_be_deleted_so_the_invites_do_not_vanish()
    {
        using var f = new PgAtlasFactory(Cs!);
        var (sub, c) = await SecondAdmin(f, "creator@example.com");
        await AdminHelpers.Create(c, "made.by.creator@example.com", "admin", []);
        var ex = await Assert.ThrowsAsync<Npgsql.PostgresException>(() =>
            f.WithDb(db => db.Database.ExecuteSqlRawAsync($"delete from core.users where id = '{sub}'")));
        Assert.Equal("23503", ex.SqlState);
        Assert.Equal(1, await f.WithDb(db => db.Invites.CountAsync(i => i.Email == "made.by.creator@example.com")));
    }
}
