using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Atlas.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class LeaveRequests : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<long>(
                name: "row_version",
                schema: "core",
                table: "leave_balances",
                type: "bigint",
                nullable: false,
                defaultValue: 0L);

            migrationBuilder.CreateTable(
                name: "idempotency",
                schema: "core",
                columns: table => new
                {
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    key = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    endpoint = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    request_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    response_status = table.Column<int>(type: "integer", nullable: false),
                    response_body = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_idempotency", x => new { x.user_id, x.key, x.endpoint });
                    table.ForeignKey(
                        name: "fk_idempotency_user_id",
                        column: x => x.user_id,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "leave_requests",
                schema: "core",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    leave_type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    start_date = table.Column<DateOnly>(type: "date", nullable: false),
                    end_date = table.Column<DateOnly>(type: "date", nullable: false),
                    half_day = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    working_days = table.Column<decimal>(type: "numeric(4,1)", precision: 4, scale: 1, nullable: false),
                    reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    source = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    agent_run_id = table.Column<Guid>(type: "uuid", nullable: true),
                    approver_id = table.Column<Guid>(type: "uuid", nullable: true),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    idempotency_key = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    row_version = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_leave_requests", x => x.id);
                    table.CheckConstraint("ck_leave_requests_approver_not_self", "approver_id is null or approver_id <> user_id");
                    table.CheckConstraint("ck_leave_requests_dates", "end_date >= start_date");
                    table.CheckConstraint("ck_leave_requests_days", "working_days > 0");
                    table.CheckConstraint("ck_leave_requests_half_day", "half_day is null or half_day in ('am','pm')");
                    table.CheckConstraint("ck_leave_requests_key_len", "length(idempotency_key) between 8 and 64");
                    table.CheckConstraint("ck_leave_requests_note_len", "decision_note is null or length(decision_note) <= 500");
                    table.CheckConstraint("ck_leave_requests_reason_len", "reason is null or length(reason) <= 500");
                    table.CheckConstraint("ck_leave_requests_source", "source in ('web','agent')");
                    table.CheckConstraint("ck_leave_requests_status", "status in ('pending','approved','rejected','cancelled')");
                    table.ForeignKey(
                        name: "fk_leave_requests_approver_id",
                        column: x => x.approver_id,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id");
                    table.ForeignKey(
                        name: "fk_leave_requests_leave_type_id",
                        column: x => x.leave_type_id,
                        principalSchema: "core",
                        principalTable: "leave_types",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_leave_requests_org_id",
                        column: x => x.org_id,
                        principalSchema: "core",
                        principalTable: "orgs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_leave_requests_user_id",
                        column: x => x.user_id,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "outbox",
                schema: "core",
                columns: table => new
                {
                    id = table.Column<long>(type: "bigint", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    kind = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    recipient_id = table.Column<Guid>(type: "uuid", nullable: false),
                    entity_type = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    entity_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    payload = table.Column<string>(type: "jsonb", nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_outbox", x => x.id);
                    table.CheckConstraint("ck_outbox_status", "status in ('would_send','sent')");
                    table.ForeignKey(
                        name: "fk_outbox_org_id",
                        column: x => x.org_id,
                        principalSchema: "core",
                        principalTable: "orgs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_outbox_recipient_id",
                        column: x => x.recipient_id,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_leave_requests_approver_id",
                schema: "core",
                table: "leave_requests",
                column: "approver_id");

            migrationBuilder.CreateIndex(
                name: "ix_leave_requests_leave_type_id",
                schema: "core",
                table: "leave_requests",
                column: "leave_type_id");

            migrationBuilder.CreateIndex(
                name: "ix_leave_requests_org_id_status_start_date",
                schema: "core",
                table: "leave_requests",
                columns: new[] { "org_id", "status", "start_date" });

            migrationBuilder.CreateIndex(
                name: "ix_leave_requests_user_id_idempotency_key",
                schema: "core",
                table: "leave_requests",
                columns: new[] { "user_id", "idempotency_key" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_leave_requests_user_id_start_date",
                schema: "core",
                table: "leave_requests",
                columns: new[] { "user_id", "start_date" });

            migrationBuilder.CreateIndex(
                name: "ix_outbox_org_id",
                schema: "core",
                table: "outbox",
                column: "org_id");

            migrationBuilder.CreateIndex(
                name: "ix_outbox_recipient_id",
                schema: "core",
                table: "outbox",
                column: "recipient_id");

            migrationBuilder.CreateIndex(
                name: "ix_outbox_status_created_at",
                schema: "core",
                table: "outbox",
                columns: new[] { "status", "created_at" });

            // Raw SQL is Postgres only; logic tests build the model on SQLite without migrations.
            if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;

            // Same access rules as the first tables: RLS on, public rights revoked, only atlas_core may use them,
            // atlas_ai gets nothing (it reaches leave data only through the Core GET routes). Postgres only.
            migrationBuilder.Sql(@"
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leave_requests','idempotency','outbox'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON core.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON core.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON core.%I FROM authenticated', t); END IF;
    EXECUTE format('REVOKE ALL ON core.%I FROM atlas_ai', t);
    EXECUTE format('DROP POLICY IF EXISTS atlas_core_all ON core.%I', t);
    EXECUTE format('CREATE POLICY atlas_core_all ON core.%I FOR ALL TO atlas_core USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON core.%I TO atlas_core', t);
  END LOOP;
  EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO atlas_core', pg_get_serial_sequence('core.outbox', 'id'));
END $$;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "idempotency",
                schema: "core");

            migrationBuilder.DropTable(
                name: "leave_requests",
                schema: "core");

            migrationBuilder.DropTable(
                name: "outbox",
                schema: "core");

            migrationBuilder.DropColumn(
                name: "row_version",
                schema: "core",
                table: "leave_balances");
        }
    }
}
