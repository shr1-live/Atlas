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
