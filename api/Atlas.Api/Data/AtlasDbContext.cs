using Atlas.Api.Domain;
using Microsoft.EntityFrameworkCore;

namespace Atlas.Api.Data;

/// <summary>
/// Core schema (D-020). Tables live in schema "core" on Postgres. The model is provider neutral so logic
/// tests can run on SQLite; Postgres-only details (jsonb, schema) are applied only for Npgsql.
/// Table names follow doc 02 (users, departments, holidays), not doc 05 (master plan C-13).
/// </summary>
public class AtlasDbContext(DbContextOptions<AtlasDbContext> options) : DbContext(options)
{
    public const string Schema = "core";

    public DbSet<Org> Orgs => Set<Org>();
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<User> Users => Set<User>();
    public DbSet<UserDepartment> UserDepartments => Set<UserDepartment>();
    public DbSet<LeaveType> LeaveTypes => Set<LeaveType>();
    public DbSet<LeaveBalance> LeaveBalances => Set<LeaveBalance>();
    public DbSet<Holiday> Holidays => Set<Holiday>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        var pg = Database.IsNpgsql();

        b.Entity<Org>(e =>
        {
            e.ToTable("orgs");
            e.HasKey(x => x.Id);
            e.Property(x => x.Name).HasMaxLength(80).IsRequired();
        });

        b.Entity<Department>(e =>
        {
            e.ToTable("departments", t => t.HasCheckConstraint("ck_departments_slug_len", "length(slug) >= 2"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Slug).HasMaxLength(30).IsRequired();
            e.Property(x => x.Name).HasMaxLength(80).IsRequired();
            e.HasIndex(x => new { x.OrgId, x.Slug }).IsUnique();
            e.HasOne<Org>().WithMany().HasForeignKey(x => x.OrgId);
        });

        b.Entity<User>(e =>
        {
            e.ToTable("users", t =>
            {
                t.HasCheckConstraint("ck_users_role", "role in ('employee','manager','admin')");
                t.HasCheckConstraint("ck_users_status", "status in ('invited','active','disabled')");
                t.HasCheckConstraint("ck_users_manager_not_self", "manager_id is null or manager_id <> id");
            });
            e.HasKey(x => x.Id);
            // Case-insensitive uniqueness on Postgres comes from a unique index on lower(email) added in the InitialCore migration (no citext, no contrib).
            e.Property(x => x.Email).HasMaxLength(254).IsRequired();
            e.Property(x => x.DisplayName).HasMaxLength(80).IsRequired();
            e.Property(x => x.Role).HasMaxLength(20).IsRequired();
            e.Property(x => x.Status).HasMaxLength(20).IsRequired();
            e.HasIndex(x => new { x.OrgId, x.Email }).IsUnique();
            e.HasIndex(x => new { x.OrgId, x.ManagerId });
            e.HasOne<Org>().WithMany().HasForeignKey(x => x.OrgId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.ManagerId);
        });

        b.Entity<UserDepartment>(e =>
        {
            e.ToTable("user_departments");
            e.HasKey(x => new { x.UserId, x.DepartmentId });
            e.HasIndex(x => x.DepartmentId);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId);
            e.HasOne<Department>().WithMany().HasForeignKey(x => x.DepartmentId);
        });

        b.Entity<LeaveType>(e =>
        {
            e.ToTable("leave_types", t => t.HasCheckConstraint("ck_leave_types_max_days", "max_days_per_request between 1 and 60"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Code).HasMaxLength(20).IsRequired();
            e.Property(x => x.Name).HasMaxLength(80).IsRequired();
            e.HasIndex(x => new { x.OrgId, x.Code }).IsUnique();
            e.HasOne<Org>().WithMany().HasForeignKey(x => x.OrgId);
        });

        b.Entity<LeaveBalance>(e =>
        {
            e.ToTable("leave_balances", t =>
            {
                t.HasCheckConstraint("ck_leave_balances_year", "year between 2020 and 2100");
                // SQLite stores decimals as text, so this arithmetic check is only valid on Postgres.
                if (pg)
                    t.HasCheckConstraint("ck_leave_balances_days",
                        "entitled_days >= 0 and used_days >= 0 and pending_days >= 0 and used_days + pending_days <= entitled_days");
            });
            e.HasKey(x => new { x.UserId, x.LeaveTypeId, x.Year });
            e.Property(x => x.EntitledDays).HasPrecision(5, 1);
            e.Property(x => x.UsedDays).HasPrecision(5, 1);
            e.Property(x => x.PendingDays).HasPrecision(5, 1);
            e.HasOne<User>().WithMany().HasForeignKey(x => x.UserId);
            e.HasOne<LeaveType>().WithMany().HasForeignKey(x => x.LeaveTypeId);
        });

        b.Entity<Holiday>(e =>
        {
            e.ToTable("holidays");
            e.HasKey(x => new { x.OrgId, x.OnDate, x.Region });
            e.Property(x => x.Name).HasMaxLength(120).IsRequired();
            e.Property(x => x.Region).HasMaxLength(40).IsRequired();
            e.HasOne<Org>().WithMany().HasForeignKey(x => x.OrgId);
        });

        b.Entity<AuditLog>(e =>
        {
            e.ToTable("audit_log", t => t.HasCheckConstraint("ck_audit_log_actor_kind", "actor_kind in ('user','agent','system')"));
            e.HasKey(x => x.Id);
            e.Property(x => x.Id).ValueGeneratedOnAdd();
            e.Property(x => x.ActorKind).HasMaxLength(10).IsRequired();
            e.Property(x => x.Action).HasMaxLength(60).IsRequired();
            e.Property(x => x.EntityType).HasMaxLength(40).IsRequired();
            e.Property(x => x.EntityId).HasMaxLength(64).IsRequired();
            e.Property(x => x.RequestId).HasMaxLength(64);
            e.Property(x => x.IpHash).HasMaxLength(64);
            if (pg)
            {
                e.Property(x => x.At).HasDefaultValueSql("now()");
                e.Property(x => x.Before).HasColumnType("jsonb");
                e.Property(x => x.After).HasColumnType("jsonb");
            }
            e.HasIndex(x => new { x.OrgId, x.At }).IsDescending(false, true);
            e.HasIndex(x => new { x.EntityType, x.EntityId });
        });

        ApplyNaming(b, pg);
    }

    /// <summary>snake_case names for columns, keys, foreign keys and indexes; schema "core" on Postgres only.</summary>
    private static void ApplyNaming(ModelBuilder b, bool pg)
    {
        foreach (var et in b.Model.GetEntityTypes())
        {
            var table = et.GetTableName()!;
            if (pg) et.SetSchema(Schema);
            foreach (var p in et.GetProperties())
                p.SetColumnName(Snake(p.Name));
            foreach (var k in et.GetKeys())
                k.SetName("pk_" + table);
            foreach (var fk in et.GetForeignKeys())
                fk.SetConstraintName("fk_" + table + "_" + string.Join("_", fk.Properties.Select(p => Snake(p.Name))));
            foreach (var ix in et.GetIndexes())
                ix.SetDatabaseName("ix_" + table + "_" + string.Join("_", ix.Properties.Select(p => Snake(p.Name))));
        }
    }

    public static string Snake(string name)
    {
        var sb = new System.Text.StringBuilder();
        for (var i = 0; i < name.Length; i++)
        {
            var c = name[i];
            if (char.IsUpper(c) && i > 0) sb.Append('_');
            sb.Append(char.ToLowerInvariant(c));
        }
        return sb.ToString();
    }
}
