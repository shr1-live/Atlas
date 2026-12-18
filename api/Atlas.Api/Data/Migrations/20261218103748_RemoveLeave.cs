// NOT APPLIED. Atlas is a document assistant; leave requests were only an example and are removed from the product.
// This migration drops the leave tables (leave_requests, leave_balances, leave_types, holidays) and the two tables only
// leave used (idempotency, outbox). The users.role value 'manager' and users.manager_id stay. It destroys data.
// It has NOT been applied to any database, including the live Supabase project. Applying it is a separate owner decision.
using System;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Atlas.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class RemoveLeave : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "holidays",
                schema: "core");

            migrationBuilder.DropTable(
                name: "idempotency",
                schema: "core");

            migrationBuilder.DropTable(
                name: "leave_balances",
                schema: "core");

            migrationBuilder.DropTable(
                name: "leave_requests",
                schema: "core");

            migrationBuilder.DropTable(
                name: "outbox",
                schema: "core");

            migrationBuilder.DropTable(
                name: "leave_types",
                schema: "core");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "holidays",
                schema: "core",
                columns: table => new
                {
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    on_date = table.Column<DateOnly>(type: "date", nullable: false),
                    region = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_holidays", x => new { x.org_id, x.on_date, x.region });
                    table.ForeignKey(
                        name: "fk_holidays_org_id",
                        column: x => x.org_id,
                        principalSchema: "core",
                        principalTable: "orgs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "idempotency",
                schema: "core",
                columns: table => new
                {
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    key = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    endpoint = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    request_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    response_body = table.Column<string>(type: "jsonb", nullable: false),
                    response_status = table.Column<int>(type: "integer", nullable: false)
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
                name: "leave_types",
                schema: "core",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    max_days_per_request = table.Column<int>(type: "integer", nullable: false),
                    name = table.Column<string>(type: "character varying(80)", maxLength: 80, nullable: false),
                    needs_approval = table.Column<bool>(type: "boolean", nullable: false),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_leave_types", x => x.id);
                    table.CheckConstraint("ck_leave_types_max_days", "max_days_per_request between 1 and 60");
                    table.ForeignKey(
                        name: "fk_leave_types_org_id",
                        column: x => x.org_id,
                        principalSchema: "core",
                        principalTable: "orgs",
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
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    entity_id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    entity_type = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    kind = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    payload = table.Column<string>(type: "jsonb", nullable: false),
                    recipient_id = table.Column<Guid>(type: "uuid", nullable: false),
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

            migrationBuilder.CreateTable(
                name: "leave_balances",
                schema: "core",
                columns: table => new
                {
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    leave_type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    year = table.Column<int>(type: "integer", nullable: false),
                    entitled_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    pending_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false),
                    row_version = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L),
                    used_days = table.Column<decimal>(type: "numeric(5,1)", precision: 5, scale: 1, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_leave_balances", x => new { x.user_id, x.leave_type_id, x.year });
                    table.CheckConstraint("ck_leave_balances_days", "entitled_days >= 0 and used_days >= 0 and pending_days >= 0 and used_days + pending_days <= entitled_days");
                    table.CheckConstraint("ck_leave_balances_year", "year between 2020 and 2100");
                    table.ForeignKey(
                        name: "fk_leave_balances_leave_type_id",
                        column: x => x.leave_type_id,
                        principalSchema: "core",
                        principalTable: "leave_types",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_leave_balances_user_id",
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
                    agent_run_id = table.Column<Guid>(type: "uuid", nullable: true),
                    approver_id = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    decided_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    decision_note = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    end_date = table.Column<DateOnly>(type: "date", nullable: false),
                    half_day = table.Column<string>(type: "character varying(2)", maxLength: 2, nullable: true),
                    idempotency_key = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    leave_type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    org_id = table.Column<Guid>(type: "uuid", nullable: false),
                    reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    row_version = table.Column<long>(type: "bigint", nullable: false, defaultValue: 0L),
                    source = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    start_date = table.Column<DateOnly>(type: "date", nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    working_days = table.Column<decimal>(type: "numeric(4,1)", precision: 4, scale: 1, nullable: false)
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

            migrationBuilder.CreateIndex(
                name: "ix_leave_balances_leave_type_id",
                schema: "core",
                table: "leave_balances",
                column: "leave_type_id");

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
                name: "ix_leave_types_org_id_code",
                schema: "core",
                table: "leave_types",
                columns: new[] { "org_id", "code" },
                unique: true);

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
        }
    }
}
