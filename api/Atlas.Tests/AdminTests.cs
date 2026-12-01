using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;
using User = Atlas.Api.Domain.User;

namespace Atlas.Tests;

/// <summary>Helpers shared by the SQLite and the Postgres admin tests.</summary>
public static class AdminHelpers
{
    public static Dictionary<string, object?> Invite(string email, string role = "employee", string[]? departments = null, Guid? manager = null, int? days = null) =>
        new() { ["email"] = email, ["role"] = role, ["departments"] = departments ?? ["engineering"], ["manager_id"] = manager, ["expires_in_days"] = days };

    public static async Task<JsonElement> Json(HttpResponseMessage r) => JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement.Clone();

    public static string ErrorCode(JsonElement j) => j.GetProperty("error").GetProperty("code").GetString()!;

    public static async Task<(Guid Id, string Token)> Create(HttpClient admin, string email, string role = "employee", string[]? departments = null)
    {
        var r = await admin.PostAsJsonAsync("/api/v1/admin/invites", Invite(email, role, departments));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var j = await Json(r);
        return (j.GetProperty("id").GetGuid(), j.GetProperty("token").GetString()!);
    }

    /// <summary>A second organisation with its own department and one active admin.</summary>
    public static async Task<(Guid OrgId, Guid AdminId, Guid UserId, Guid InviteId)> OtherOrg(Func<Func<AtlasDbContext, Task<int>>, Task<int>> with, string tag)
    {
        var org = Guid.NewGuid(); var admin = Guid.NewGuid(); var user = Guid.NewGuid(); var inv = Guid.NewGuid();
        await with(async db =>
        {
            var now = AtlasFactory.Today;
            db.Orgs.Add(new Org { Id = org, Name = "Other " + tag, CreatedAt = now });
            await db.SaveChangesAsync();
            db.Users.Add(new User { Id = admin, OrgId = org, Email = $"admin-{tag}@other.example.com", DisplayName = "Other Admin", Role = Roles.Admin, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now });
            db.Users.Add(new User { Id = user, OrgId = org, Email = $"user-{tag}@other.example.com", DisplayName = "Other User", Role = Roles.Employee, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now });
            await db.SaveChangesAsync();
            db.Invites.Add(new Invite { Id = inv, OrgId = org, Email = $"new-{tag}@other.example.com", Role = Roles.Employee, TokenHash = AdminEndpoints.HashToken("other-" + tag), CreatedBy = admin, CreatedAt = now, ExpiresAt = now.AddDays(3) });
            await db.SaveChangesAsync();
            return 0;
        });
        return (org, admin, user, inv);
    }
}

/// <summary>A-05x (Week 5 D2): the admin API. Admin only, org scoped, token shown once, every action audited.</summary>
public class AdminTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private HttpClient Ada => f.ClientFor(Ids.Ada);

    private Task<List<AuditLog>> Audits(string actionPrefix, string? entityId = null) => f.WithDb(db =>
        db.AuditLogs.AsNoTracking().Where(a => a.Action.StartsWith(actionPrefix) && (entityId == null || a.EntityId == entityId)).ToListAsync());

    // ---------- 403 for everyone who is not an admin ----------

    [Theory]
    [Trait("Category", "Threat")]
    [InlineData("employee")]
    [InlineData("manager")]
    public async Task Non_admins_get_403_on_every_admin_route(string who)
    {
        var c = f.ClientFor(who == "employee" ? Ids.Eva : Ids.Max);
        var id = Guid.NewGuid();
        var auditBefore = (await Audits("")).Count;
        var calls = new[]
        {
            await c.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("x1@example.com")),
            await c.GetAsync("/api/v1/admin/invites"),
            await c.DeleteAsync($"/api/v1/admin/invites/{id}"),
            await c.GetAsync("/api/v1/admin/users"),
            await c.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}", new { status = "disabled" }),
        };
        foreach (var r in calls)
        {
            Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
            Assert.Equal("forbidden", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        }
        Assert.Equal(auditBefore, (await Audits("")).Count);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Admin_routes_need_a_token()
    {
        var r = await f.CreateClient().GetAsync("/api/v1/admin/users");
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
    }

    // ---------- create and the one-time token ----------

    [Fact]
    public async Task Create_returns_the_token_once_stores_only_its_hash_and_audits()
    {
        var r = await Ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("Mia.New@Example.com", "manager", ["engineering", "sales"], Ids.Max, 3));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        var token = j.GetProperty("token").GetString()!;
        Assert.True(token.Length >= 40);
        Assert.Equal("mia.new@example.com", j.GetProperty("email").GetString());
        Assert.Equal("pending", j.GetProperty("status").GetString());
        Assert.Equal(["engineering", "sales"], j.GetProperty("departments").EnumerateArray().Select(d => d.GetProperty("slug").GetString()).ToArray());
        Assert.Equal(AtlasFactory.Today.AddDays(3), j.GetProperty("expires_at").GetDateTimeOffset());
        var id = j.GetProperty("id").GetGuid();

        var row = await f.WithDb(db => db.Invites.AsNoTracking().SingleAsync(i => i.Id == id));
        Assert.Equal(AdminEndpoints.HashToken(token), row.TokenHash);
        Assert.NotEqual(token, row.TokenHash);
        Assert.Equal(64, row.TokenHash.Length);
        Assert.Equal(Ids.Ada, row.CreatedBy);

        var audit = Assert.Single(await Audits("admin.invite_create", id.ToString()));
        Assert.Equal(Ids.Ada, audit.ActorId);
        Assert.DoesNotContain(token, audit.After ?? "");
        Assert.DoesNotContain(row.TokenHash, audit.After ?? "");
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task The_token_is_never_returned_again_by_list_or_by_the_audit_route()
    {
        var (id, token) = await AdminHelpers.Create(Ada, "once@example.com");
        var hash = AdminEndpoints.HashToken(token);

        var list = await Ada.GetAsync("/api/v1/admin/invites");
        var text = await list.Content.ReadAsStringAsync();
        Assert.Contains(id.ToString(), text);
        Assert.DoesNotContain(token, text);
        Assert.DoesNotContain(hash, text);
        Assert.DoesNotContain("token", text);
        foreach (var inv in JsonDocument.Parse(text).RootElement.GetProperty("items").EnumerateArray())
            Assert.False(inv.TryGetProperty("token", out _) || inv.TryGetProperty("token_hash", out _));

        var audit = await (await Ada.GetAsync("/api/v1/audit?entity_type=invite")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(token, audit);
        Assert.DoesNotContain(hash, audit);

        var users = await (await Ada.GetAsync("/api/v1/admin/users")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(token, users);
    }

    [Fact]
    public async Task Two_invites_get_different_tokens()
    {
        var a = await AdminHelpers.Create(Ada, "twin-a@example.com");
        var b = await AdminHelpers.Create(Ada, "twin-b@example.com");
        Assert.NotEqual(a.Token, b.Token);
    }

    [Fact]
    public async Task Bad_input_is_400_with_the_standard_body()
    {
        var cases = new (Dictionary<string, object?> Body, string Field)[]
        {
            (AdminHelpers.Invite(""), "email"),
            (AdminHelpers.Invite("not-an-email"), "email"),
            (AdminHelpers.Invite(new string('a', 250) + "@example.com"), "email"),
            (AdminHelpers.Invite("b1@example.com", "owner"), "role"),
            (AdminHelpers.Invite("b2@example.com", "", ["engineering"]), "role"),
            (AdminHelpers.Invite("b3@example.com", "employee", []), "departments"),
            (AdminHelpers.Invite("b4@example.com", "employee", ["no-such-dept"]), "departments"),
            (AdminHelpers.Invite("b5@example.com", "employee", [" "]), "departments"),
            (AdminHelpers.Invite("b6@example.com", "employee", null, null, 0), "expires_in_days"),
            (AdminHelpers.Invite("b7@example.com", "employee", null, null, 31), "expires_in_days"),
            (AdminHelpers.Invite("b8@example.com", "employee", null, Ids.Eva), "manager_id"),
            (AdminHelpers.Invite("b9@example.com", "employee", null, Guid.NewGuid()), "manager_id"),
        };
        foreach (var (body, field) in cases)
        {
            var r = await Ada.PostAsJsonAsync("/api/v1/admin/invites", body);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
            var e = (await AdminHelpers.Json(r)).GetProperty("error");
            Assert.Equal("bad_request", e.GetProperty("code").GetString());
            Assert.False(string.IsNullOrEmpty(e.GetProperty("request_id").GetString()));
            Assert.Equal(field, e.GetProperty("details")[0].GetProperty("field").GetString());
        }
        var empty = await Ada.PostAsync("/api/v1/admin/invites", new StringContent("", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, empty.StatusCode);
    }

    [Fact]
    public async Task An_admin_invite_may_have_no_department_and_a_department_of_another_org_is_unknown()
    {
        var ok = await Ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("noadmindept@example.com", "admin", []));
        Assert.Equal(HttpStatusCode.Created, ok.StatusCode);
        var other = await AdminHelpers.OtherOrg(f.WithDb, "dept");
        await f.WithDb(async db =>
        {
            db.Departments.Add(new Department { Id = Guid.NewGuid(), OrgId = other.OrgId, Slug = "secret-ops", Name = "Secret" });
            await db.SaveChangesAsync();
            return 0;
        });
        var r = await Ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("xdept@example.com", "employee", ["secret-ops"]));
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
    }

    [Fact]
    public async Task A_second_pending_invite_or_an_existing_person_is_409()
    {
        await AdminHelpers.Create(Ada, "dup@example.com");
        var again = await Ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("DUP@example.com"));
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Equal("invite_exists", AdminHelpers.ErrorCode(await AdminHelpers.Json(again)));

        var email = await f.WithDb(db => db.Users.Where(x => x.Id == Ids.Eva).Select(x => x.Email).SingleAsync());
        var exists = await Ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite(email));
        Assert.Equal(HttpStatusCode.Conflict, exists.StatusCode);
        Assert.Equal("user_exists", AdminHelpers.ErrorCode(await AdminHelpers.Json(exists)));
    }

    // ---------- list and revoke ----------

    [Fact]
    [Trait("Category", "Threat")]
    public async Task List_shows_only_the_callers_org()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "list");
        var (mine, _) = await AdminHelpers.Create(Ada, "mine-list@example.com");
        var j = await AdminHelpers.Json(await Ada.GetAsync("/api/v1/admin/invites"));
        var ids = j.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(mine, ids);
        Assert.DoesNotContain(other.InviteId, ids);

        var users = await (await Ada.GetAsync("/api/v1/admin/users")).Content.ReadAsStringAsync();
        Assert.DoesNotContain(other.UserId.ToString(), users);
        Assert.DoesNotContain(other.AdminId.ToString(), users);
    }

    [Fact]
    public async Task Revoke_marks_the_invite_audits_and_is_repeatable()
    {
        var (id, token) = await AdminHelpers.Create(Ada, "revoke-me@example.com");
        Assert.Equal(HttpStatusCode.NoContent, (await Ada.DeleteAsync($"/api/v1/admin/invites/{id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await Ada.DeleteAsync($"/api/v1/admin/invites/{id}")).StatusCode);
        Assert.Single(await Audits("admin.invite_revoke", id.ToString()));
        var inv = (await AdminHelpers.Json(await Ada.GetAsync("/api/v1/admin/invites"))).GetProperty("items").EnumerateArray()
            .Single(i => i.GetProperty("id").GetGuid() == id);
        Assert.Equal("revoked", inv.GetProperty("status").GetString());

        // a revoked invite can be replaced by a new one for the same email, and the old token no longer works
        await AdminHelpers.Create(Ada, "revoke-me@example.com");
        var accept = await f.ClientFor(Guid.NewGuid(), f.Keys.Token(Guid.NewGuid(), claims: new Dictionary<string, object> { ["email"] = "revoke-me@example.com", ["email_verified"] = true }))
            .PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.NotFound, accept.StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Revoking_an_invite_of_another_org_or_an_unknown_one_is_404_and_changes_nothing()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "revoke");
        Assert.Equal(HttpStatusCode.NotFound, (await Ada.DeleteAsync($"/api/v1/admin/invites/{other.InviteId}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Ada.DeleteAsync($"/api/v1/admin/invites/{Guid.NewGuid()}")).StatusCode);
        var row = await f.WithDb(db => db.Invites.AsNoTracking().SingleAsync(i => i.Id == other.InviteId));
        Assert.Null(row.RevokedAt);
        Assert.Empty(await Audits("admin.invite_revoke", other.InviteId.ToString()));
    }

    // ---------- accept ----------

    private HttpClient NewcomerClient(Guid sub, string email) =>
        f.ClientFor(sub, f.Keys.Token(sub, claims: new Dictionary<string, object> { ["email"] = email, ["email_verified"] = true }));

    [Fact]
    public async Task Accept_creates_the_person_with_role_and_departments_from_the_invite_and_works_once()
    {
        var r0 = await Ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("newbie@example.com", "manager", ["sales"], Ids.Ada));
        var token = (await AdminHelpers.Json(r0)).GetProperty("token").GetString()!;
        var sub = Guid.NewGuid();
        var c = NewcomerClient(sub, "Newbie@Example.com");

        // before accepting there is no account
        Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync("/api/v1/me")).StatusCode);

        // a role in the body is ignored: the role comes from the invite
        var r = await c.PostAsJsonAsync("/api/v1/invites/accept", new { token, display_name = "Nia Newbie", role = "admin" });
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var me = await AdminHelpers.Json(r);
        Assert.Equal("manager", me.GetProperty("role").GetString());
        Assert.Equal("Nia Newbie", me.GetProperty("display_name").GetString());
        Assert.Equal(["sales"], me.GetProperty("departments").EnumerateArray().Select(d => d.GetProperty("slug").GetString()).ToArray());

        var me2 = await AdminHelpers.Json(await c.GetAsync("/api/v1/me"));
        Assert.Equal("manager", me2.GetProperty("role").GetString());
        Assert.Equal(Ids.Ada, me2.GetProperty("manager").GetProperty("id").GetGuid());

        var listed = (await AdminHelpers.Json(await Ada.GetAsync("/api/v1/admin/invites"))).GetProperty("items").EnumerateArray()
            .Single(i => i.GetProperty("email").GetString() == "newbie@example.com");
        Assert.Equal("accepted", listed.GetProperty("status").GetString());
        var audit = Assert.Single(await Audits("invite.accept"), a => a.ActorId == sub);
        Assert.DoesNotContain(token, audit.After ?? "");

        // the token is single use
        var again = await NewcomerClient(Guid.NewGuid(), "newbie@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
        // an accepted invite cannot be revoked
        var id = listed.GetProperty("id").GetGuid();
        var rev = await Ada.DeleteAsync($"/api/v1/admin/invites/{id}");
        Assert.Equal(HttpStatusCode.Conflict, rev.StatusCode);
        Assert.Single(await Audits("admin.invite_revoke_refused", id.ToString()));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Accept_refuses_a_wrong_token_a_wrong_email_a_missing_email_and_an_expired_invite_with_the_same_404()
    {
        var (id, token) = await AdminHelpers.Create(Ada, "careful@example.com");
        var sub = Guid.NewGuid();
        var bad = new[]
        {
            await NewcomerClient(sub, "careful@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token = "not-the-token" }),
            await NewcomerClient(sub, "someone.else@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token }),
            await f.ClientFor(sub).PostAsJsonAsync("/api/v1/invites/accept", new { token }), // no email claim
        };
        foreach (var r in bad) Assert.Equal(HttpStatusCode.NotFound, r.StatusCode);
        Assert.Null(await f.WithDb(db => db.Users.AsNoTracking().Where(x => x.Id == sub).Select(x => (Guid?)x.Id).SingleOrDefaultAsync()));

        await f.WithDb(async db =>
        {
            var i = await db.Invites.SingleAsync(x => x.Id == id);
            i.CreatedAt = AtlasFactory.Today.AddDays(-8);
            i.ExpiresAt = AtlasFactory.Today.AddMinutes(-1);
            await db.SaveChangesAsync();
            return 0;
        });
        var expired = await NewcomerClient(sub, "careful@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.NotFound, expired.StatusCode);
        Assert.Equal("expired", (await AdminHelpers.Json(await Ada.GetAsync("/api/v1/admin/invites"))).GetProperty("items").EnumerateArray()
            .Single(i => i.GetProperty("id").GetGuid() == id).GetProperty("status").GetString());

        var noToken = await NewcomerClient(sub, "careful@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { });
        Assert.Equal(HttpStatusCode.BadRequest, noToken.StatusCode);
        var noAuth = await f.CreateClient().PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.Unauthorized, noAuth.StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Accept_never_overwrites_an_existing_account()
    {
        var (_, token) = await AdminHelpers.Create(Ada, "takeover@example.com");
        // an existing person (Eva) signs in with a token whose email claim matches the invite: refused, role unchanged
        var r = await NewcomerClient(Ids.Eva, "takeover@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal(Roles.Employee, await f.WithDb(db => db.Users.Where(x => x.Id == Ids.Eva).Select(x => x.Role).SingleAsync()));
    }

    // ---------- users ----------

    [Fact]
    public async Task User_list_shows_role_departments_and_status()
    {
        var j = await AdminHelpers.Json(await Ada.GetAsync("/api/v1/admin/users"));
        var items = j.GetProperty("items").EnumerateArray().ToList();
        Assert.True(items.Count >= 16);
        var eva = items.Single(i => i.GetProperty("id").GetGuid() == Ids.Eva);
        Assert.Equal("employee", eva.GetProperty("role").GetString());
        Assert.Equal("active", eva.GetProperty("status").GetString());
        Assert.Equal("engineering", eva.GetProperty("departments")[0].GetProperty("slug").GetString());
        Assert.Equal("admin", items.Single(i => i.GetProperty("id").GetGuid() == Ids.Ada).GetProperty("role").GetString());
    }

    [Fact]
    public async Task Disable_and_enable_work_block_the_person_and_are_audited()
    {
        var p = await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Zeno}", new { status = "disabled" });
        Assert.Equal(HttpStatusCode.OK, p.StatusCode);
        Assert.Equal("disabled", (await AdminHelpers.Json(p)).GetProperty("status").GetString());
        var blocked = await f.ClientFor(Ids.Zeno).GetAsync("/api/v1/me");
        Assert.Equal(HttpStatusCode.Forbidden, blocked.StatusCode);
        Assert.Equal("account_disabled", AdminHelpers.ErrorCode(await AdminHelpers.Json(blocked)));

        // same status again changes nothing and writes no second row
        Assert.Equal(HttpStatusCode.OK, (await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Zeno}", new { status = "disabled" })).StatusCode);
        Assert.Single(await Audits("admin.user_disable", Ids.Zeno.ToString()));

        var e = await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Zeno}", new { status = "active" });
        Assert.Equal("active", (await AdminHelpers.Json(e)).GetProperty("status").GetString());
        Assert.Equal(HttpStatusCode.OK, (await f.ClientFor(Ids.Zeno).GetAsync("/api/v1/me")).StatusCode);
        var enable = Assert.Single(await Audits("admin.user_enable", Ids.Zeno.ToString()));
        Assert.Equal(Ids.Ada, enable.ActorId);
        Assert.Contains("disabled", enable.Before);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task An_admin_cannot_disable_themselves_and_the_refusal_is_audited()
    {
        var r = await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Ada}", new { status = "disabled" });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("cannot_disable_self", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        Assert.Equal("active", await f.WithDb(db => db.Users.Where(x => x.Id == Ids.Ada).Select(x => x.Status).SingleAsync()));
        Assert.NotEmpty(await Audits("admin.user_disable_refused", Ids.Ada.ToString()));
        Assert.Equal(HttpStatusCode.OK, (await Ada.GetAsync("/api/v1/me")).StatusCode);

        // a second admin does not change that: still refused for each of them
        var (_, token) = await AdminHelpers.Create(Ada, "second.admin@example.com", "admin", []);
        var sub = Guid.NewGuid();
        var accept = await NewcomerClient(sub, "second.admin@example.com").PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.Created, accept.StatusCode);
        var self = await f.ClientFor(sub).PatchAsJsonAsync($"/api/v1/admin/users/{sub}", new { status = "disabled" });
        Assert.Equal(HttpStatusCode.Conflict, self.StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Only_status_can_change_and_bad_status_values_are_400()
    {
        foreach (var body in new object[]
        {
            new { status = "disabled", role = "admin" },
            new { role = "admin" },
            new { department_ids = new[] { Guid.NewGuid() } },
            new { status = "deleted" },
            new { status = "invited" },
            new { },
        })
        {
            var r = await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}", body);
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        }
        var notObject = await Ada.PatchAsync($"/api/v1/admin/users/{Ids.Eva}", new StringContent("[]", System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.BadRequest, notObject.StatusCode);
        var eva = await f.WithDb(db => db.Users.AsNoTracking().SingleAsync(x => x.Id == Ids.Eva));
        Assert.Equal((Roles.Employee, UserStatus.Active), (eva.Role, eva.Status));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task A_person_of_another_org_or_an_unknown_id_is_404_and_stays_unchanged()
    {
        var other = await AdminHelpers.OtherOrg(f.WithDb, "patch");
        Assert.Equal(HttpStatusCode.NotFound, (await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{other.UserId}", new { status = "disabled" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{other.AdminId}", new { status = "disabled" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{Guid.NewGuid()}", new { status = "disabled" })).StatusCode);
        Assert.Equal(2, await f.WithDb(db => db.Users.CountAsync(x => x.OrgId == other.OrgId && x.Status == UserStatus.Active)));
        // the other org's admin cannot touch our people either
        var theirs = f.ClientFor(other.AdminId);
        Assert.Equal(HttpStatusCode.NotFound, (await theirs.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Eva}", new { status = "disabled" })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await theirs.DeleteAsync($"/api/v1/admin/invites/{Guid.NewGuid()}")).StatusCode);
        Assert.Equal("active", await f.WithDb(db => db.Users.Where(x => x.Id == Ids.Eva).Select(x => x.Status).SingleAsync()));
    }

    [Fact]
    public async Task A_person_who_has_not_accepted_cannot_be_enabled()
    {
        var id = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            var org = await db.Users.Where(x => x.Id == Ids.Ada).Select(x => x.OrgId).SingleAsync();
            db.Users.Add(new User { Id = id, OrgId = org, Email = "pending.person@example.com", DisplayName = "Pending Person", Role = Roles.Employee, Status = UserStatus.Invited, CreatedAt = AtlasFactory.Today, UpdatedAt = AtlasFactory.Today });
            await db.SaveChangesAsync();
            return 0;
        });
        var r = await Ada.PatchAsJsonAsync($"/api/v1/admin/users/{id}", new { status = "active" });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("not_accepted", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
    }

    [Fact]
    public async Task Committed_openapi_file_describes_the_admin_routes()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var paths = doc.RootElement.GetProperty("paths");
        Assert.True(paths.GetProperty("/api/v1/admin/invites").TryGetProperty("post", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/invites").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/invites/{id}").TryGetProperty("delete", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/users").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/admin/users/{id}").TryGetProperty("patch", out _));
        Assert.True(paths.GetProperty("/api/v1/invites/accept").TryGetProperty("post", out _));
    }
}

/// <summary>The same flow on real Postgres: the migration, the grants (the AI role has none), and the one-time token.</summary>
[Collection("postgres")]
public class AdminPostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task The_AI_role_has_no_access_to_the_invite_tables_and_atlas_core_has_the_expected_rights()
    {
        using var f = new PgAtlasFactory(Cs!);
        f.CreateClient();
        await f.WithDb(async db =>
        {
            foreach (var t in new[] { "invites", "invite_departments" })
            {
                foreach (var priv in new[] { "SELECT", "INSERT", "UPDATE", "DELETE", "REFERENCES", "TRIGGER", "TRUNCATE" })
                {
                    var ai = await db.Database.SqlQueryRaw<bool>($"select has_table_privilege('atlas_ai', 'core.{t}', '{priv}') as \"Value\"").SingleAsync();
                    Assert.False(ai, $"atlas_ai must not have {priv} on {t}");
                }
                foreach (var priv in new[] { "SELECT", "INSERT", "UPDATE", "DELETE" })
                    Assert.True(await db.Database.SqlQueryRaw<bool>($"select has_table_privilege('atlas_core', 'core.{t}', '{priv}') as \"Value\"").SingleAsync());
                Assert.True(await db.Database.SqlQueryRaw<bool>($"select relrowsecurity as \"Value\" from pg_class where oid = 'core.{t}'::regclass").SingleAsync());
            }
            // the view for the AI service is unchanged: no invite data in it
            var cols = await db.Database.SqlQueryRaw<string>("select column_name as \"Value\" from information_schema.columns where table_schema='core' and table_name='v_user_access'").ToListAsync();
            Assert.DoesNotContain(cols, c => c.Contains("invite") || c.Contains("token"));
            return 0;
        });
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Create_list_accept_disable_and_revoke_work_on_Postgres_and_only_the_hash_is_stored()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        var r = await ada.PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("pg.newbie@example.com", "employee", ["engineering"]));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        var token = j.GetProperty("token").GetString()!;
        var id = j.GetProperty("id").GetGuid();

        var stored = await f.WithDb(db => db.Database.SqlQueryRaw<string>($"select token_hash as \"Value\" from core.invites where id = '{id}'").SingleAsync());
        Assert.Equal(AdminEndpoints.HashToken(token), stored);
        Assert.DoesNotContain(token, await (await ada.GetAsync("/api/v1/admin/invites")).Content.ReadAsStringAsync());

        var sub = Guid.NewGuid();
        var c = f.ClientFor(sub);
        c.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",
            f.Keys.Token(sub, claims: new Dictionary<string, object> { ["email"] = "pg.newbie@example.com", ["email_verified"] = true }));
        var acc = await c.PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.Created, acc.StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await c.PostAsJsonAsync("/api/v1/invites/accept", new { token })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await c.GetAsync("/api/v1/me")).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await ada.PatchAsJsonAsync($"/api/v1/admin/users/{sub}", new { status = "disabled" })).StatusCode);
        Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync("/api/v1/me")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await ada.PatchAsJsonAsync($"/api/v1/admin/users/{Ids.Ada}", new { status = "disabled" })).StatusCode);

        var (id2, _) = await AdminHelpers.Create(ada, "pg.revoked@example.com");
        Assert.Equal(HttpStatusCode.NoContent, (await ada.DeleteAsync($"/api/v1/admin/invites/{id2}")).StatusCode);
        var actions = await f.WithDb(db => db.AuditLogs.AsNoTracking().Select(a => a.Action).ToListAsync());
        Assert.Contains("admin.invite_create", actions);
        Assert.Contains("invite.accept", actions);
        Assert.Contains("admin.user_disable", actions);
        Assert.Contains("admin.user_disable_refused", actions);
        Assert.Contains("admin.invite_revoke", actions);
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Concurrent_accepts_of_one_token_create_exactly_one_person()
    {
        using var f = new PgAtlasFactory(Cs!);
        var ada = f.ClientFor(Ids.Ada);
        var (_, token) = await AdminHelpers.Create(ada, "race@example.com");
        var tasks = Enumerable.Range(0, 4).Select(_ =>
        {
            var sub = Guid.NewGuid();
            var c = f.ClientFor(sub);
            c.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",
                f.Keys.Token(sub, claims: new Dictionary<string, object> { ["email"] = "race@example.com", ["email_verified"] = true }));
            return c.PostAsJsonAsync("/api/v1/invites/accept", new { token });
        }).ToArray();
        var results = await Task.WhenAll(tasks);
        Assert.Equal(1, results.Count(r => r.StatusCode == HttpStatusCode.Created));
        Assert.Equal(1, await f.WithDb(db => db.Users.CountAsync(x => x.Email == "race@example.com")));
    }
}
