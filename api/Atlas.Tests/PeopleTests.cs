using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Atlas.Api.Domain;
using User = Atlas.Api.Domain.User;

namespace Atlas.Tests;

/// <summary>GET /api/v1/people: the colleagues somebody can give a task to. The tests share one seeded database, so each adds its own people.</summary>
public class PeopleTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private async Task<JsonElement[]> People(Guid who)
    {
        var r = await f.ClientFor(who).GetAsync("/api/v1/people");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        return (await r.Content.ReadFromJsonAsync<JsonElement>()).EnumerateArray().ToArray();
    }

    private Task<Guid> Add(string name, string status, Guid? org = null) => f.WithDb(async db =>
    {
        var id = Guid.NewGuid();
        var ours = (await db.Users.FindAsync(Ids.Ada))!.OrgId;
        if (org is { } other) db.Orgs.Add(new Org { Id = other, Name = "Other company", CreatedAt = AtlasFactory.Today });
        db.Users.Add(new User { Id = id, OrgId = org ?? ours, Email = $"{id}@example.com", DisplayName = name, Status = status, CreatedAt = AtlasFactory.Today, UpdatedAt = AtlasFactory.Today });
        await db.SaveChangesAsync();
        return id;
    });

    private static JsonElement? Find(JsonElement[] people, Guid id) =>
        people.Where(p => p.GetProperty("id").GetGuid() == id).Select(p => (JsonElement?)p).SingleOrDefault();

    [Fact]
    public async Task An_employee_sees_the_names_of_colleagues_and_nothing_else_about_them()
    {
        var people = await People(Ids.Eva);
        Assert.NotNull(Find(people, Ids.Max));
        Assert.NotNull(Find(people, Ids.Eva));
        Assert.All(people, p => Assert.Equal(["active", "id", "name", "reports_to_me"], p.EnumerateObject().Select(x => x.Name).Order().ToArray()));
        Assert.All(people, p => Assert.False(p.GetProperty("reports_to_me").GetBoolean()));
    }

    [Fact]
    public async Task A_manager_sees_who_reports_to_them()
    {
        var people = await People(Ids.Max);
        Assert.True(Find(people, Ids.Eva)!.Value.GetProperty("reports_to_me").GetBoolean());
        Assert.False(Find(people, Ids.Ada)!.Value.GetProperty("reports_to_me").GetBoolean());
    }

    [Fact]
    public async Task Somebody_who_left_is_marked_and_somebody_who_never_came_is_left_out()
    {
        var left = await Add("Left Long Ago", UserStatus.Disabled);
        var invited = await Add("Not Here Yet", UserStatus.Invited);
        var people = await People(Ids.Eva);
        Assert.False(Find(people, left)!.Value.GetProperty("active").GetBoolean());
        Assert.Null(Find(people, invited));
        Assert.False(people[^1].GetProperty("active").GetBoolean());
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task People_of_another_company_are_never_listed()
    {
        var stranger = await Add("Somebody Else", UserStatus.Active, Guid.NewGuid());
        foreach (var who in new[] { Ids.Eva, Ids.Max, Ids.Ada }) Assert.Null(Find(await People(who), stranger));
        var seen = await People(stranger);
        Assert.Equal(stranger, Assert.Single(seen).GetProperty("id").GetGuid());
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task The_list_needs_a_token_and_an_account_that_is_not_disabled()
    {
        Assert.Equal(HttpStatusCode.Unauthorized, (await f.CreateClient().GetAsync("/api/v1/people")).StatusCode);
        var left = await Add("Blocked", UserStatus.Disabled);
        Assert.Equal(HttpStatusCode.Forbidden, (await f.ClientFor(left).GetAsync("/api/v1/people")).StatusCode);
    }
}
