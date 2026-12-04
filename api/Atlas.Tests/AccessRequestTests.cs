using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using User = Atlas.Api.Domain.User;

namespace Atlas.Tests;

/// <summary>R-ACCESS: the public "Request access" form. It stores a request and never creates an account (ADR-0075, refines D-096).</summary>
public class AccessRequestTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private const string Url = "/api/v1/access-requests";
    private HttpClient Ada => f.ClientFor(Ids.Ada);

    private static object Body(string email, string? name = "New Person", string? department = null, string? reason = null) =>
        new Dictionary<string, object?> { ["email"] = email, ["full_name"] = name, ["department"] = department, ["reason"] = reason };

    private static Task<HttpResponseMessage> Post(HttpClient c, object body) => c.PostAsJsonAsync(Url, body);

    private Task<List<AccessRequest>> Rows() => f.WithDb(db => db.AccessRequests.AsNoTracking().ToListAsync());

    private Task<Guid> DefaultOrg() => f.WithDb(db => db.Orgs.Where(o => o.Name == "Example Ltd").Select(o => o.Id).SingleAsync());

    private static async Task<(HttpStatusCode, string)> Reply(HttpResponseMessage r) => (r.StatusCode, await r.Content.ReadAsStringAsync());

    // ---------- the anonymous form ----------

    [Fact]
    public async Task Anonymous_request_is_accepted_stored_pending_with_the_email_lowercased()
    {
        var r = await Post(f.CreateClient(), Body("  Fresh.Person@Example.com ", "Fresh Person", "Engineering", "I joined the platform team."));
        Assert.Equal(HttpStatusCode.Accepted, r.StatusCode);
        Assert.Equal("received", (await AdminHelpers.Json(r)).GetProperty("status").GetString());
        var row = (await Rows()).Single(x => x.Email == "fresh.person@example.com");
        Assert.Equal("pending", row.Status);
        Assert.Equal("Fresh Person", row.FullName);
        Assert.Equal("Engineering", row.Department);
        Assert.Equal("I joined the platform team.", row.Reason);
        Assert.Equal(await DefaultOrg(), row.OrgId);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task The_reply_is_identical_for_a_new_email_a_duplicate_a_known_user_and_a_pending_invite()
    {
        var adaEmail = await f.WithDb(db => db.Users.Where(u => u.Id == Ids.Ada).Select(u => u.Email).SingleAsync());
        await AdminHelpers.Create(Ada, "has.invite@example.com");
        var c = f.CreateClient();
        var replies = new List<(HttpStatusCode, string)>();
        foreach (var email in new[] { "same.reply.new@example.com", "same.reply.new@example.com", "SAME.REPLY.NEW@example.com", adaEmail, adaEmail.ToUpperInvariant(), "has.invite@example.com" })
            replies.Add(await Reply(await Post(c, Body(email))));
        Assert.All(replies, x => Assert.Equal(replies[0], x));
        Assert.Equal(HttpStatusCode.Accepted, replies[0].Item1);
        var rows = await Rows();
        Assert.Single(rows, x => x.Email == "same.reply.new@example.com");
        Assert.DoesNotContain(rows, x => x.Email == adaEmail.ToLowerInvariant());
        Assert.DoesNotContain(rows, x => x.Email == "has.invite@example.com");
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task A_request_never_creates_a_user_an_invite_or_a_role_even_when_the_body_asks_for_one()
    {
        var (users, invites) = await f.WithDb(async db => (await db.Users.CountAsync(), await db.Invites.CountAsync()));
        var body = new Dictionary<string, object?>
        {
            ["email"] = "sneaky@example.com", ["full_name"] = "Sneaky", ["role"] = "admin", ["status"] = "active",
            ["org_id"] = Guid.NewGuid(), ["departments"] = new[] { "engineering" }, ["manager_id"] = Ids.Ada,
        };
        Assert.Equal(HttpStatusCode.Accepted, (await Post(f.CreateClient(), body)).StatusCode);
        Assert.Equal((users, invites), await f.WithDb(async db => (await db.Users.CountAsync(), await db.Invites.CountAsync())));
        Assert.DoesNotContain(await f.WithDb(db => db.Users.Select(u => u.Email).ToListAsync()), e => e == "sneaky@example.com");
        // the stored row sits in the one default org, not the org the caller named
        var row = (await Rows()).Single(x => x.Email == "sneaky@example.com");
        Assert.Equal(await DefaultOrg(), row.OrgId);
        // a sign-in token for that address still has no Atlas account
        var sub = Guid.NewGuid();
        var c = f.ClientFor(sub, f.Keys.Token(sub, claims: new Dictionary<string, object> { ["email"] = "sneaky@example.com", ["email_verified"] = true }));
        Assert.Equal(HttpStatusCode.Forbidden, (await c.GetAsync("/api/v1/me")).StatusCode);
    }

    [Theory]
    [Trait("Category", "Threat")]
    [InlineData("'; DROP TABLE core.users;--")]
    [InlineData("<script>alert(1)</script>")]
    [InlineData("\" OR 1=1 --")]
    [InlineData("{{7*7}} ${jndi:ldap://x} ../../etc/passwd")]
    public async Task Injection_strings_are_stored_inert_and_returned_as_plain_data(string text)
    {
        var email = $"inj{Math.Abs(text.Length * 31 + text[0])}@example.com";
        var usersBefore = await f.WithDb(db => db.Users.CountAsync());
        Assert.Equal(HttpStatusCode.Accepted, (await Post(f.CreateClient(), Body(email, text, text, text))).StatusCode);
        Assert.Equal(usersBefore, await f.WithDb(db => db.Users.CountAsync()));
        var list = await AdminHelpers.Json(await Ada.GetAsync(Url + "?limit=200"));
        var item = list.GetProperty("items").EnumerateArray().Single(i => i.GetProperty("email").GetString() == email);
        Assert.Equal(text, item.GetProperty("full_name").GetString());
        Assert.Equal(text, item.GetProperty("department").GetString());
        Assert.Equal(text, item.GetProperty("reason").GetString());
    }

    [Theory]
    [InlineData(null, "Name")]
    [InlineData("", "Name")]
    [InlineData("not-an-email", "Name")]
    [InlineData("two@@example.com", "Name")]
    [InlineData("a b@example.com", "Name")]
    [InlineData("ok@example.com", null)]
    [InlineData("ok@example.com", "  ")]
    public async Task Missing_or_malformed_fields_are_400_and_store_nothing(string? email, string? name)
    {
        var before = (await Rows()).Count;
        var r = await Post(f.CreateClient(), new Dictionary<string, object?> { ["email"] = email, ["full_name"] = name });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("bad_request", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        Assert.Equal(before, (await Rows()).Count);
    }

    [Fact]
    public async Task Length_caps_and_control_characters_are_refused()
    {
        var c = f.CreateClient();
        var longEmail = new string('a', 250) + "@x.co"; // 255 characters
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(c, Body(longEmail))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(c, Body("cap1@example.com", new string('n', 81)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(c, Body("cap2@example.com", "N", new string('d', 81)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(c, Body("cap3@example.com", "N", null, new string('r', 501)))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(c, Body("cap4@example.com", "Bad\u0000Name"))).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await Post(c, Body("cap5@example.com", "N", "Dep\u0007"))).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await Post(c, Body("cap6@example.com", new string('n', 80), new string('d', 80), new string('r', 500)))).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await Post(c, Body("cap7@example.com", "N", null, "line one\nline two"))).StatusCode);
    }

    [Fact]
    public async Task Invalid_json_and_a_missing_body_are_400()
    {
        var c = f.CreateClient();
        foreach (var text in new[] { "{not json", "", "[1,2]", "{\"email\":5,\"full_name\":{}}" })
        {
            var r = await c.PostAsync(Url, new StringContent(text, Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        }
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task A_body_over_8_KB_is_413_with_and_without_a_content_length()
    {
        var c = f.CreateClient();
        var big = JsonSerializer.Serialize(new { email = "big@example.com", full_name = "Big", reason = new string('x', 9000) });
        var r = await c.PostAsync(Url, new StringContent(big, Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
        Assert.Equal("too_large", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        var chunked = new HttpRequestMessage(HttpMethod.Post, Url) { Content = new NoLengthContent(big) };
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, (await c.SendAsync(chunked)).StatusCode);
        Assert.DoesNotContain(await Rows(), x => x.Email == "big@example.com");
    }

    /// <summary>Content with no known length, so it goes out chunked.</summary>
    private sealed class NoLengthContent : HttpContent
    {
        private readonly byte[] _bytes;
        public NoLengthContent(string text)
        {
            _bytes = Encoding.UTF8.GetBytes(text);
            Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        }
        protected override Task SerializeToStreamAsync(Stream stream, TransportContext? context) => stream.WriteAsync(_bytes).AsTask();
        protected override bool TryComputeLength(out long length) { length = 0; return false; }
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task The_form_has_its_own_per_address_throttle_429_with_retry_after()
    {
        using var host = f.WithWebHostBuilder(b => b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["Limits:AccessRequestsPerMinute"] = "3" })));
        var c = host.CreateClient();
        for (var i = 0; i < 3; i++) Assert.Equal(HttpStatusCode.Accepted, (await Post(c, Body($"flood{i}@example.com"))).StatusCode);
        var r = await Post(c, Body("flood3@example.com"));
        Assert.Equal(HttpStatusCode.TooManyRequests, r.StatusCode);
        Assert.Equal("rate_limited", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        Assert.InRange(int.Parse(r.Headers.GetValues("Retry-After").Single()), 1, 60);
        Assert.DoesNotContain(await Rows(), x => x.Email == "flood3@example.com");
        // the throttle does not touch other routes
        Assert.Equal(HttpStatusCode.OK, (await host.CreateClient().GetAsync("/health/live")).StatusCode);
    }

    // ---------- admin only ----------

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Anonymous_callers_get_401_on_list_approve_and_reject()
    {
        var c = f.CreateClient();
        var id = Guid.NewGuid();
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.GetAsync(Url)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsJsonAsync($"{Url}/{id}/approve", new { role = "admin", departments = new[] { "engineering" } })).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await c.PostAsync($"{Url}/{id}/reject", null)).StatusCode);
    }

    [Theory]
    [Trait("Category", "Threat")]
    [InlineData("employee")]
    [InlineData("manager")]
    public async Task Non_admins_get_403_and_nothing_changes(string who)
    {
        await Post(f.CreateClient(), Body($"for.{who}@example.com"));
        var id = (await Rows()).Single(x => x.Email == $"for.{who}@example.com").Id;
        var c = f.ClientFor(who == "employee" ? Ids.Eva : Ids.Max);
        var invites = await f.WithDb(db => db.Invites.CountAsync());
        var calls = new[]
        {
            await c.GetAsync(Url),
            await c.PostAsJsonAsync($"{Url}/{id}/approve", new { role = "employee", departments = new[] { "engineering" } }),
            await c.PostAsync($"{Url}/{id}/reject", null),
        };
        foreach (var r in calls)
        {
            Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
            Assert.Equal("forbidden", AdminHelpers.ErrorCode(await AdminHelpers.Json(r)));
        }
        Assert.Equal("pending", (await Rows()).Single(x => x.Id == id).Status);
        Assert.Equal(invites, await f.WithDb(db => db.Invites.CountAsync()));
    }

    [Fact]
    public async Task Admin_list_is_paged_filtered_by_status_and_has_no_org_leak()
    {
        using var own = new AtlasFactory();
        var anon = own.CreateClient();
        var ada = own.ClientFor(Ids.Ada);
        foreach (var i in Enumerable.Range(1, 5)) Assert.Equal(HttpStatusCode.Accepted, (await Post(anon, Body($"page{i}@example.com", $"Person {i}"))).StatusCode);
        var other = await AdminHelpers.OtherOrg(act => own.WithDb(act), "ar");
        await own.WithDb(async db =>
        {
            db.AccessRequests.Add(new AccessRequest { Id = Guid.NewGuid(), OrgId = other.OrgId, Email = "foreign@other.example.com", FullName = "Foreign", Status = "pending", CreatedAt = AtlasFactory.Today });
            return await db.SaveChangesAsync();
        });
        var first = await AdminHelpers.Json(await ada.GetAsync(Url + "?limit=2"));
        Assert.Equal(2, first.GetProperty("items").GetArrayLength());
        Assert.False(string.IsNullOrEmpty(first.GetProperty("next_cursor").GetString()));
        var all = new List<string>();
        string? cursor = null;
        do
        {
            var page = await AdminHelpers.Json(await ada.GetAsync(Url + "?limit=2" + (cursor is null ? "" : "&cursor=" + Uri.EscapeDataString(cursor))));
            all.AddRange(page.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("email").GetString()!));
            cursor = page.GetProperty("next_cursor").ValueKind == JsonValueKind.Null ? null : page.GetProperty("next_cursor").GetString();
        } while (cursor is not null);
        Assert.Equal(5, all.Count);
        Assert.DoesNotContain("foreign@other.example.com", all);
        Assert.Equal(HttpStatusCode.BadRequest, (await ada.GetAsync(Url + "?status=bogus")).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await ada.GetAsync(Url + "?cursor=%25%25%25")).StatusCode);
        var none = await AdminHelpers.Json(await ada.GetAsync(Url + "?status=approved"));
        Assert.Equal(0, none.GetProperty("items").GetArrayLength());
        // the other org's admin sees only the other org's request
        var theirs = await AdminHelpers.Json(await own.ClientFor(other.AdminId).GetAsync(Url));
        Assert.Equal(["foreign@other.example.com"], theirs.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("email").GetString()).ToArray());
    }

    // ---------- approve and reject ----------

    private async Task<Guid> Request(string email, string name = "Applicant")
    {
        Assert.Equal(HttpStatusCode.Accepted, (await Post(f.CreateClient(), Body(email, name))).StatusCode);
        return (await Rows()).Single(x => x.Email == email).Id;
    }

    [Fact]
    public async Task Approve_creates_the_normal_invite_with_the_chosen_role_and_department_and_audits()
    {
        var id = await Request("approve.me@example.com", "Approve Me");
        var usersBefore = await f.WithDb(db => db.Users.CountAsync());
        var r = await Ada.PostAsJsonAsync($"{Url}/{id}/approve", new { role = "manager", departments = new[] { "engineering" } });
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        Assert.Equal("approve.me@example.com", j.GetProperty("email").GetString());
        Assert.Equal("manager", j.GetProperty("role").GetString());
        var token = j.GetProperty("token").GetString()!;
        Assert.False(string.IsNullOrEmpty(token));
        var inviteId = j.GetProperty("id").GetGuid();

        var row = (await Rows()).Single(x => x.Id == id);
        Assert.Equal("approved", row.Status);
        Assert.Equal(inviteId, row.InviteId);
        Assert.Equal(Ids.Ada, row.DecidedBy);
        Assert.NotNull(row.DecidedAt);
        // still no account until the person signs in with the invite
        Assert.Equal(usersBefore, await f.WithDb(db => db.Users.CountAsync()));
        var inv = await f.WithDb(db => db.Invites.AsNoTracking().SingleAsync(i => i.Id == inviteId));
        Assert.Equal("manager", inv.Role);
        Assert.Equal(AdminEndpoints.HashToken(token), inv.TokenHash);
        // the token is not in the list
        Assert.DoesNotContain(token, await (await Ada.GetAsync(Url + "?status=all")).Content.ReadAsStringAsync());

        var audits = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(a => a.EntityId == id.ToString()).ToListAsync());
        var a = Assert.Single(audits, x => x.Action == "admin.access_request_approve");
        Assert.Equal(Ids.Ada, a.ActorId);
        Assert.DoesNotContain(token, a.After ?? "");

        // the invite is a real one: accepting it creates the person with the chosen role
        var sub = Guid.NewGuid();
        var c = f.ClientFor(sub, f.Keys.Token(sub, claims: new Dictionary<string, object> { ["email"] = "approve.me@example.com", ["email_verified"] = true }));
        var acc = await c.PostAsJsonAsync("/api/v1/invites/accept", new { token });
        Assert.Equal(HttpStatusCode.Created, acc.StatusCode);
        Assert.Equal("manager", (await AdminHelpers.Json(acc)).GetProperty("role").GetString());
    }

    [Theory]
    [InlineData("superuser", "engineering")]
    [InlineData("employee", "no-such-dept")]
    [InlineData("employee", null)]
    public async Task Approve_validates_role_and_department_and_leaves_the_request_pending(string role, string? dept)
    {
        var id = await Request($"validate.{role}.{dept}@example.com");
        var r = await Ada.PostAsJsonAsync($"{Url}/{id}/approve", new { role, departments = dept is null ? Array.Empty<string>() : [dept] });
        Assert.Equal(HttpStatusCode.BadRequest, r.StatusCode);
        Assert.Equal("pending", (await Rows()).Single(x => x.Id == id).Status);
    }

    [Fact]
    public async Task Approve_and_reject_twice_are_409_and_unknown_or_foreign_ids_are_404()
    {
        using var own = new AtlasFactory();
        var ada = own.ClientFor(Ids.Ada);
        Assert.Equal(HttpStatusCode.Accepted, (await Post(own.CreateClient(), Body("twice@example.com"))).StatusCode);
        var id = (await own.WithDb(db => db.AccessRequests.AsNoTracking().ToListAsync())).Single(x => x.Email == "twice@example.com").Id;
        var ok = new { role = "employee", departments = new[] { "engineering" } };
        Assert.Equal(HttpStatusCode.OK, (await ada.PostAsJsonAsync($"{Url}/{id}/approve", ok)).StatusCode);
        var again = await ada.PostAsJsonAsync($"{Url}/{id}/approve", ok);
        Assert.Equal(HttpStatusCode.Conflict, again.StatusCode);
        Assert.Equal("request_not_pending", AdminHelpers.ErrorCode(await AdminHelpers.Json(again)));
        Assert.Equal(HttpStatusCode.Conflict, (await ada.PostAsync($"{Url}/{id}/reject", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await ada.PostAsync($"{Url}/{Guid.NewGuid()}/reject", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await ada.PostAsJsonAsync($"{Url}/{Guid.NewGuid()}/approve", ok)).StatusCode);

        var other = await AdminHelpers.OtherOrg(act => own.WithDb(act), "ar2");
        var foreign = Guid.NewGuid();
        await own.WithDb(async db =>
        {
            db.AccessRequests.Add(new AccessRequest { Id = foreign, OrgId = other.OrgId, Email = "foreign2@other.example.com", FullName = "F", Status = "pending", CreatedAt = AtlasFactory.Today });
            return await db.SaveChangesAsync();
        });
        Assert.Equal(HttpStatusCode.NotFound, (await ada.PostAsync($"{Url}/{foreign}/reject", null)).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await ada.PostAsJsonAsync($"{Url}/{foreign}/approve", ok)).StatusCode);
        Assert.Equal("pending", (await own.WithDb(db => db.AccessRequests.AsNoTracking().ToListAsync())).Single(x => x.Id == foreign).Status);
    }

    [Fact]
    public async Task Approve_of_an_address_that_became_a_user_is_409_and_creates_no_invite()
    {
        var id = await Request("late.user@example.com");
        var org = await DefaultOrg();
        await f.WithDb(async db =>
        {
            db.Users.Add(new User { Id = Guid.NewGuid(), OrgId = org, Email = "late.user@example.com", DisplayName = "Late", Role = Roles.Employee, Status = UserStatus.Active, CreatedAt = AtlasFactory.Today, UpdatedAt = AtlasFactory.Today });
            return await db.SaveChangesAsync();
        });
        var r = await Ada.PostAsJsonAsync($"{Url}/{id}/approve", new { role = "employee", departments = new[] { "engineering" } });
        Assert.Equal(HttpStatusCode.Conflict, r.StatusCode);
        Assert.Equal("pending", (await Rows()).Single(x => x.Id == id).Status);
        Assert.False(await f.WithDb(db => db.Invites.AnyAsync(i => i.Email == "late.user@example.com")));
    }

    [Fact]
    public async Task Reject_marks_the_request_audits_it_and_allows_a_new_request_later()
    {
        var id = await Request("reject.me@example.com");
        Assert.Equal(HttpStatusCode.NoContent, (await Ada.PostAsync($"{Url}/{id}/reject", null)).StatusCode);
        var row = (await Rows()).Single(x => x.Id == id);
        Assert.Equal("rejected", row.Status);
        Assert.Equal(Ids.Ada, row.DecidedBy);
        Assert.Null(row.InviteId);
        Assert.False(await f.WithDb(db => db.Invites.AnyAsync(i => i.Email == "reject.me@example.com")));
        Assert.Contains("admin.access_request_reject", await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(a => a.EntityId == id.ToString()).Select(a => a.Action).ToListAsync()));
        // dedupe applies only while pending: the person may ask again
        Assert.Equal(HttpStatusCode.Accepted, (await Post(f.CreateClient(), Body("reject.me@example.com"))).StatusCode);
        var rows = await Rows();
        Assert.Equal(2, rows.Count(x => x.Email == "reject.me@example.com"));
        Assert.Equal(1, rows.Count(x => x.Email == "reject.me@example.com" && x.Status == "pending"));
    }

    [Fact]
    public async Task Openapi_file_lists_the_access_request_routes()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var paths = doc.RootElement.GetProperty("paths");
        Assert.True(paths.GetProperty("/api/v1/access-requests").TryGetProperty("post", out _));
        Assert.True(paths.GetProperty("/api/v1/access-requests").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/access-requests/{id}/approve").TryGetProperty("post", out _));
        Assert.True(paths.GetProperty("/api/v1/access-requests/{id}/reject").TryGetProperty("post", out _));
    }
}

/// <summary>When the model has no single default organisation the form still answers 202 and stores nothing.</summary>
public class AccessRequestDefaultOrgTests
{
    [Fact]
    public async Task With_two_organisations_and_no_configured_default_the_reply_is_the_same_and_nothing_is_stored()
    {
        using var f = new AtlasFactory();
        await AdminHelpers.OtherOrg(act => f.WithDb(act), "two");
        var r = await f.CreateClient().PostAsJsonAsync("/api/v1/access-requests", new { email = "nowhere@example.com", full_name = "No Where" });
        Assert.Equal(HttpStatusCode.Accepted, r.StatusCode);
        Assert.Equal("received", (await AdminHelpers.Json(r)).GetProperty("status").GetString());
        Assert.Equal(0, await f.WithDb(db => db.AccessRequests.CountAsync()));
    }

    [Fact]
    public async Task A_configured_default_org_is_used_when_there_are_several()
    {
        using var f = new AtlasFactory();
        var other = await AdminHelpers.OtherOrg(act => f.WithDb(act), "cfg");
        using var host = f.WithWebHostBuilder(b => b.ConfigureAppConfiguration((_, c) => c.AddInMemoryCollection(new Dictionary<string, string?> { ["AccessRequests:OrgId"] = other.OrgId.ToString() })));
        var r = await host.CreateClient().PostAsJsonAsync("/api/v1/access-requests", new { email = "cfg@example.com", full_name = "Cfg" });
        Assert.Equal(HttpStatusCode.Accepted, r.StatusCode);
        Assert.Equal(other.OrgId, await f.WithDb(db => db.AccessRequests.Select(x => x.OrgId).SingleAsync()));
    }
}

/// <summary>The migration on real Postgres: grants (the AI role has none), the one-pending-per-email index, and the flow.</summary>
[Collection("postgres")]
public class AccessRequestPostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task The_AI_role_has_no_access_to_access_requests_and_atlas_core_has_the_expected_rights()
    {
        using var f = new PgAtlasFactory(Cs!);
        f.CreateClient();
        await f.WithDb(async db =>
        {
            foreach (var priv in new[] { "SELECT", "INSERT", "UPDATE", "DELETE", "REFERENCES", "TRIGGER", "TRUNCATE" })
                Assert.False(await db.Database.SqlQueryRaw<bool>($"select has_table_privilege('atlas_ai', 'core.access_requests', '{priv}') as \"Value\"").SingleAsync(), $"atlas_ai must not have {priv}");
            foreach (var priv in new[] { "SELECT", "INSERT", "UPDATE", "DELETE" })
                Assert.True(await db.Database.SqlQueryRaw<bool>($"select has_table_privilege('atlas_core', 'core.access_requests', '{priv}') as \"Value\"").SingleAsync());
            Assert.True(await db.Database.SqlQueryRaw<bool>("select relrowsecurity as \"Value\" from pg_class where oid = 'core.access_requests'::regclass").SingleAsync());
            return 0;
        });
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Concurrent_identical_requests_leave_exactly_one_row()
    {
        using var f = new PgAtlasFactory(Cs!);
        var c = f.CreateClient();
        var results = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ => c.PostAsJsonAsync("/api/v1/access-requests", new { email = "race.ar@example.com", full_name = "Race" })));
        Assert.All(results, r => Assert.Equal(HttpStatusCode.Accepted, r.StatusCode));
        Assert.Equal(1, await f.WithDb(db => db.AccessRequests.CountAsync(x => x.Email == "race.ar@example.com")));
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Request_dedupe_approve_and_reject_work_on_Postgres()
    {
        using var f = new PgAtlasFactory(Cs!);
        var anon = f.CreateClient();
        var ada = f.ClientFor(Ids.Ada);
        var usersBefore = await f.WithDb(db => db.Users.CountAsync());
        foreach (var e in new[] { "pg.ar@example.com", "PG.AR@example.com", "pg.ar@example.com" })
            Assert.Equal(HttpStatusCode.Accepted, (await anon.PostAsJsonAsync("/api/v1/access-requests", new { email = e, full_name = "Pg Person", reason = "'; drop table core.users;--" })).StatusCode);
        Assert.Equal(1, await f.WithDb(db => db.AccessRequests.CountAsync(x => x.Email == "pg.ar@example.com")));
        Assert.Equal(usersBefore, await f.WithDb(db => db.Users.CountAsync()));
        var list = await AdminHelpers.Json(await ada.GetAsync("/api/v1/access-requests"));
        var id = list.GetProperty("items").EnumerateArray().Single().GetProperty("id").GetGuid();
        var ok = await ada.PostAsJsonAsync($"/api/v1/access-requests/{id}/approve", new { role = "employee", departments = new[] { "engineering" } });
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal("approved", await f.WithDb(db => db.Database.SqlQueryRaw<string>($"select status as \"Value\" from core.access_requests where id = '{id}'").SingleAsync()));
        Assert.Equal(HttpStatusCode.Conflict, (await ada.PostAsync($"/api/v1/access-requests/{id}/reject", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, (await anon.PostAsJsonAsync("/api/v1/access-requests", new { email = "pg.ar2@example.com", full_name = "Two" })).StatusCode);
        var id2 = (await f.WithDb(db => db.AccessRequests.SingleAsync(x => x.Email == "pg.ar2@example.com"))).Id;
        Assert.Equal(HttpStatusCode.NoContent, (await ada.PostAsync($"/api/v1/access-requests/{id2}/reject", null)).StatusCode);
    }
}
