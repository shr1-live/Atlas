using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Atlas.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AdminInvites : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "invites",
                schema: "core",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    email = table.Column<string>(type: "character varying(254)", maxLength: 254, nullable: false),
                    role = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    manager_id = table.Column<Guid>(type: "uuid", nullable: true),
                    token_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    revoked_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    accepted_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    accepted_by = table.Column<Guid>(type: "uuid", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invites", x => x.id);
                    table.CheckConstraint("ck_invites_expiry", "expires_at > created_at");
                    table.CheckConstraint("ck_invites_role", "role in ('employee','manager','admin')");
                    table.ForeignKey(
                        name: "fk_invites_created_by",
                        column: x => x.created_by,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_invites_manager_id",
                        column: x => x.manager_id,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "fk_invites_org_id",
                        column: x => x.org_id,
                        principalSchema: "core",
                        principalTable: "orgs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "invite_departments",
                schema: "core",
                columns: table => new
                {
                    invite_id = table.Column<Guid>(type: "uuid", nullable: false),
                    department_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_invite_departments", x => new { x.invite_id, x.department_id });
                    table.ForeignKey(
                        name: "fk_invite_departments_department_id",
                        column: x => x.department_id,
                        principalSchema: "core",
                        principalTable: "departments",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_invite_departments_invite_id",
                        column: x => x.invite_id,
                        principalSchema: "core",
                        principalTable: "invites",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_invite_departments_department_id",
                schema: "core",
                table: "invite_departments",
                column: "department_id");

            migrationBuilder.CreateIndex(
                name: "ix_invites_created_by",
                schema: "core",
                table: "invites",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_invites_manager_id",
                schema: "core",
                table: "invites",
                column: "manager_id");

            migrationBuilder.CreateIndex(
                name: "ix_invites_org_id_created_at",
                schema: "core",
                table: "invites",
                columns: new[] { "org_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_invites_org_id_email",
                schema: "core",
                table: "invites",
                columns: new[] { "org_id", "email" });

            migrationBuilder.CreateIndex(
                name: "ix_invites_token_hash",
                schema: "core",
                table: "invites",
                column: "token_hash",
                unique: true);

            // Same access rules as the other core tables: RLS on, public rights revoked, only atlas_core may use them,
            // atlas_ai gets NOTHING (ADR-0016; the AI service never sees invites or tokens). Postgres only.
            if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;
            migrationBuilder.Sql(@"
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['invites','invite_departments'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON core.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON core.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON core.%I FROM authenticated', t); END IF;
    EXECUTE format('REVOKE ALL ON core.%I FROM atlas_ai', t);
    EXECUTE format('DROP POLICY IF EXISTS atlas_core_all ON core.%I', t);
    EXECUTE format('CREATE POLICY atlas_core_all ON core.%I FOR ALL TO atlas_core USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON core.%I TO atlas_core', t);
  END LOOP;
END $$;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "invite_departments",
                schema: "core");

            migrationBuilder.DropTable(
                name: "invites",
                schema: "core");
        }
    }
}
