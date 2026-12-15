using System.Net;
using Atlas.Api.Domain;
using Atlas.Api.Endpoints;
using Microsoft.EntityFrameworkCore;
using User = Atlas.Api.Domain.User;

namespace Atlas.Tests;

/// <summary>W5C-3 (plan A-097): GET /api/v1/audit/export. Admin only, org scoped, CSV safe for a spreadsheet, itself audited.</summary>
public class AuditExportTests(AtlasFactory f) : IClassFixture<AtlasFactory>
{
    private HttpClient Ada => f.ClientFor(Ids.Ada);

    private async Task<Guid> OrgOf(Guid user) => await f.WithDb(db => db.Users.Where(x => x.Id == user).Select(x => x.OrgId).SingleAsync());

    private Task Add(Guid org, Guid? actor, string action, string type = "user", string id = "x", string? requestId = null, string kind = "user") =>
        f.WithDb(async db =>
        {
            db.AuditLogs.Add(new AuditLog { OrgId = org, At = DateTimeOffset.UtcNow, ActorId = actor, ActorKind = kind, Action = action, EntityType = type, EntityId = id, RequestId = requestId, Before = "{\"secret\":\"S3CR3T\"}", After = "{\"reason\":\"private note\"}", IpHash = "iphash123" });
            await db.SaveChangesAsync();
            return 0;
        });

    private static string[] Lines(string csv) => csv.Split("\r\n", StringSplitOptions.RemoveEmptyEntries);

    [Fact]
    public async Task Admin_gets_a_csv_with_the_right_headers_and_columns()
    {
        var org = await OrgOf(Ids.Ada);
        await Add(org, Ids.Ada, "leave.approve", "leave_request", "lr-1", "req-abc");
        var r = await Ada.GetAsync("/api/v1/audit/export");
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal("text/csv; charset=utf-8", r.Content.Headers.ContentType!.ToString());
        Assert.Matches(@"^""?attachment""?; filename=""?atlas-audit-\d{4}-\d{2}-\d{2}\.csv""?$", string.Join("", r.Content.Headers.GetValues("Content-Disposition")));
        Assert.Contains("no-store", r.Headers.CacheControl!.ToString());
        Assert.False(r.Headers.Contains("X-Row-Limit-Reached"));
        var lines = Lines(await r.Content.ReadAsStringAsync());
        Assert.Equal("time_utc,actor,action,object_type,object_id,request_id", lines[0]);
        var row = lines.First(l => l.Contains("lr-1"));
        Assert.Matches(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z,", row);
        Assert.EndsWith(",leave.approve,leave_request,lr-1,req-abc", row);
        Assert.DoesNotContain("@", row); // the name, not the e-mail
    }

    [Fact]
    public async Task Nothing_secret_or_private_is_in_the_file()
    {
        await Add(await OrgOf(Ids.Ada), Ids.Ada, "admin.invite_create", "invite", "inv-1");
        var body = await (await Ada.GetAsync("/api/v1/audit/export")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("S3CR3T", body);
        Assert.DoesNotContain("private note", body);
        Assert.DoesNotContain("iphash123", body);
    }

    [Theory]
    [Trait("Category", "Threat")]
    [InlineData("eva")]
    [InlineData("priya")]
    public async Task Employee_and_manager_get_403_and_nothing_is_audited(string who)
    {
        var before = await f.WithDb(db => db.AuditLogs.CountAsync(a => a.Action == "audit.export"));
        var r = await f.ClientFor(Ids.Person(who)).GetAsync("/api/v1/audit/export");
        Assert.Equal(HttpStatusCode.Forbidden, r.StatusCode);
        Assert.DoesNotContain("time_utc", await r.Content.ReadAsStringAsync());
        Assert.Equal(before, await f.WithDb(db => db.AuditLogs.CountAsync(a => a.Action == "audit.export")));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Anonymous_gets_401()
    {
        var r = await f.CreateClient().GetAsync("/api/v1/audit/export");
        Assert.Equal(HttpStatusCode.Unauthorized, r.StatusCode);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Formula_cells_are_neutralised_in_actor_action_and_ids()
    {
        var org = await OrgOf(Ids.Ada);
        var evil = new[] { "=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\tTAB", "\rCR" };
        var actorId = Guid.NewGuid();
        await f.WithDb(async db =>
        {
            var now = AtlasFactory.Today;
            db.Users.Add(new User { Id = actorId, OrgId = org, Email = "evil@example.com", DisplayName = "=cmd|' /C calc'!A0", Role = Roles.Employee, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now });
            await db.SaveChangesAsync();
            return 0;
        });
        await Add(org, actorId, evil[0], evil[1], evil[2], evil[3]);
        await Add(org, null, evil[4], evil[5], "ok", null, "system");
        var csv = await (await Ada.GetAsync("/api/v1/audit/export")).Content.ReadAsStringAsync();
        Assert.Contains("\"'=cmd|' /C calc'!A0\"", csv);
        Assert.Contains("\"'=HYPERLINK(\"\"http://x\"\")\"", csv);
        Assert.Contains("\"'+1+1\"", csv);
        Assert.Contains("\"'-2+3\"", csv);
        Assert.Contains("\"'@SUM(A1)\"", csv);
        Assert.Contains("\"'\tTAB\"", csv);
        Assert.Contains("\"'\nCR\"", csv); // the CR is made a line feed, and the cell is still defanged
        // No cell of the file starts with a formula character once the quotes are read.
        Assert.DoesNotContain(",=", csv);
        Assert.DoesNotContain(",+", csv);
        Assert.DoesNotContain(",-", csv);
        Assert.DoesNotContain(",@", csv);
        Assert.DoesNotContain("\r\r", csv);
    }

    [Theory]
    [InlineData(" =1", "\"' =1\"")]
    [InlineData("=1", "\"'=1\"")]
    [InlineData("+a", "\"'+a\"")]
    [InlineData("-a", "\"'-a\"")]
    [InlineData("@a", "\"'@a\"")]
    [InlineData("\ta", "\"'\ta\"")]
    [InlineData("\ra", "\"'\na\"")]
    [InlineData("plain", "plain")]
    [InlineData("a,b", "\"a,b\"")]
    [InlineData("say \"hi\"", "\"say \"\"hi\"\"\"")]
    [InlineData("two\nlines", "\"two\nlines\"")]
    [InlineData("a\rb", "\"a\nb\"")]
    [InlineData("a\r\nb", "\"a\nb\"")]
    [InlineData("nul\0here", "nulhere")]
    [InlineData("\0=1", "\"'=1\"")]
    [InlineData("", "")]
    [InlineData(null, "")]
    public void Cell_follows_rfc4180_and_defangs_formulas(string? raw, string expected) => Assert.Equal(expected, AuditExport.Cell(raw));

    [Fact]
    public async Task Commas_quotes_and_new_lines_are_quoted_and_the_file_has_one_record_per_row()
    {
        var org = await OrgOf(Ids.Ada);
        await Add(org, Ids.Ada, "leave.create", "leave_request", "a,b \"c\"\nd", "rq");
        var csv = await (await Ada.GetAsync("/api/v1/audit/export?entity_type=leave_request&entity_id=" + Uri.EscapeDataString("a,b \"c\"\nd"))).Content.ReadAsStringAsync();
        Assert.Contains("\"a,b \"\"c\"\"\nd\"", csv);
        Assert.Equal(1, Lines(csv).Length - 1); // header + one record; its LF sits inside quotes, and records end with CRLF
    }

    [Fact]
    public async Task The_filter_matches_the_list_route()
    {
        var org = await OrgOf(Ids.Ada);
        await Add(org, Ids.Ada, "admin.invite_revoke", "invite", "only-invite-1");
        var csv = await (await Ada.GetAsync("/api/v1/audit/export?entity_type=invite")).Content.ReadAsStringAsync();
        Assert.Contains("only-invite-1", csv);
        Assert.All(Lines(csv).Skip(1), l => Assert.Contains(",invite,", l));
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Another_organisations_rows_are_never_included()
    {
        var other = await AdminHelpers.OtherOrg(w => f.WithDb(w), "csv1");
        await Add(other.OrgId, other.AdminId, "other.org.action", "user", "other-org-entity");
        var mine = await (await Ada.GetAsync("/api/v1/audit/export")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("other-org-entity", mine);
        Assert.DoesNotContain("Other Admin", mine);
        var theirs = await (await f.ClientFor(other.AdminId).GetAsync("/api/v1/audit/export")).Content.ReadAsStringAsync();
        Assert.Contains("other-org-entity", theirs);
        Assert.Contains("Other Admin", theirs);
        Assert.DoesNotContain("Ada", theirs.Replace("Other Admin", ""));
    }

    [Fact]
    public async Task The_export_writes_its_own_audit_row_with_the_count_and_filter_but_no_data()
    {
        var org = await OrgOf(Ids.Ada);
        await Add(org, Ids.Ada, "leave.cancel", "leave_request", "audit-me-1");
        var before = await f.WithDb(db => db.AuditLogs.CountAsync(a => a.Action == "audit.export"));
        var csv = await (await Ada.GetAsync("/api/v1/audit/export?entity_type=leave_request")).Content.ReadAsStringAsync();
        var rowsInFile = Lines(csv).Length - 1;
        var audits = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(a => a.Action == "audit.export").OrderByDescending(a => a.Id).ToListAsync());
        Assert.Equal(before + 1, audits.Count);
        var a = audits[0];
        Assert.Equal((Ids.Ada, org, "audit_log"), (a.ActorId, a.OrgId, a.EntityType));
        Assert.Contains($"\"rows\":{rowsInFile}", a.After);
        Assert.Contains("leave_request", a.After);
        Assert.DoesNotContain("audit-me-1", a.After);
        Assert.DoesNotContain("audit.export", csv); // written after the read
        // The next export lists the previous one.
        var next = await (await Ada.GetAsync("/api/v1/audit/export")).Content.ReadAsStringAsync();
        Assert.Contains(",audit.export,audit_log,export,", next);
    }

    [Fact]
    [Trait("Category", "Threat")]
    public async Task Row_cap_is_10000_newest_first_and_says_so_in_a_header()
    {
        var other = await AdminHelpers.OtherOrg(w => f.WithDb(w), "cap1"); // its own org, so other tests are not slowed
        var admin = f.ClientFor(other.AdminId);
        await f.WithDb(async db =>
        {
            for (var i = 1; i <= AuditExport.RowLimit + 5; i++)
                db.AuditLogs.Add(new AuditLog { OrgId = other.OrgId, At = DateTimeOffset.UtcNow, ActorKind = "system", Action = "bulk", EntityType = "t", EntityId = "e" + i });
            await db.SaveChangesAsync();
            return 0;
        });
        var r = await admin.GetAsync("/api/v1/audit/export");
        Assert.Equal("true", r.Headers.GetValues("X-Row-Limit-Reached").Single());
        var lines = Lines(await r.Content.ReadAsStringAsync());
        Assert.Equal(AuditExport.RowLimit + 1, lines.Length);
        Assert.EndsWith("e" + (AuditExport.RowLimit + 5), lines[1].Split(',')[4]);
        // The audit row of this export says it was cut.
        var a = await f.WithDb(db => db.AuditLogs.AsNoTracking().Where(x => x.OrgId == other.OrgId && x.Action == "audit.export").SingleAsync());
        Assert.Contains("\"truncated\":true", a.After);
    }
}
