using System.Security.Cryptography;
using System.Text;

namespace Atlas.Api.Domain;

/// <summary>Pure leave rules (A-020, A-025): legal status moves, who may decide, and the request hash for idempotency.</summary>
public static class LeaveRules
{
    public const int ReasonMax = 500;
    public const int NoteMin = 5;
    public const int NoteMax = 500;
    public const int KeyMin = 8;
    public const int KeyMax = 64;

    /// <summary>Only pending requests move; approved, rejected and cancelled are final (cancelling approved leave is a COULD, D-061).</summary>
    public static bool CanMove(string from, string to) =>
        from == LeaveStatus.Pending && to is LeaveStatus.Approved or LeaveStatus.Rejected or LeaveStatus.Cancelled;

    /// <summary>
    /// D-002: the requester's manager decides, never the requester. An admin decides only when the requester
    /// has no manager. Returns null when allowed, otherwise the error code of the 403.
    /// </summary>
    public static string? WhyNotApprover(Guid actorId, string actorRole, Guid requesterId, Guid? requesterManagerId)
    {
        if (actorId == requesterId) return "self_approval";
        if (requesterManagerId == actorId && actorRole is Roles.Manager or Roles.Admin) return null;
        if (actorRole == Roles.Admin && requesterManagerId is null) return null;
        return "not_approver";
    }

    /// <summary>Stable hash of the meaningful fields of a create call (same fields = same body).</summary>
    public static string HashBody(string leaveType, DateOnly start, DateOnly end, string? halfDay, string? reason, string source)
    {
        var canonical = string.Join("\n", leaveType.Trim().ToLowerInvariant(), start.ToString("yyyy-MM-dd"), end.ToString("yyyy-MM-dd"),
            halfDay ?? "", reason?.Trim() ?? "", source);
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant();
    }

    /// <summary>Half day needs one single day; otherwise the number of working days. Returns 0 when no working day is in the range.</summary>
    public static decimal Days(DateOnly start, DateOnly end, string? halfDay, IReadOnlySet<DateOnly> holidays)
    {
        var n = WorkingDays.Count(start, end, holidays);
        if (halfDay is not null) return n == 1 && start == end ? 0.5m : 0m;
        return n;
    }
}
