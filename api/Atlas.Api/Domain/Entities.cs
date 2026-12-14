namespace Atlas.Api.Domain;

public static class Roles
{
    public const string Employee = "employee";
    public const string Manager = "manager";
    public const string Admin = "admin";
    public static readonly string[] All = [Employee, Manager, Admin];
}

public static class UserStatus
{
    public const string Invited = "invited";
    public const string Active = "active";
    public const string Disabled = "disabled";
}

public class Org
{
    public Guid Id { get; set; }
    public string Name { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
}

public class Department
{
    public Guid Id { get; set; }
    public Guid OrgId { get; set; }
    public string Slug { get; set; } = "";
    public string Name { get; set; } = "";
}

/// <summary>A person. The id equals the Supabase auth user id (the JWT "sub").</summary>
public class User
{
    public Guid Id { get; set; }
    public Guid OrgId { get; set; }
    public string Email { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string Role { get; set; } = Roles.Employee;
    public Guid? ManagerId { get; set; }
    public string Status { get; set; } = UserStatus.Active;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public class UserDepartment
{
    public Guid UserId { get; set; }
    public Guid DepartmentId { get; set; }
    public Guid OrgId { get; set; }
}

public class LeaveType
{
    public Guid Id { get; set; }
    public Guid OrgId { get; set; }
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public int MaxDaysPerRequest { get; set; }
    public bool NeedsApproval { get; set; }
}

public class LeaveBalance
{
    public Guid UserId { get; set; }
    public Guid LeaveTypeId { get; set; }
    public int Year { get; set; }
    public Guid OrgId { get; set; }
    public decimal EntitledDays { get; set; }
    public decimal UsedDays { get; set; }
    public decimal PendingDays { get; set; }
    /// <summary>Optimistic concurrency token, raised by one on every update.</summary>
    public long RowVersion { get; set; }
}

public class Holiday
{
    public Guid OrgId { get; set; }
    public DateOnly OnDate { get; set; }
    public string Name { get; set; } = "";
    public string Region { get; set; } = "national";
}

public class AuditLog
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public DateTimeOffset At { get; set; }
    public Guid? ActorId { get; set; }
    public string ActorKind { get; set; } = "user";
    public string Action { get; set; } = "";
    public string EntityType { get; set; } = "";
    public string EntityId { get; set; } = "";
    public string? RequestId { get; set; }
    public Guid? AgentRunId { get; set; }
    public string? Before { get; set; }
    public string? After { get; set; }
    public string? IpHash { get; set; }
}

public static class LeaveStatus
{
    public const string Pending = "pending";
    public const string Approved = "approved";
    public const string Rejected = "rejected";
    public const string Cancelled = "cancelled";
    public static readonly string[] All = [Pending, Approved, Rejected, Cancelled];
}

public static class LeaveSource
{
    public const string Web = "web";
    public const string Agent = "agent";
    public static readonly string[] All = [Web, Agent];
}

/// <summary>A leave request (doc 02). Pending days of the balance are reserved while it is pending (D-045).</summary>
public class LeaveRequest
{
    public Guid Id { get; set; }
    public Guid OrgId { get; set; }
    public Guid UserId { get; set; }
    public Guid LeaveTypeId { get; set; }
    public DateOnly StartDate { get; set; }
    public DateOnly EndDate { get; set; }
    public string? HalfDay { get; set; }
    public decimal WorkingDays { get; set; }
    public string? Reason { get; set; }
    public string Status { get; set; } = LeaveStatus.Pending;
    public string Source { get; set; } = LeaveSource.Web;
    public Guid? AgentRunId { get; set; }
    public Guid? ApproverId { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public string? DecisionNote { get; set; }
    public string IdempotencyKey { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
    /// <summary>Optimistic concurrency token: raised by one on every update (works on Postgres and SQLite).</summary>
    public long RowVersion { get; set; }
}

/// <summary>First response of a create call, kept so a retry with the same key gets the same answer (D-036).</summary>
public class IdempotencyRecord
{
    public Guid UserId { get; set; }
    public string Key { get; set; } = "";
    public string Endpoint { get; set; } = "";
    public string RequestHash { get; set; } = "";
    public int ResponseStatus { get; set; }
    public string ResponseBody { get; set; } = "";
    public DateTimeOffset CreatedAt { get; set; }
}

/// <summary>Notice that would be sent. There is no e-mail service (D-052): the row is the proof.</summary>
public class OutboxMessage
{
    public long Id { get; set; }
    public Guid OrgId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public string Kind { get; set; } = "";
    public Guid RecipientId { get; set; }
    public string EntityType { get; set; } = "";
    public string EntityId { get; set; } = "";
    public string Payload { get; set; } = "{}";
    public string Status { get; set; } = "would_send";
}

/// <summary>
/// An invite (ADR-0007). Only the SHA-256 hash of the one-time token is stored; the token itself is shown once
/// at creation and never again. Status is derived: accepted, revoked, expired or pending.
/// </summary>
public class Invite
{
    public Guid Id { get; set; }
    public Guid OrgId { get; set; }
    public string Email { get; set; } = "";
    public string Role { get; set; } = Roles.Employee;
    public Guid? ManagerId { get; set; }
    public string TokenHash { get; set; } = "";
    public Guid CreatedBy { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset ExpiresAt { get; set; }
    public DateTimeOffset? RevokedAt { get; set; }
    public DateTimeOffset? AcceptedAt { get; set; }
    public Guid? AcceptedBy { get; set; }
}

public class InviteDepartment
{
    public Guid InviteId { get; set; }
    public Guid DepartmentId { get; set; }
}

public static class AccessRequestStatus
{
    public const string Pending = "pending";
    public const string Approved = "approved";
    public const string Rejected = "rejected";
    public static readonly string[] All = [Pending, Approved, Rejected];
}

/// <summary>
/// A public "Request access" form entry (ADR-0075). It is only a note for the admins: it never creates a user, an invite or a role.
/// The email is stored lowercased; department and reason are free text typed by a stranger and are treated as plain data only.
/// </summary>
public class AccessRequest
{
    public Guid Id { get; set; }
    public Guid OrgId { get; set; }
    public string Email { get; set; } = "";
    public string FullName { get; set; } = "";
    public string? Department { get; set; }
    public string? Reason { get; set; }
    public string Status { get; set; } = AccessRequestStatus.Pending;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? DecidedAt { get; set; }
    public Guid? DecidedBy { get; set; }
    public Guid? InviteId { get; set; }
}

/// <summary>
/// One saved chat of one person (chat history across devices). Private: only the owner can read or change it,
/// admins included. Doc and Items are opaque JSON written by the web client (jsonb on Postgres); they hold
/// questions and answers, so they are never logged or audited.
/// </summary>
public class Chat
{
    public Guid UserId { get; set; }
    public string Id { get; set; } = "";
    public string Title { get; set; } = "";
    public string? Doc { get; set; }
    public string Items { get; set; } = "[]";
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
