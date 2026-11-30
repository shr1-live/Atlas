using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Atlas.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Data;

/// <summary>
/// Loads the synthetic data written by scripts/seed.py (A-006). The JSON files in Atlas.Api/Seed are copies of
/// its output for --env local (orgs, departments, people, leave_types, leave_balances, leave_requests,
/// public_holidays); nothing is invented here, only mapped:
///  - ids: the seed uses text ids, the schema uses uuids, so each id becomes a stable UUIDv5.
///  - leave_types: name -> code; display name is the capitalised code; max_days_per_request = default_days;
///    needs_approval = true (every seeded request goes through approval).
///  - leave_balances: pending_days = sum of the seeded pending requests of that person and type.
///  - departments: slug = lower-case name.
/// To make a seeded person able to sign in, give the person's real Supabase auth user id in a map file
/// (env ATLAS_SEED_AUTH_IDS, JSON {"eva@example.com": "uuid"}). Without it the ids are the UUIDv5 values.
/// The seeder is idempotent (upsert by key) and is run by CI or by hand, never by the running service.
/// </summary>
public class Seeder(AtlasDbContext db, string? seedDir = null, IReadOnlyDictionary<string, Guid>? authIds = null)
{
    private static readonly Guid Namespace = Guid.Parse("6f1a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b");
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    public static Guid IdFor(string kind, string key)
    {
        var ns = Namespace.ToByteArray();
        SwapGuidByteOrder(ns);
        var name = Encoding.UTF8.GetBytes(kind + ":" + key);
        var hash = SHA1.HashData([.. ns, .. name]);
        var g = new byte[16];
        Array.Copy(hash, g, 16);
        g[6] = (byte)((g[6] & 0x0F) | 0x50);
        g[8] = (byte)((g[8] & 0x3F) | 0x80);
        SwapGuidByteOrder(g);
        return new Guid(g);
    }

    private static void SwapGuidByteOrder(byte[] b)
    {
        (b[0], b[3]) = (b[3], b[0]);
        (b[1], b[2]) = (b[2], b[1]);
        (b[4], b[5]) = (b[5], b[4]);
        (b[6], b[7]) = (b[7], b[6]);
    }

    private record SOrg(string Id, string Name);
    private record SDept(string Id, string Name, string Org_Id);
    private record SPerson(string Id, string Name, string Email, string Role, string Department_Id, string? Manager_Id);
    private record SType(string Id, string Name, decimal Default_Days);
    private record SBalance(string Person_Id, string Leave_Type, int Year, decimal Total_Days, decimal Used_Days);
    private record SRequest(string Person_Id, string Leave_Type, string Status, decimal Days);
    private record SHoliday(string Org_Id, string On_Date, string Name, string Region);

    private List<T> Load<T>(string name)
    {
        var file = name + ".json";
        string text;
        if (!string.IsNullOrEmpty(seedDir))
            text = File.ReadAllText(Path.Combine(seedDir, file), Encoding.UTF8);
        else
        {
            var asm = typeof(Seeder).Assembly;
            var res = asm.GetManifestResourceNames().Single(n => n.EndsWith("." + file, StringComparison.Ordinal));
            using var s = asm.GetManifestResourceStream(res)!;
            using var r = new StreamReader(s, Encoding.UTF8);
            text = r.ReadToEnd();
        }
        return JsonSerializer.Deserialize<List<T>>(text, Json)
               ?? throw new InvalidOperationException(file + " is empty");
    }

    public async Task<IReadOnlyDictionary<string, int>> RunAsync(CancellationToken ct = default)
    {
        var now = DateTimeOffset.UtcNow;
        var orgs = Load<SOrg>("orgs");
        var depts = Load<SDept>("departments");
        var people = Load<SPerson>("people");
        var types = Load<SType>("leave_types");
        var balances = Load<SBalance>("leave_balances");
        var requests = Load<SRequest>("leave_requests");
        var holidays = Load<SHoliday>("public_holidays");

        Guid PersonId(SPerson p) => authIds is not null && authIds.TryGetValue(p.Email, out var real) ? real : IdFor("person", p.Id);
        var personIds = people.ToDictionary(p => p.Id, PersonId);

        foreach (var o in orgs)
            await Upsert(db.Orgs, IdFor("org", o.Id), () => new Org { Id = IdFor("org", o.Id), Name = o.Name, CreatedAt = now }, x => x.Name = o.Name, ct);
        await db.SaveChangesAsync(ct);

        foreach (var d in depts)
        {
            var id = IdFor("dept", d.Id);
            await Upsert(db.Departments, id, () => new Department { Id = id, OrgId = IdFor("org", d.Org_Id), Slug = d.Name.ToLowerInvariant(), Name = d.Name },
                x => { x.Name = d.Name; x.Slug = d.Name.ToLowerInvariant(); }, ct);
        }
        await db.SaveChangesAsync(ct);

        var orgId = IdFor("org", orgs[0].Id);
        // people first without managers, then link managers (a self-referencing foreign key)
        foreach (var p in people)
        {
            var id = personIds[p.Id];
            await Upsert(db.Users, id, () => new User
            {
                Id = id, OrgId = orgId, Email = p.Email, DisplayName = p.Name, Role = p.Role, Status = UserStatus.Active, CreatedAt = now, UpdatedAt = now,
            }, x => { x.Email = p.Email; x.DisplayName = p.Name; x.Role = p.Role; x.UpdatedAt = now; }, ct);
        }
        await db.SaveChangesAsync(ct);
        foreach (var p in people)
        {
            var u = await db.Users.FindAsync([personIds[p.Id]], ct);
            u!.ManagerId = p.Manager_Id is null ? null : personIds[p.Manager_Id];
        }
        await db.SaveChangesAsync(ct);

        foreach (var p in people)
        {
            var uid = personIds[p.Id];
            var did = IdFor("dept", p.Department_Id);
            if (await db.UserDepartments.FindAsync([uid, did], ct) is null)
                db.UserDepartments.Add(new UserDepartment { UserId = uid, DepartmentId = did, OrgId = orgId });
        }

        foreach (var t in types)
        {
            var id = IdFor("leave_type", t.Id);
            var name = char.ToUpperInvariant(t.Name[0]) + t.Name[1..];
            await Upsert(db.LeaveTypes, id, () => new LeaveType
            {
                Id = id, OrgId = orgId, Code = t.Name, Name = name, MaxDaysPerRequest = (int)t.Default_Days, NeedsApproval = true,
            }, x => { x.Code = t.Name; x.Name = name; x.MaxDaysPerRequest = (int)t.Default_Days; }, ct);
        }
        await db.SaveChangesAsync(ct);

        var typeByName = types.ToDictionary(t => t.Name, t => IdFor("leave_type", t.Id));
        foreach (var b in balances)
        {
            var uid = personIds[b.Person_Id];
            var tid = typeByName[b.Leave_Type];
            var pending = requests.Where(r => r.Person_Id == b.Person_Id && r.Leave_Type == b.Leave_Type && r.Status == "pending").Sum(r => r.Days);
            var row = await db.LeaveBalances.FindAsync([uid, tid, b.Year], ct);
            if (row is null)
                db.LeaveBalances.Add(new LeaveBalance { UserId = uid, LeaveTypeId = tid, Year = b.Year, OrgId = orgId, EntitledDays = b.Total_Days, UsedDays = b.Used_Days, PendingDays = pending });
            else
            {
                row.EntitledDays = b.Total_Days; row.UsedDays = b.Used_Days; row.PendingDays = pending;
            }
        }

        foreach (var h in holidays)
        {
            var date = DateOnly.ParseExact(h.On_Date, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            var row = await db.Holidays.FindAsync([orgId, date, h.Region], ct);
            if (row is null) db.Holidays.Add(new Holiday { OrgId = orgId, OnDate = date, Name = h.Name, Region = h.Region });
            else row.Name = h.Name;
        }
        await db.SaveChangesAsync(ct);

        return new Dictionary<string, int>
        {
            ["orgs"] = orgs.Count, ["departments"] = depts.Count, ["users"] = people.Count, ["leave_types"] = types.Count,
            ["leave_balances"] = balances.Count, ["holidays"] = holidays.Count,
        };
    }

    private async Task Upsert<T>(DbSet<T> set, Guid id, Func<T> create, Action<T> update, CancellationToken ct) where T : class
    {
        var existing = await set.FindAsync([id], ct);
        if (existing is null) set.Add(create());
        else update(existing);
    }

    public static IReadOnlyDictionary<string, Guid>? LoadAuthIds(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return null;
        var map = JsonSerializer.Deserialize<Dictionary<string, Guid>>(File.ReadAllText(path))
                  ?? throw new InvalidOperationException("auth id map is empty");
        return map;
    }
}
