using System.Net;
using System.Net.Http.Json;
using Atlas.Api.Email;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace Atlas.Tests;

public sealed class FakeInviteSender(bool result = true, bool throws = false) : IInviteEmailSender
{
    public List<InviteEmail> Sent { get; } = [];
    public Task<bool> SendAsync(InviteEmail invite, CancellationToken ct)
    {
        Sent.Add(invite);
        if (throws) throw new InvalidOperationException("boom " + invite.To);
        return Task.FromResult(result);
    }
}

/// <summary>A typed logger that writes into the same capture the app uses.</summary>
public sealed class CaptureLogger<T>(CapturedLogs logs) : Microsoft.Extensions.Logging.ILogger<T>
{
    public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
    public bool IsEnabled(Microsoft.Extensions.Logging.LogLevel logLevel) => true;
    public void Log<TState>(Microsoft.Extensions.Logging.LogLevel logLevel, Microsoft.Extensions.Logging.EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
        logs.Log(logLevel, eventId, state, exception, formatter);
}

/// <summary>Invite e-mail: pluggable sender, sent after the invite is saved, never fails the request, never logs the token.</summary>
public class InviteEmailTests
{
    private static Task<HttpResponseMessage> Approve(AtlasFactory f, Guid id) =>
        f.ClientFor(Ids.Ada).PostAsJsonAsync($"/api/v1/access-requests/{id}/approve", new { role = "employee", departments = new[] { "engineering" } });

    private static async Task<Guid> Request(AtlasFactory f, string email)
    {
        var r = await f.CreateClient().PostAsJsonAsync("/api/v1/access-requests", new { email, full_name = "Mail Person" });
        Assert.Equal(HttpStatusCode.Accepted, r.StatusCode);
        return await f.WithDb(db => db.AccessRequests.Where(x => x.Email == email).Select(x => x.Id).SingleAsync());
    }

    [Fact]
    public async Task Approve_sends_one_email_with_the_token_and_reports_email_sent()
    {
        var fake = new FakeInviteSender();
        using var f = new AtlasFactory { EmailSender = fake };
        var id = await Request(f, "mail.approve@example.com");
        var r = await Approve(f, id);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        Assert.True(j.GetProperty("email_sent").GetBoolean());
        var sent = Assert.Single(fake.Sent);
        Assert.Equal("mail.approve@example.com", sent.To);
        Assert.Equal(j.GetProperty("token").GetString(), sent.Token);
    }

    [Fact]
    public async Task Create_invite_sends_one_email()
    {
        var fake = new FakeInviteSender();
        using var f = new AtlasFactory { EmailSender = fake };
        var r = await f.ClientFor(Ids.Ada).PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("mail.create@example.com"));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        Assert.True((await AdminHelpers.Json(r)).GetProperty("email_sent").GetBoolean());
        Assert.Single(fake.Sent);
    }

    [Fact]
    public async Task Default_sender_is_off_so_nothing_is_sent_email_sent_is_false_and_the_token_is_still_returned()
    {
        using var f = new AtlasFactory();
        var r = await f.ClientFor(Ids.Ada).PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("mail.off@example.com"));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        Assert.False(j.GetProperty("email_sent").GetBoolean());
        var token = j.GetProperty("token").GetString()!;
        Assert.NotEmpty(token);
        Assert.DoesNotContain(token, f.Logs.All);
        Assert.Contains("not sent", f.Logs.All);
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public async Task A_failing_sender_keeps_the_invite_and_does_not_fail_the_request(bool result, bool throws)
    {
        var fake = new FakeInviteSender(result, throws);
        using var f = new AtlasFactory { EmailSender = fake };
        var id = await Request(f, $"mail.fail.{(throws ? "throw" : "false")}@example.com");
        var r = await Approve(f, id);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        Assert.False(j.GetProperty("email_sent").GetBoolean());
        var token = j.GetProperty("token").GetString()!;
        var inviteId = j.GetProperty("id").GetGuid();
        Assert.Equal(1, await f.WithDb(db => db.Invites.CountAsync(i => i.Id == inviteId)));
        Assert.DoesNotContain(token, f.Logs.All);
    }

    [Fact]
    public async Task Smtp_failure_keeps_the_invite_and_logs_the_error_type_but_never_the_token_address_or_password()
    {
        var logs = new CapturedLogs();
        var opts = new EmailOptions { AppBaseUrl = "https://atlas.example.com", Smtp = new SmtpOptions { Host = "127.0.0.1", Port = 1, User = "u", From = "atlas@example.com", Password = "s3cret-pass" } };
        var real = new SmtpInviteEmailSender(Options.Create(opts), new CaptureLogger<SmtpInviteEmailSender>(logs));
        using var f = new AtlasFactory { EmailSender = real };
        var r = await f.ClientFor(Ids.Ada).PostAsJsonAsync("/api/v1/admin/invites", AdminHelpers.Invite("mail.smtp@example.com"));
        Assert.Equal(HttpStatusCode.Created, r.StatusCode);
        var j = await AdminHelpers.Json(r);
        Assert.False(j.GetProperty("email_sent").GetBoolean());
        var all = logs.All + f.Logs.All;
        Assert.Contains("failed", logs.All);
        Assert.DoesNotContain(j.GetProperty("token").GetString()!, all);
        Assert.DoesNotContain("s3cret-pass", all);
        Assert.DoesNotContain("mail.smtp@example.com", all);
    }

    [Fact]
    public async Task Request_access_stays_the_same_202_body_and_never_sends_mail()
    {
        var fake = new FakeInviteSender();
        using var f = new AtlasFactory { EmailSender = fake };
        var a = await f.CreateClient().PostAsJsonAsync("/api/v1/access-requests", new { email = "someone.new@example.com", full_name = "A" });
        var b = await f.CreateClient().PostAsJsonAsync("/api/v1/access-requests", new { email = "ada@example.com", full_name = "A" });
        Assert.Equal(HttpStatusCode.Accepted, a.StatusCode);
        Assert.Equal(HttpStatusCode.Accepted, b.StatusCode);
        Assert.Equal(await a.Content.ReadAsStringAsync(), await b.Content.ReadAsStringAsync());
        Assert.Empty(fake.Sent);
    }

    [Fact]
    public void Link_puts_the_token_in_the_fragment_not_the_query()
    {
        var link = InviteLink.Build("https://atlas.example.com/", "ab-_cd+/=");
        Assert.StartsWith("https://atlas.example.com/accept-invite#token=", link);
        Assert.DoesNotContain("?", link);
        Assert.Equal("ab-_cd%2B%2F%3D", new Uri(link).Fragment["#token=".Length..]);
    }

    [Theory]
    [InlineData(null, 587, "u", "a@x.com", "https://app.example.com", false)]
    [InlineData("smtp.example.com", 587, "u", "a@x.com", "https://app.example.com", true)]
    [InlineData("smtp.example.com", 0, "u", "a@x.com", "https://app.example.com", false)]
    [InlineData("smtp.example.com", 587, "", "a@x.com", "https://app.example.com", false)]
    [InlineData("smtp.example.com", 587, "u", null, "https://app.example.com", false)]
    [InlineData("smtp.example.com", 587, "u", "a@x.com", null, false)]
    [InlineData("smtp.example.com", 587, "u", "a@x.com", "not a url", false)]
    public void Smtp_is_enabled_only_when_every_setting_is_present(string? host, int port, string? user, string? from, string? baseUrl, bool expected)
    {
        var o = new EmailOptions { AppBaseUrl = baseUrl, Smtp = new SmtpOptions { Host = host, Port = port, User = user, From = from } };
        Assert.Equal(expected, o.SmtpEnabled);
    }
}
