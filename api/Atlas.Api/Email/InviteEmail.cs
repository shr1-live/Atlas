using System.Net;
using System.Net.Mail;
using Microsoft.Extensions.Options;

namespace Atlas.Api.Email;

/// <summary>
/// Section "Email". Sending is on only when Smtp Host, Port, User and From and AppBaseUrl are all set. The password comes only from
/// Email__Smtp__Password and is never logged. With no settings the NoOp sender is used (the admin copies the link by hand).
/// </summary>
public class EmailOptions
{
    public const string Section = "Email";
    /// <summary>Public https address of the web app. The invite link is built from it: {AppBaseUrl}/accept-invite#token=...</summary>
    public string? AppBaseUrl { get; set; }
    public SmtpOptions Smtp { get; set; } = new();

    public bool SmtpEnabled =>
        !string.IsNullOrWhiteSpace(Smtp.Host) && Smtp.Port is > 0 and <= 65535 && !string.IsNullOrWhiteSpace(Smtp.User)
        && !string.IsNullOrWhiteSpace(Smtp.From) && Uri.TryCreate(AppBaseUrl, UriKind.Absolute, out var u) && u.Scheme is "https" or "http";
}

public class SmtpOptions
{
    public string? Host { get; set; }
    public int Port { get; set; }
    public string? User { get; set; }
    public string? Password { get; set; }
    public string? From { get; set; }
}

public sealed record InviteEmail(string To, string Role, DateTimeOffset ExpiresAt, string Token);

/// <summary>Sends the invite e-mail. Returns true only when a message was handed to the mail server. Never throws for a delivery problem.</summary>
public interface IInviteEmailSender
{
    Task<bool> SendAsync(InviteEmail invite, CancellationToken ct);
}

public static class InviteLink
{
    /// <summary>The token goes in the URL fragment, which a browser never sends to a server, so it stays out of access logs.</summary>
    public static string Build(string appBaseUrl, string token) => $"{appBaseUrl.TrimEnd('/')}/accept-invite#token={Uri.EscapeDataString(token)}";
}

/// <summary>Default: no mail is sent. Logs only that nothing was sent, never the token or the address.</summary>
public sealed class NoOpInviteEmailSender(ILogger<NoOpInviteEmailSender> log) : IInviteEmailSender
{
    public Task<bool> SendAsync(InviteEmail invite, CancellationToken ct)
    {
        log.LogInformation("Invite e-mail not sent: e-mail is not configured. The admin must pass the link on.");
        return Task.FromResult(false);
    }
}

/// <summary>SMTP through the .NET BCL only (no extra package). Logs the exception type on failure, never its message (it may hold the address or server text).</summary>
public sealed class SmtpInviteEmailSender(IOptions<EmailOptions> options, ILogger<SmtpInviteEmailSender> log) : IInviteEmailSender
{
    public async Task<bool> SendAsync(InviteEmail invite, CancellationToken ct)
    {
        var o = options.Value;
        try
        {
            var link = InviteLink.Build(o.AppBaseUrl!, invite.Token);
            using var msg = new MailMessage(o.Smtp.From!, invite.To)
            {
                Subject = "You are invited to Atlas",
                Body = $"An admin invited you to Atlas as {invite.Role}.\r\n\r\nOpen this link and sign in with this email address:\r\n{link}\r\n\r\n"
                       + $"The link works once and expires on {invite.ExpiresAt:yyyy-MM-dd}.\r\nIf you did not expect this, ignore this email.",
                IsBodyHtml = false,
            };
            using var client = new SmtpClient(o.Smtp.Host!, o.Smtp.Port)
            {
                EnableSsl = true,
                Timeout = 10_000,
                Credentials = new NetworkCredential(o.Smtp.User, o.Smtp.Password ?? ""),
            };
            await client.SendMailAsync(msg, ct);
            log.LogInformation("Invite e-mail sent.");
            return true;
        }
        catch (Exception ex)
        {
            log.LogWarning("Invite e-mail failed ({ErrorType}). The invite is kept.", ex.GetType().Name);
            return false;
        }
    }
}

public static class EmailSetup
{
    public static IServiceCollection AddAtlasEmail(this IServiceCollection services, IConfiguration config)
    {
        services.Configure<EmailOptions>(config.GetSection(EmailOptions.Section));
        var enabled = config.GetSection(EmailOptions.Section).Get<EmailOptions>()?.SmtpEnabled ?? false;
        if (enabled) services.AddSingleton<IInviteEmailSender, SmtpInviteEmailSender>();
        else services.AddSingleton<IInviteEmailSender, NoOpInviteEmailSender>();
        return services;
    }
}
