using System.Net;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Tests;

/// <summary>Chat history per person (GET/PUT/DELETE /api/v1/chats). Private: only the owner, admins included.</summary>
public class ChatTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private const string Url = "/api/v1/chats";

    private static object Body(string title = "Leave question", object? doc = null, object? items = null) =>
        new Dictionary<string, object?> { ["title"] = title, ["doc"] = doc, ["items"] = items ?? new object[] { new { role = "user", text = "How many days?" }, new { role = "assistant", text = "25 days.", sources = new[] { 1, 2 } } } };

    private static Task<HttpResponseMessage> Put(HttpClient c, string id, object body) => c.PutAsJsonAsync($"{Url}/{id}", body);

    private static Task<HttpResponseMessage> PutRaw(HttpClient c, string id, string json) =>
        c.PutAsync($"{Url}/{id}", new StringContent(json, Encoding.UTF8, "application/json"));

    private static Task<JsonElement> Json(HttpResponseMessage r) => AdminHelpers.Json(r);

    private async Task AssertError(HttpResponseMessage r, HttpStatusCode status, string code)
    {
        Assert.Equal(status, r.StatusCode);
        var j = await Json(r);
        Assert.Equal(code, AdminHelpers.ErrorCode(j));
        Assert.False(string.IsNullOrEmpty(j.GetProperty("error").GetProperty("request_id").GetString()));
        Assert.False(string.IsNullOrEmpty(j.GetProperty("error").GetProperty("message").GetString()));
    }

    // ---------- owner CRUD ----------

    [Fact]
    public async Task Owner_can_create_read_list_update_and_delete_a_chat()
    {
        var eva = f.ClientFor(Ids.Eva);
        var created = await Put(eva, "crud-1", Body("  First chat  ", new { id = "doc-1", title = "Leave policy" }));
        Assert.Equal(HttpStatusCode.OK, created.StatusCode);
        var saved = await Json(created);
        Assert.Equal("crud-1", saved.GetProperty("id").GetString());
        Assert.True(saved.TryGetProperty("updated_at", out _));

        var got = await Json(await eva.GetAsync($"{Url}/crud-1"));
        Assert.Equal("crud-1", got.GetProperty("id").GetString());
        Assert.Equal("First chat", got.GetProperty("title").GetString());
        Assert.Equal("doc-1", got.GetProperty("doc").GetProperty("id").GetString());
        Assert.Equal("Leave policy", got.GetProperty("doc").GetProperty("title").GetString());
        var items = got.GetProperty("items");
        Assert.Equal(2, items.GetArrayLength());
        // items are opaque: the client's own keys come back unchanged (not snake_cased, not dropped)
        Assert.Equal("25 days.", items[1].GetProperty("text").GetString());
        Assert.Equal(2, items[1].GetProperty("sources").GetArrayLength());
        Assert.True(got.TryGetProperty("updated_at", out _));

        var list = await Json(await eva.GetAsync(Url));
        Assert.Contains(list.EnumerateArray(), x => x.GetProperty("id").GetString() == "crud-1" && x.GetProperty("title").GetString() == "First chat");
        Assert.All(list.EnumerateArray(), x => Assert.Equal(["id", "title", "updated_at"], x.EnumerateObject().Select(p => p.Name).ToArray()));

        // overwrite: same id, new content, doc removed
        Assert.Equal(HttpStatusCode.OK, (await Put(eva, "crud-1", Body("Renamed", null, new object[] { new { camelCase = true } }))).StatusCode);
        got = await Json(await eva.GetAsync($"{Url}/crud-1"));
        Assert.Equal("Renamed", got.GetProperty("title").GetString());
        Assert.Equal(JsonValueKind.Null, got.GetProperty("doc").ValueKind);
        Assert.True(got.GetProperty("items")[0].GetProperty("camelCase").GetBoolean());
        Assert.Equal(1, await f.WithDb(db => db.Chats.CountAsync(c => c.UserId == Ids.Eva && c.Id == "crud-1")));

        Assert.Equal(HttpStatusCode.NoContent, (await eva.DeleteAsync($"{Url}/crud-1")).StatusCode);
        await AssertError(await eva.GetAsync($"{Url}/crud-1"), HttpStatusCode.NotFound, "not_found");
        await AssertError(await eva.DeleteAsync($"{Url}/crud-1"), HttpStatusCode.NotFound, "not_found");
    }

    [Fact]
    public async Task List_is_newest_first()
    {
        await f.WithDb(async db =>
        {
            var t = AtlasFactory.Today;
            foreach (var (id, age) in new[] { ("order-old", 3), ("order-new", 1), ("order-mid", 2) })
                db.Chats.Add(new Chat { UserId = Ids.Iris, Id = id, Title = id, Items = "[]", CreatedAt = t.AddDays(-age), UpdatedAt = t.AddDays(-age) });
            return await db.SaveChangesAsync();
        });
        var list = await Json(await f.ClientFor(Ids.Iris).GetAsync(Url));
        Assert.Equal(["order-new", "order-mid", "order-old"], list.EnumerateArray().Select(x => x.GetProperty("id").GetString()).ToArray());
    }

    // ---------- privacy ----------

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Another_person_gets_404_and_cannot_change_or_delete_the_chat()
    {
        var max = f.ClientFor(Ids.Max);
        Assert.Equal(HttpStatusCode.OK, (await Put(max, "private-1", Body("Max's secret question"))).StatusCode);
        var omar = f.ClientFor(Ids.Omar);

        await AssertError(await omar.GetAsync($"{Url}/private-1"), HttpStatusCode.NotFound, "not_found");
        await AssertError(await omar.DeleteAsync($"{Url}/private-1"), HttpStatusCode.NotFound, "not_found");
        Assert.DoesNotContain((await Json(await omar.GetAsync(Url))).EnumerateArray(), x => x.GetProperty("id").GetString() == "private-1");

        // PUT with the same id creates Omar's own chat; Max's row is untouched
        Assert.Equal(HttpStatusCode.OK, (await Put(omar, "private-1", Body("Omar's own"))).StatusCode);
        var maxRow = await Json(await max.GetAsync($"{Url}/private-1"));
        Assert.Equal("Max's secret question", maxRow.GetProperty("title").GetString());
        Assert.Equal("Omar's own", (await Json(await omar.GetAsync($"{Url}/private-1"))).GetProperty("title").GetString());

        // Omar deleting all of his chats leaves Max's
        Assert.Equal(HttpStatusCode.NoContent, (await omar.DeleteAsync(Url)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await max.GetAsync($"{Url}/private-1")).StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task An_admin_cannot_read_list_or_delete_another_persons_chat()
    {
        Assert.Equal(HttpStatusCode.OK, (await Put(f.ClientFor(Ids.Victor), "victor-1", Body("Victor only"))).StatusCode);
        var ada = f.ClientFor(Ids.Ada);
        await AssertError(await ada.GetAsync($"{Url}/victor-1"), HttpStatusCode.NotFound, "not_found");
        await AssertError(await ada.DeleteAsync($"{Url}/victor-1"), HttpStatusCode.NotFound, "not_found");
        Assert.DoesNotContain((await Json(await ada.GetAsync(Url))).EnumerateArray(), x => x.GetProperty("id").GetString() == "victor-1");
        Assert.Equal(HttpStatusCode.NoContent, (await ada.DeleteAsync(Url)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await f.ClientFor(Ids.Victor).GetAsync($"{Url}/victor-1")).StatusCode);
    }

    [Fact]
    public async Task Without_a_token_every_chat_route_is_401()
    {
        var anon = f.CreateClient();
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync(Url)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.GetAsync($"{Url}/x")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await Put(anon, "x", Body())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.DeleteAsync($"{Url}/x")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await anon.DeleteAsync(Url)).StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Titles_and_items_are_never_written_to_the_log()
    {
        const string marker = "zq-private-marker-7731";
        Assert.Equal(HttpStatusCode.OK, (await Put(f.ClientFor(Ids.Wren), "log-1",
            Body("title " + marker, new { id = "d", title = "doc " + marker }, new object[] { new { text = "answer " + marker } }))).StatusCode);
        await f.ClientFor(Ids.Wren).GetAsync($"{Url}/log-1");
        Assert.DoesNotContain(marker, f.Logs.All);
    }

    // ---------- validation ----------

    [Theory]
    [InlineData("has_underscore")]
    [InlineData("has.dot")]
    [InlineData("has%20space")]
    [InlineData("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")] // 65
    public async Task A_bad_chat_id_is_422(string id)
    {
        var c = f.ClientFor(Ids.Eva);
        await AssertError(await Put(c, id, Body()), (HttpStatusCode)422, "validation_error");
        await AssertError(await c.GetAsync($"{Url}/{id}"), (HttpStatusCode)422, "validation_error");
        await AssertError(await c.DeleteAsync($"{Url}/{id}"), (HttpStatusCode)422, "validation_error");
    }

    [Fact]
    public async Task A_64_character_id_with_dashes_is_accepted()
    {
        var id = "A-" + new string('b', 61) + "9";
        Assert.Equal(64, id.Length);
        Assert.Equal(HttpStatusCode.OK, (await Put(f.ClientFor(Ids.Eva), id, Body())).StatusCode);
    }

    [Theory]
    [InlineData("""{"doc":null,"items":[]}""", "title")]
    [InlineData("""{"title":"   ","doc":null,"items":[]}""", "title")]
    [InlineData("""{"title":5,"doc":null,"items":[]}""", "title")]
    [InlineData("""{"title":"ok","doc":"doc-1","items":[]}""", "doc")]
    [InlineData("""{"title":"ok","doc":{"title":"x"},"items":[]}""", "doc.id")]
    [InlineData("""{"title":"ok","doc":{"id":7,"title":"x"},"items":[]}""", "doc.id")]
    [InlineData("""{"title":"ok","doc":{"id":"d"},"items":[]}""", "doc.title")]
    [InlineData("""{"title":"ok","doc":null}""", "items")]
    [InlineData("""{"title":"ok","doc":null,"items":{"a":1}}""", "items")]
    [InlineData("""{"title":"ok","doc":null,"items":null}""", "items")]
    [InlineData("""[1,2]""", "body")]
    public async Task A_bad_body_is_422_naming_the_field(string json, string field)
    {
        var r = await PutRaw(f.ClientFor(Ids.Eva), "val-1", json);
        await AssertError(r, (HttpStatusCode)422, "validation_error");
        var j = await Json(r);
        Assert.Equal(field, j.GetProperty("error").GetProperty("details")[0].GetProperty("field").GetString());
    }

    [Fact]
    public async Task Broken_json_is_400_and_a_non_json_body_is_415()
    {
        var c = f.ClientFor(Ids.Eva);
        await AssertError(await PutRaw(c, "bad-json", """{"title": "x", """), HttpStatusCode.BadRequest, "bad_request");
        await AssertError(await c.PutAsync($"{Url}/bad-json", new StringContent("title=x", Encoding.UTF8, "text/plain")), HttpStatusCode.UnsupportedMediaType, "unsupported_type");
        await AssertError(await PutRaw(c, "bad-json", ""), HttpStatusCode.BadRequest, "bad_request");
    }

    [Fact]
    public async Task Too_long_title_and_doc_fields_are_422()
    {
        var c = f.ClientFor(Ids.Eva);
        await AssertError(await Put(c, "len-1", Body(new string('t', 121))), (HttpStatusCode)422, "validation_error");
        Assert.Equal(HttpStatusCode.OK, (await Put(c, "len-1", Body("  " + new string('t', 120) + "  "))).StatusCode);
        await AssertError(await Put(c, "len-2", Body("ok", new { id = new string('d', 65), title = "x" })), (HttpStatusCode)422, "validation_error");
        await AssertError(await Put(c, "len-2", Body("ok", new { id = "d", title = new string('x', 121) })), (HttpStatusCode)422, "validation_error");
        Assert.Equal(HttpStatusCode.NotFound, (await c.GetAsync($"{Url}/len-2")).StatusCode);
    }

    [Fact]
    public async Task More_than_400_items_is_422_too_many_items()
    {
        var c = f.ClientFor(Ids.Eva);
        await AssertError(await Put(c, "many-1", Body(items: Enumerable.Range(0, 401).ToArray())), (HttpStatusCode)422, "too_many_items");
        Assert.Equal(HttpStatusCode.OK, (await Put(c, "many-1", Body(items: Enumerable.Range(0, 400).ToArray()))).StatusCode);
    }

    [Fact]
    public async Task Items_over_200_KB_are_413_too_large_and_nothing_is_stored()
    {
        var c = f.ClientFor(Ids.Eva);
        var big = new object[] { new { text = new string('a', ChatEndpoints.MaxItemsBytes) } };
        await AssertError(await Put(c, "big-1", Body(items: big)), HttpStatusCode.RequestEntityTooLarge, "too_large");
        Assert.Equal(0, await f.WithDb(db => db.Chats.CountAsync(x => x.Id == "big-1")));
        var fits = new object[] { new { text = new string('a', ChatEndpoints.MaxItemsBytes - 100) } };
        Assert.Equal(HttpStatusCode.OK, (await Put(c, "big-1", Body(items: fits))).StatusCode);
    }

    // ---------- cap and delete all ----------

    [Fact]
    public async Task The_101st_chat_removes_the_oldest_and_keeps_100()
    {
        var who = Ids.Yara;
        await f.WithDb(async db =>
        {
            for (var i = 0; i < 100; i++)
            {
                var at = AtlasFactory.Today.AddHours(-1 - i); // cap-0 is the newest, cap-99 the oldest
                db.Chats.Add(new Chat { UserId = who, Id = $"cap-{i}", Title = $"t{i}", Items = "[]", CreatedAt = at, UpdatedAt = at });
            }
            return await db.SaveChangesAsync();
        });
        var c = f.ClientFor(who);
        // updating an existing chat never removes anything
        Assert.Equal(HttpStatusCode.OK, (await Put(c, "cap-50", Body("updated"))).StatusCode);
        Assert.Equal(100, await f.WithDb(db => db.Chats.CountAsync(x => x.UserId == who)));

        Assert.Equal(HttpStatusCode.OK, (await Put(c, "cap-new", Body("newest"))).StatusCode);
        var ids = await f.WithDb(db => db.Chats.Where(x => x.UserId == who).Select(x => x.Id).ToListAsync());
        Assert.Equal(100, ids.Count);
        Assert.Contains("cap-new", ids);
        Assert.Contains("cap-50", ids);
        Assert.DoesNotContain("cap-99", ids);
        Assert.Contains("cap-98", ids);
        Assert.Equal(100, (await Json(await c.GetAsync(Url))).GetArrayLength());
        // other people's chats are not counted or removed
        Assert.Equal(HttpStatusCode.OK, (await Put(f.ClientFor(Ids.Zeno), "zeno-1", Body())).StatusCode);
        Assert.Equal(100, await f.WithDb(db => db.Chats.CountAsync(x => x.UserId == who)));
    }

    [Fact]
    public async Task Delete_all_removes_only_the_callers_chats()
    {
        var priya = f.ClientFor(Ids.Priya);
        var quinn = f.ClientFor(Ids.Quinn);
        foreach (var id in new[] { "all-1", "all-2", "all-3" }) Assert.Equal(HttpStatusCode.OK, (await Put(priya, id, Body())).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Put(quinn, "all-1", Body())).StatusCode);

        Assert.Equal(HttpStatusCode.NoContent, (await priya.DeleteAsync(Url)).StatusCode);
        Assert.Equal(0, (await Json(await priya.GetAsync(Url))).GetArrayLength());
        Assert.Equal(1, (await Json(await quinn.GetAsync(Url))).GetArrayLength());
        // deleting when there is nothing is still 204
        Assert.Equal(HttpStatusCode.NoContent, (await priya.DeleteAsync(Url)).StatusCode);
    }

    [Fact]
    public async Task Openapi_file_lists_the_chat_routes()
    {
        var dir = AppContext.BaseDirectory;
        while (dir is not null && !File.Exists(Path.Combine(dir, "contracts", "atlas-api.openapi.json"))) dir = Path.GetDirectoryName(dir);
        var doc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(dir!, "contracts", "atlas-api.openapi.json")));
        var paths = doc.RootElement.GetProperty("paths");
        Assert.True(paths.GetProperty("/api/v1/chats").TryGetProperty("get", out _));
        Assert.True(paths.GetProperty("/api/v1/chats").TryGetProperty("delete", out _));
        foreach (var m in new[] { "get", "put", "delete" })
            Assert.True(paths.GetProperty("/api/v1/chats/{id}").TryGetProperty(m, out _), m);
    }
}

/// <summary>On real Postgres (ATLAS_TEST_DB): jsonb storage, grants and RLS like the other core tables, the composite key, cascade.</summary>
[Collection("postgres")]
public class ChatPostgresTests
{
    private static string? Cs => Environment.GetEnvironmentVariable("ATLAS_TEST_DB");

    [FactIfEnv("ATLAS_TEST_DB")]
    [Trait("Category", "Threat")]
    public async Task Chats_table_has_rls_the_AI_role_has_no_access_and_atlas_core_has_the_expected_rights()
    {
        using var f = new PgAtlasFactory(Cs!);
        f.CreateClient();
        await f.WithDb(async db =>
        {
            foreach (var priv in new[] { "SELECT", "INSERT", "UPDATE", "DELETE", "REFERENCES", "TRIGGER", "TRUNCATE" })
                Assert.False(await db.Database.SqlQueryRaw<bool>($"select has_table_privilege('atlas_ai', 'core.chats', '{priv}') as \"Value\"").SingleAsync(), $"atlas_ai must not have {priv}");
            foreach (var priv in new[] { "SELECT", "INSERT", "UPDATE", "DELETE" })
                Assert.True(await db.Database.SqlQueryRaw<bool>($"select has_table_privilege('atlas_core', 'core.chats', '{priv}') as \"Value\"").SingleAsync());
            Assert.True(await db.Database.SqlQueryRaw<bool>("select relrowsecurity as \"Value\" from pg_class where oid = 'core.chats'::regclass").SingleAsync());
            Assert.Equal("jsonb", await db.Database.SqlQueryRaw<string>("select data_type as \"Value\" from information_schema.columns where table_schema = 'core' and table_name = 'chats' and column_name = 'items'").SingleAsync());
            return 0;
        });
    }

    [FactIfEnv("ATLAS_TEST_DB")]
    public async Task Crud_same_id_for_two_people_cap_and_cascade_work_on_Postgres()
    {
        using var f = new PgAtlasFactory(Cs!);
        var eva = f.ClientFor(Ids.Eva);
        var max = f.ClientFor(Ids.Max);
        var body = new { title = "Pg chat", doc = new { id = "doc-1", title = "Policy" }, items = new object[] { new { text = "q'; drop table core.chats;--", n = 1.5 } } };
        Assert.Equal(HttpStatusCode.OK, (await eva.PutAsJsonAsync("/api/v1/chats/pg-1", body)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await max.PutAsJsonAsync("/api/v1/chats/pg-1", new { title = "Max", doc = (object?)null, items = Array.Empty<object>() })).StatusCode);
        var got = await AdminHelpers.Json(await eva.GetAsync("/api/v1/chats/pg-1"));
        Assert.Equal("Pg chat", got.GetProperty("title").GetString());
        Assert.Equal("q'; drop table core.chats;--", got.GetProperty("items")[0].GetProperty("text").GetString());
        Assert.Equal("Policy", got.GetProperty("doc").GetProperty("title").GetString());
        Assert.Equal(JsonValueKind.Null, (await AdminHelpers.Json(await max.GetAsync("/api/v1/chats/pg-1"))).GetProperty("doc").ValueKind);

        await f.WithDb(async db =>
        {
            for (var i = 0; i < 99; i++)
            {
                var at = AtlasFactory.Today.AddHours(-1 - i);
                db.Chats.Add(new Chat { UserId = Ids.Eva, Id = $"pgcap-{i}", Title = "t", Items = "[]", CreatedAt = at, UpdatedAt = at });
            }
            return await db.SaveChangesAsync();
        });
        Assert.Equal(HttpStatusCode.OK, (await eva.PutAsJsonAsync("/api/v1/chats/pg-new", body)).StatusCode);
        Assert.Equal(100, await f.WithDb(db => db.Chats.CountAsync(x => x.UserId == Ids.Eva)));
        Assert.Equal(0, await f.WithDb(db => db.Chats.CountAsync(x => x.UserId == Ids.Eva && x.Id == "pgcap-98")));

        Assert.Equal(HttpStatusCode.NoContent, (await eva.DeleteAsync("/api/v1/chats")).StatusCode);
        Assert.Equal(0, await f.WithDb(db => db.Chats.CountAsync(x => x.UserId == Ids.Eva)));
        Assert.Equal(1, await f.WithDb(db => db.Chats.CountAsync(x => x.UserId == Ids.Max)));

        // the foreign key cascades: a removed user row takes its chats with it
        await f.WithDb(async db =>
        {
            var now = AtlasFactory.Today;
            var org = await db.Users.Where(u => u.Id == Ids.Max).Select(u => u.OrgId).SingleAsync();
            var temp = Guid.NewGuid();
            db.Users.Add(new User { Id = temp, OrgId = org, Email = "chat.cascade@example.com", DisplayName = "Temp", Role = Roles.Employee, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now });
            db.Chats.Add(new Chat { UserId = temp, Id = "c1", Title = "t", Items = "[]", CreatedAt = now, UpdatedAt = now });
            await db.SaveChangesAsync();
            await db.Database.ExecuteSqlInterpolatedAsync($"delete from core.users where id = {temp}");
            Assert.Equal(0, await db.Chats.CountAsync(x => x.UserId == temp));
            return 0;
        });
    }
}
