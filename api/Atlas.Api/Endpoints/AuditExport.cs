using System.Globalization;
using System.Text;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

/// <summary>
/// Audit CSV export (A-097). Admin only, org scoped like the list. Columns are fixed and hold no secret (no before/after,
/// no IP hash, no free text of requests). The actor column is a person's display name, which a user can choose, so it is treated as untrusted. Cells that a spreadsheet could run as a formula are neutralised.
/// </summary>
public static class AuditExport
{
    public const int RowLimit = 10_000;
    public const string Header = "time_utc,actor,action,object_type,object_id,request_id";

    /// <summary>
    /// One CSV cell (RFC 4180). NUL is removed, a lone CR or CRLF becomes LF, and a cell that starts with = + - @ tab or CR gets a
    /// leading single quote (formula injection). A cell with a comma, quote or line break is wrapped in quotes.
    /// </summary>
    public static string Cell(string? raw)
    {
        if (string.IsNullOrEmpty(raw)) return "";
        var s = raw.Replace("\0", "");
        if (s.Length == 0) return "";
        var first = s.TrimStart(' ');   // a leading space does not make a formula safe in every spreadsheet
        var risky = first.Length > 0 && first[0] is '=' or '+' or '-' or '@' or '\t' or '\r';
        s = s.Replace("\r\n", "\n").Replace('\r', '\n');
        if (risky) s = "'" + s;
        return s.AsSpan().IndexOfAny(",\"\n") >= 0 || risky ? "\"" + s.Replace("\"", "\"\"") + "\"" : s;
    }

    /// <summary>A filter value kept in the audit details: at most 128 characters, so one call cannot bloat the log.</summary>
    private static string? Clip(string? v) => v is { Length: > 128 } ? v[..128] : v;

    public static string Line(params string?[] cells) => string.Join(",", cells.Select(Cell)) + "\r\n";

    public static async Task<IResult> Handle(HttpContext ctx, AtlasDbContext db, TimeProvider clock, IConfiguration cfg,
        string? entity_type, string? entity_id, CancellationToken ct)
    {
        var u = ctx.User();
        AccessRules.RequireRole(u, Roles.Admin);
        var limit = cfg.GetValue<int?>("Limits:AuditExportRows") is { } l and > 0 ? l : RowLimit;

        var q = db.AuditLogs.AsNoTracking().Where(a => a.OrgId == u.OrgId);
        if (!string.IsNullOrEmpty(entity_type)) q = q.Where(a => a.EntityType == entity_type);
        if (!string.IsNullOrEmpty(entity_id)) q = q.Where(a => a.EntityId == entity_id);
        var rows = await (from a in q.OrderByDescending(a => a.Id).Take(limit + 1)
                          join usr in db.Users.AsNoTracking() on a.ActorId equals usr.Id into g
                          from usr in g.DefaultIfEmpty()
                          orderby a.Id descending
                          select new { a.At, a.ActorKind, Name = usr != null && usr.OrgId == a.OrgId ? usr.DisplayName : null, a.Action, a.EntityType, a.EntityId, a.RequestId })
            .ToListAsync(ct);
        var truncated = rows.Count > limit;
        if (truncated) rows.RemoveAt(limit);

        var sb = new StringBuilder(Header).Append("\r\n");
        foreach (var r in rows)
            sb.Append(Line(r.At.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture),
                r.Name ?? (r.ActorKind == "user" ? "unknown" : r.ActorKind), r.Action, r.EntityType, r.EntityId, r.RequestId));

        // The export is itself audited: the count and the filter, never the data. Written after the read, so it is not in its own file.
        var now = clock.GetUtcNow();
        AdminEndpoints.Audit(db, ctx, clock, u.OrgId, u.Id, "audit.export", "audit_log", "export", null,
            new { rows = rows.Count, truncated, filter = new { entity_type = Clip(entity_type), entity_id = Clip(entity_id) } });
        await db.SaveChangesAsync(ct);

        ctx.Response.Headers.CacheControl = "no-store";
        ctx.Response.Headers.ContentDisposition = $"attachment; filename=\"atlas-audit-{now.UtcDateTime:yyyy-MM-dd}.csv\"";
        if (truncated) ctx.Response.Headers["X-Row-Limit-Reached"] = "true";
        return Results.Text(sb.ToString(), "text/csv; charset=utf-8", new UTF8Encoding(false));
    }
}
