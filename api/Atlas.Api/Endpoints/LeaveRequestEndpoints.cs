using System.Globalization;
using System.Text;
using System.Text.Json;
using Atlas.Api.Auth;
using Atlas.Api.Data;
using Atlas.Api.Domain;
using Atlas.Api.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Endpoints;

public record CreateLeaveRequestBody(string? LeaveType, string? StartDate, string? EndDate, string? HalfDay, string? Reason, string? Source);
public record RejectBody(string? Reason);
public record LeaveRequestDto(Guid Id, Guid UserId, string UserName, string LeaveType, DateOnly StartDate, DateOnly EndDate, string? HalfDay,
    decimal WorkingDays, string? Reason, string Status, string Source, Guid? ApproverId, DateTimeOffset? DecidedAt, string? DecisionNote,
    DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt, bool CanDecide = false);

/// <summary>
/// Leave requests (A-020) and the decision (A-025), all in Core: no route here is reachable by the AI service,
/// which only calls the three GET routes. Pending days are reserved on create (D-045), released on cancel or
/// reject, and moved to used on approve; every change is one SaveChanges (one transaction) with an audit row.
/// </summary>
public static class LeaveRequestEndpoints
{
    private const string Endpoint = "POST /api/v1/leave/requests";

    public static void MapLeaveRequests(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/leave/requests").WithTags("leave-requests");
        g.MapPost("/", Create).WithName("CreateLeaveRequest")
            .Produces<LeaveRequestDto>(201); // a replay of the same Idempotency-Key is also 201, with header Idempotent-Replay: true
        g.MapGet("/", List).WithName("ListLeaveRequests").Produces<Page<LeaveRequestDto>>();
        g.MapGet("/{id:guid}", Get).WithName("GetLeaveRequest").Produces<LeaveRequestDto>();
        g.MapPost("/{id:guid}/cancel", Cancel).WithName("CancelLeaveRequest").Produces<LeaveRequestDto>();
        g.MapPost("/{id:guid}/approve", Approve).WithName("ApproveLeaveRequest").Produces<LeaveRequestDto>();
        g.MapPost("/{id:guid}/reject", Reject).WithName("RejectLeaveRequest").Produces<LeaveRequestDto>();
    }

    // ---------- create ----------

    private static async Task<IResult> Create(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CreateLeaveRequestBody? body,
        [FromHeader(Name = "Idempotency-Key")] string? idempotencyKey, CancellationToken ct)
    {
        var u = ctx.User();
        var key = idempotencyKey?.Trim();
        if (string.IsNullOrEmpty(key))
            throw ApiException.BadRequest("idempotency_key_required", "Send an Idempotency-Key header.", [new ErrorDetail("Idempotency-Key", "required")]);
        if (key.Length is < LeaveRules.KeyMin or > LeaveRules.KeyMax)
            throw ApiException.BadRequest("idempotency_key_invalid", "Idempotency-Key must be 8 to 64 characters.", [new ErrorDetail("Idempotency-Key", "length")]);
        if (body is null) throw ApiException.BadRequest("bad_request", "A JSON body is required.");

        var typeCode = body.LeaveType?.Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(typeCode))
            throw ApiException.BadRequest("bad_request", "leave_type is required.", [new ErrorDetail("leave_type", "required")]);
        var s = ParseDate(body.StartDate, "start_date");
        var e = ParseDate(body.EndDate, "end_date");
        var halfDay = string.IsNullOrWhiteSpace(body.HalfDay) ? null : body.HalfDay.Trim().ToLowerInvariant();
        if (halfDay is not (null or "am" or "pm"))
            throw ApiException.BadRequest("bad_request", "half_day must be am or pm.", [new ErrorDetail("half_day", "invalid")]);
        var reason = string.IsNullOrWhiteSpace(body.Reason) ? null : body.Reason.Trim();
        if (reason is { Length: > LeaveRules.ReasonMax })
            throw ApiException.BadRequest("bad_request", "reason must be 500 characters or fewer.", [new ErrorDetail("reason", "too_long")]);
        var source = string.IsNullOrWhiteSpace(body.Source) ? LeaveSource.Web : body.Source.Trim().ToLowerInvariant();
        if (!LeaveSource.All.Contains(source))
            throw ApiException.BadRequest("bad_request", "source must be web or agent.", [new ErrorDetail("source", "invalid")]);

        // Idempotency (D-036): same key + same body = the first response; same key + other body = 409.
        var hash = LeaveRules.HashBody(typeCode, s, e, halfDay, reason, source);
        var prior = await db.Idempotency.AsNoTracking().SingleOrDefaultAsync(x => x.UserId == u.Id && x.Key == key && x.Endpoint == Endpoint, ct);
        if (prior is not null) return Replay(ctx, prior, hash);

        if (e < s) throw ApiException.BadRequest("bad_dates", "end_date must not be before start_date.", [new ErrorDetail("end_date", "before_start")]);
        if (s < DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime))
            throw ApiException.BadRequest("bad_dates", "Leave cannot start in the past.", [new ErrorDetail("start_date", "in_past")]);
        if (s.Year != e.Year)
            throw ApiException.BadRequest("bad_dates", "A request must stay inside one calendar year. Send two requests.", [new ErrorDetail("end_date", "crosses_year")]);
        if (halfDay is not null && s != e)
            throw ApiException.BadRequest("bad_dates", "A half day is one single day.", [new ErrorDetail("half_day", "needs_one_day")]);

        var type = await db.LeaveTypes.AsNoTracking().SingleOrDefaultAsync(x => x.OrgId == u.OrgId && x.Code == typeCode, ct)
                   ?? throw ApiException.BadRequest("bad_request", "Unknown leave type.", [new ErrorDetail("leave_type", "unknown")]);

        var overlap = await db.LeaveRequests.AsNoTracking().AnyAsync(r => r.UserId == u.Id
            && (r.Status == LeaveStatus.Pending || r.Status == LeaveStatus.Approved) && r.StartDate <= e && r.EndDate >= s, ct);
        if (overlap) throw new ApiException(409, "overlapping_request", "You already have a pending or approved request on these dates.");

        var holidays = await db.Holidays.AsNoTracking().Where(h => h.OrgId == u.OrgId && h.OnDate >= s && h.OnDate <= e)
            .Select(h => h.OnDate).ToListAsync(ct);
        var days = LeaveRules.Days(s, e, halfDay, holidays.ToHashSet());
        if (days <= 0) throw ApiException.BadRequest("bad_dates", "There is no working day in this range.", [new ErrorDetail("start_date", "no_working_days")]);
        if (days > type.MaxDaysPerRequest)
            throw new ApiException(422, "too_many_days", $"One request can have {type.MaxDaysPerRequest} working days at most.");

        var balance = await db.LeaveBalances.SingleOrDefaultAsync(b => b.UserId == u.Id && b.LeaveTypeId == type.Id && b.Year == s.Year, ct);
        if (balance is null || balance.EntitledDays - balance.UsedDays - balance.PendingDays < days)
            throw new ApiException(422, "insufficient_balance", "There are not enough leave days left.");

        var now = clock.GetUtcNow();
        var autoApprove = !type.NeedsApproval;
        var req = new LeaveRequest
        {
            Id = Guid.NewGuid(), OrgId = u.OrgId, UserId = u.Id, LeaveTypeId = type.Id, StartDate = s, EndDate = e, HalfDay = halfDay,
            WorkingDays = days, Reason = reason, Status = autoApprove ? LeaveStatus.Approved : LeaveStatus.Pending, Source = source,
            IdempotencyKey = key, CreatedAt = now, UpdatedAt = now,
        };
        if (autoApprove) balance.UsedDays += days; else balance.PendingDays += days;
        balance.RowVersion++;
        db.LeaveRequests.Add(req);
        Audit(db, ctx, clock, u, "leave.create", req.Id.ToString(), null, Snapshot(req));

        var dto = ToDto(req, type.Code, u.DisplayName);
        var json = JsonSerializer.Serialize(dto, JsonOptions(ctx));
        db.Idempotency.Add(new IdempotencyRecord { UserId = u.Id, Key = key, Endpoint = Endpoint, RequestHash = hash, ResponseStatus = 201, ResponseBody = json, CreatedAt = now });
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new ApiException(409, "conflict", "Your balance changed at the same moment. Try again.");
        }
        catch (DbUpdateException)
        {
            // A parallel call with the same key won the race: answer like a replay.
            db.ChangeTracker.Clear();
            var again = await db.Idempotency.AsNoTracking().SingleOrDefaultAsync(x => x.UserId == u.Id && x.Key == key && x.Endpoint == Endpoint, CancellationToken.None);
            if (again is not null) return Replay(ctx, again, hash);
            throw;
        }
        ctx.Response.Headers.Location = "/api/v1/leave/requests/" + req.Id;
        return Results.Json(dto, statusCode: 201);
    }

    private static IResult Replay(HttpContext ctx, IdempotencyRecord prior, string hash)
    {
        if (prior.RequestHash != hash)
            throw new ApiException(409, "idempotency_key_reused", "This Idempotency-Key was already used with a different request body.");
        ctx.Response.Headers["Idempotent-Replay"] = "true";
        return Results.Text(prior.ResponseBody, "application/json; charset=utf-8", Encoding.UTF8, prior.ResponseStatus);
    }

    // ---------- read ----------

    private sealed class Row
    {
        public LeaveRequest R { get; init; } = null!;
        public string Code { get; init; } = "";
        public string UserName { get; init; } = "";
        public Guid? RequesterManagerId { get; init; }
    }

    private static IQueryable<Row> Rows(AtlasDbContext db, Guid orgId) =>
        from r in db.LeaveRequests.AsNoTracking()
        join t in db.LeaveTypes on r.LeaveTypeId equals t.Id
        join p in db.Users on r.UserId equals p.Id
        where r.OrgId == orgId
        select new Row { R = r, Code = t.Code, UserName = p.DisplayName, RequesterManagerId = p.ManagerId };

    private static async Task<IResult> List(HttpContext ctx, AtlasDbContext db, string? status, string? scope, string? cursor, int? limit, CancellationToken ct)
    {
        var u = ctx.User();
        if (status is not null && !LeaveStatus.All.Contains(status))
            throw ApiException.BadRequest("bad_request", "status is not valid.", [new ErrorDetail("status", "invalid")]);
        if (scope is not (null or "mine" or "team"))
            throw ApiException.BadRequest("bad_request", "scope must be mine or team.", [new ErrorDetail("scope", "invalid")]);
        var n = Math.Clamp(limit ?? 25, 1, 50);
        DateOnly? afterDate = null;
        Guid afterId = default;
        if (cursor is not null)
        {
            try
            {
                var parts = Encoding.UTF8.GetString(Convert.FromBase64String(cursor)).Split('|');
                afterDate = DateOnly.ParseExact(parts[0], "yyyy-MM-dd", CultureInfo.InvariantCulture);
                afterId = Guid.Parse(parts[1]);
            }
            catch { throw ApiException.BadRequest("bad_request", "The cursor is not valid.", [new ErrorDetail("cursor", "invalid")]); }
        }

        var q = Rows(db, u.OrgId);
        if (scope == "mine" || u.Role == Roles.Employee) q = q.Where(x => x.R.UserId == u.Id);
        else if (u.Role == Roles.Manager) q = q.Where(x => x.R.UserId == u.Id || x.RequesterManagerId == u.Id);
        // admin: every request of the org, read only (D-008)
        if (status is not null) q = q.Where(x => x.R.Status == status);
        if (afterDate is { } d) q = q.Where(x => x.R.StartDate < d || (x.R.StartDate == d && x.R.Id.CompareTo(afterId) < 0));
        var rows = await q.OrderByDescending(x => x.R.StartDate).ThenByDescending(x => x.R.Id).Take(n + 1).ToListAsync(ct);
        string? next = null;
        if (rows.Count > n)
        {
            rows.RemoveAt(n);
            var last = rows[^1].R;
            next = Convert.ToBase64String(Encoding.UTF8.GetBytes(last.StartDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "|" + last.Id));
        }
        return Results.Ok(new Page<LeaveRequestDto>(rows.Select(x => ToDto(x.R, x.Code, x.UserName, CanDecide(u, x.R, x.RequesterManagerId))).ToList(), next));
    }

    private static async Task<IResult> Get(Guid id, HttpContext ctx, AtlasDbContext db, CancellationToken ct)
    {
        var u = ctx.User();
        var row = await Rows(db, u.OrgId).SingleOrDefaultAsync(x => x.R.Id == id, ct);
        if (row is null || !AccessRules.CanSeePerson(u, row.R.UserId, row.R.OrgId, row.RequesterManagerId)) throw ApiException.NotFound();
        return Results.Ok(ToDto(row.R, row.Code, row.UserName, CanDecide(u, row.R, row.RequesterManagerId)));
    }

    // ---------- cancel, approve, reject ----------

    private sealed record Loaded(LeaveRequest R, string Code, string UserName, Guid? RequesterManagerId);

    private static async Task<Loaded?> Load(AtlasDbContext db, Guid orgId, Guid id, CancellationToken ct)
    {
        var req = await db.LeaveRequests.AsNoTracking().SingleOrDefaultAsync(r => r.Id == id && r.OrgId == orgId, ct);
        if (req is null) return null;
        var requester = await db.Users.AsNoTracking().SingleAsync(x => x.Id == req.UserId, ct);
        var type = await db.LeaveTypes.AsNoTracking().SingleAsync(x => x.Id == req.LeaveTypeId, ct);
        return new Loaded(req, type.Code, requester.DisplayName, requester.ManagerId);
    }

    /// <summary>Owner only, pending only. Anyone else gets 404 (the request is not theirs to act on; D-005).</summary>
    private static async Task<IResult> Cancel(Guid id, HttpContext ctx, AtlasDbContext db, TimeProvider clock, CancellationToken ct)
    {
        var u = ctx.User();
        var l = await Load(db, u.OrgId, id, ct);
        if (l is null || l.R.UserId != u.Id) throw ApiException.NotFound();
        return await Move(ctx, db, clock, u, l, LeaveStatus.Cancelled, "leave.cancel", null, ct);
    }

    private static Task<IResult> Approve(Guid id, HttpContext ctx, AtlasDbContext db, TimeProvider clock, CancellationToken ct) =>
        Decide(id, ctx, db, clock, LeaveStatus.Approved, "leave.approve", null, ct);

    private static Task<IResult> Reject(Guid id, RejectBody? body, HttpContext ctx, AtlasDbContext db, TimeProvider clock, CancellationToken ct)
    {
        AccessRules.RequireRole(ctx.User(), Roles.Manager, Roles.Admin);
        var note = body?.Reason?.Trim();
        if (note is null || note.Length < LeaveRules.NoteMin || note.Length > LeaveRules.NoteMax)
            throw ApiException.BadRequest("reason_required", "A reason of 5 to 500 characters is required.", [new ErrorDetail("reason", "length_5_500")]);
        return Decide(id, ctx, db, clock, LeaveStatus.Rejected, "leave.reject", note, ct);
    }

    /// <summary>
    /// D-002 / D-005: employees get 403; a manager who cannot see the request gets 404; the requester gets 403
    /// (never self); an admin gets 403 unless the requester has no manager. Refused attempts are audited too.
    /// </summary>
    private static async Task<IResult> Decide(Guid id, HttpContext ctx, AtlasDbContext db, TimeProvider clock, string to, string action, string? note, CancellationToken ct)
    {
        var u = ctx.User();
        try
        {
            AccessRules.RequireRole(u, Roles.Manager, Roles.Admin);
            var l = await Load(db, u.OrgId, id, ct);
            if (l is null || !AccessRules.CanSeePerson(u, l.R.UserId, l.R.OrgId, l.RequesterManagerId)) throw ApiException.NotFound();
            var why = LeaveRules.WhyNotApprover(u.Id, u.Role, l.R.UserId, l.RequesterManagerId);
            if (why is not null) throw ApiException.Forbidden(why, why == "self_approval" ? "You cannot decide your own request." : "Only the requester's manager can decide this request.");
            return await Move(ctx, db, clock, u, l, to, action, note, ct);
        }
        catch (ApiException ex) when (ex.Status is 403 or 404 or 409)
        {
            await AuditRefusal(db, ctx, clock, u, action, id, ex, ct);
            throw;
        }
    }

    /// <summary>
    /// One transaction. The first statement is a compare-and-set on the request (status must still be pending): it takes
    /// the row lock, so of two simultaneous decisions only one gets a row back and the other gets 409. Only after that
    /// gate are the balance and the audit and outbox rows written (balance with SQL deltas, never from a stale read).
    /// </summary>
    private static async Task<IResult> Move(HttpContext ctx, AtlasDbContext db, TimeProvider clock, CurrentUser u, Loaded l, string to, string action, string? note, CancellationToken ct)
    {
        var r = l.R;
        if (!LeaveRules.CanMove(r.Status, to))
            throw new ApiException(409, "not_pending", "This request is not pending any more.");
        var before = Snapshot(r);
        var now = clock.GetUtcNow();
        var days = r.WorkingDays;
        var id = r.Id;
        var decided = to != LeaveStatus.Cancelled;
        Guid? approver = decided ? u.Id : null;
        DateTimeOffset? decidedAt = decided ? now : null;
        var year = r.StartDate.Year;
        var used = to == LeaveStatus.Approved ? days : 0m;

        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var won = await db.LeaveRequests.Where(x => x.Id == id && x.Status == LeaveStatus.Pending).ExecuteUpdateAsync(s => s
            .SetProperty(x => x.Status, to).SetProperty(x => x.UpdatedAt, now).SetProperty(x => x.RowVersion, x => x.RowVersion + 1)
            .SetProperty(x => x.ApproverId, approver).SetProperty(x => x.DecidedAt, decidedAt).SetProperty(x => x.DecisionNote, note), ct);
        if (won == 0) throw new ApiException(409, "not_pending", "This request is not pending any more.");

        var moved = await db.LeaveBalances.Where(b => b.UserId == r.UserId && b.LeaveTypeId == r.LeaveTypeId && b.Year == year).ExecuteUpdateAsync(s => s
            .SetProperty(b => b.PendingDays, b => b.PendingDays - days).SetProperty(b => b.UsedDays, b => b.UsedDays + used)
            .SetProperty(b => b.RowVersion, b => b.RowVersion + 1), ct);
        if (moved != 1) throw new ApiException(409, "balance_missing", "The leave balance of this request is missing.");

        r.Status = to;
        r.UpdatedAt = now;
        r.RowVersion++;
        r.ApproverId = approver;
        r.DecidedAt = decidedAt;
        r.DecisionNote = note;
        if (decided)
        {
            db.Outbox.Add(new OutboxMessage
            {
                OrgId = r.OrgId, CreatedAt = now, Kind = "leave.decision", RecipientId = r.UserId, EntityType = "leave_request", EntityId = r.Id.ToString(),
                Payload = JsonSerializer.Serialize(new { status = to, decided_by = u.Id, note }), Status = "would_send",
            });
        }
        Audit(db, ctx, clock, u, action, r.Id.ToString(), before, Snapshot(r));
        await db.SaveChangesAsync(ct); // only inserts are pending (outbox, audit); r and the balance were written above
        await tx.CommitAsync(ct);
        return Results.Ok(ToDto(r, l.Code, l.UserName));
    }

    // ---------- helpers ----------

    private static DateOnly ParseDate(string? v, string field)
    {
        if (!DateOnly.TryParseExact(v, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d))
            throw ApiException.BadRequest("bad_dates", $"{field} must be a date like 2027-01-12.", [new ErrorDetail(field, "invalid_date")]);
        return d;
    }

    private static string Snapshot(LeaveRequest r) =>
        JsonSerializer.Serialize(new { status = r.Status, working_days = r.WorkingDays, start_date = r.StartDate.ToString("yyyy-MM-dd"), end_date = r.EndDate.ToString("yyyy-MM-dd") });

    private static void Audit(AtlasDbContext db, HttpContext ctx, TimeProvider clock, CurrentUser u, string action, string entityId, string? before, string? after) =>
        db.AuditLogs.Add(new AuditLog
        {
            OrgId = u.OrgId, At = clock.GetUtcNow(), ActorId = u.Id, ActorKind = "user", Action = action, EntityType = "leave_request",
            EntityId = entityId, RequestId = RequestIds.Resolve(ctx), Before = before, After = after,
        });

    private static async Task AuditRefusal(AtlasDbContext db, HttpContext ctx, TimeProvider clock, CurrentUser u, string action, Guid id, ApiException ex, CancellationToken ct)
    {
        try
        {
            db.ChangeTracker.Clear();
            Audit(db, ctx, clock, u, action + "_refused", id.ToString(), null, JsonSerializer.Serialize(new { result = ex.Status, code = ex.Code }));
            await db.SaveChangesAsync(ct);
        }
        catch
        {
            // the original refusal is what the caller must see
        }
    }

    private static JsonSerializerOptions JsonOptions(HttpContext ctx) =>
        ctx.RequestServices.GetRequiredService<Microsoft.Extensions.Options.IOptions<Microsoft.AspNetCore.Http.Json.JsonOptions>>().Value.SerializerOptions;

    /// <summary>
    /// can_decide (docs/SETUP-API.md): the same rule as the approve and reject routes (role, sight, LeaveRules.WhyNotApprover), and only
    /// while the request is pending. Every other response (create, cancel, approve, reject) is never pending for a possible decider, so false.
    /// </summary>
    internal static bool CanDecide(CurrentUser u, LeaveRequest r, Guid? requesterManagerId) =>
        r.Status == LeaveStatus.Pending && u.Role is Roles.Manager or Roles.Admin
        && AccessRules.CanSeePerson(u, r.UserId, r.OrgId, requesterManagerId)
        && LeaveRules.WhyNotApprover(u.Id, u.Role, r.UserId, requesterManagerId) is null;

    private static LeaveRequestDto ToDto(LeaveRequest r, string code, string userName, bool canDecide = false) =>
        new(r.Id, r.UserId, userName, code, r.StartDate, r.EndDate, r.HalfDay, r.WorkingDays, r.Reason, r.Status, r.Source, r.ApproverId,
            r.DecidedAt, r.DecisionNote, r.CreatedAt, r.UpdatedAt, canDecide);
}
