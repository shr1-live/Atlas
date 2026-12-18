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
