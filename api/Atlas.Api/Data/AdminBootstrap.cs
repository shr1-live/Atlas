using System.Text.RegularExpressions;
using Atlas.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Data;

public enum BootstrapOutcome { Created, AlreadyDone, Refused, Invalid }

public record BootstrapResult(BootstrapOutcome Outcome, string Message)
{
    /// <summary>0 for Created and AlreadyDone (safe to re-run), 2 for a bad argument, 1 for a refusal.</summary>
    public int ExitCode => Outcome switch { BootstrapOutcome.Created or BootstrapOutcome.AlreadyDone => 0, BootstrapOutcome.Invalid => 2, _ => 1 };
}

/// <summary>
/// First-admin bootstrap, run by hand once after `migrate`:
///   dotnet run --project api/Atlas.Api -- bootstrap-admin --email X --supabase-user-id Y --name Z [--org-name N]
/// Creates the organisation when none exists and ONE active admin, and only when no admin exists yet (any status). It never
/// promotes an existing person and never changes an existing admin. Running it again with the same email and user id is a
/// no-op that reports success. Nothing printed is a secret (the Supabase user id is a public identifier, not a key).
/// The account must already exist in Supabase Auth: the user id is the "sub" of the person's token.
/// </summary>
public static class AdminBootstrap
{
    private static readonly Regex EmailRe = new(@"^[^\s@]+@[^\s@]+\.[^\s@]+$", RegexOptions.Compiled);
    public const string Usage = "usage: bootstrap-admin --email <address> --supabase-user-id <uuid> --name <display name> [--org-name <organisation>]";

    public record Args(string? Email, string? SupabaseUserId, string? Name, string? OrgName, string? Error);

    public static Args Parse(IReadOnlyList<string> args)
    {
        string? email = null, id = null, name = null, org = null;
        for (var i = 1; i < args.Count; i++) // args[0] is the command
        {
            var key = args[i];
            if (key is not ("--email" or "--supabase-user-id" or "--name" or "--org-name"))
                return new Args(null, null, null, null, $"unknown argument '{key}'. {Usage}");
            if (i + 1 >= args.Count || args[i + 1].StartsWith("--", StringComparison.Ordinal))
                return new Args(null, null, null, null, $"{key} needs a value. {Usage}");
            var value = args[++i];
            switch (key)
            {
                case "--email": email = value; break;
                case "--supabase-user-id": id = value; break;
                case "--name": name = value; break;
                default: org = value; break;
            }
        }
        return new Args(email, id, name, org, null);
    }

    public static async Task<BootstrapResult> RunAsync(AtlasDbContext db, Args a, TimeProvider clock, CancellationToken ct = default)
    {
        if (a.Error is not null) return new(BootstrapOutcome.Invalid, a.Error);
        var email = a.Email?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(email) || email.Length > 254 || !EmailRe.IsMatch(email))
            return new(BootstrapOutcome.Invalid, "--email must be a valid address of at most 254 characters. " + Usage);
        if (!Guid.TryParse(a.SupabaseUserId?.Trim(), out var id) || id == Guid.Empty)
            return new(BootstrapOutcome.Invalid, "--supabase-user-id must be the person's Supabase user id (a uuid). " + Usage);
        var name = string.IsNullOrWhiteSpace(a.Name) ? email.Split('@')[0] : a.Name.Trim();
        if (name.Length > 80) return new(BootstrapOutcome.Invalid, "--name must be 80 characters or fewer.");
        var orgName = string.IsNullOrWhiteSpace(a.OrgName) ? "Atlas" : a.OrgName.Trim();
        if (orgName.Length > 80) return new(BootstrapOutcome.Invalid, "--org-name must be 80 characters or fewer.");

        var admins = await db.Users.AsNoTracking().Where(u => u.Role == Roles.Admin).Select(u => new { u.Id, u.Email }).ToListAsync(ct);
        if (admins.Count > 0)
        {
            if (admins.Any(x => x.Id == id && x.Email == email))
                return new(BootstrapOutcome.AlreadyDone, $"Nothing to do: {email} is already an admin (user id {id}).");
            return new(BootstrapOutcome.Refused,
                "Refused: an admin already exists. This command only creates the first admin. Ask an existing admin to invite people in the app.");
        }
        if (await db.Users.AsNoTracking().AnyAsync(u => u.Id == id || u.Email == email, ct))
            return new(BootstrapOutcome.Refused, "Refused: a person with this user id or email already exists and is not an admin. Nobody is promoted by this command.");

        var now = clock.GetUtcNow();
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var org = await db.Orgs.OrderBy(o => o.CreatedAt).ThenBy(o => o.Id).FirstOrDefaultAsync(ct);
        var madeOrg = org is null;
        if (org is null)
        {
            org = new Org { Id = Guid.NewGuid(), Name = orgName, CreatedAt = now };
            db.Orgs.Add(org);
        }
        db.Users.Add(new User
        {
            Id = id, OrgId = org.Id, Email = email, DisplayName = name, Role = Roles.Admin, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now,
        });
        db.AuditLogs.Add(new AuditLog
        {
            OrgId = org.Id, At = now, ActorId = null, ActorKind = "system", Action = "system.bootstrap_admin", EntityType = "user", EntityId = id.ToString(),
            After = System.Text.Json.JsonSerializer.Serialize(new { role = Roles.Admin, org_created = madeOrg }),
        });
        try
        {
            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
        catch (DbUpdateException)
        {
            // another run created a person or an admin between the check and the write: the database constraints held
            await tx.RollbackAsync(CancellationToken.None);
            return new(BootstrapOutcome.Refused, "Refused: the database changed while this ran (another bootstrap or a duplicate user). Check the users table and re-run.");
        }
        return new(BootstrapOutcome.Created,
            $"Created admin {email} (user id {id}) in organisation '{org.Name}' ({org.Id}){(madeOrg ? ", a new organisation" : ", the existing organisation")}.");
    }
}
