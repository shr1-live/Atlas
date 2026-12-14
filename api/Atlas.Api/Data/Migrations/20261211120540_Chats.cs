using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Atlas.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class Chats : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "chats",
                schema: "core",
                columns: table => new
                {
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    id = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    title = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    doc = table.Column<string>(type: "jsonb", nullable: true),
                    items = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_chats", x => new { x.user_id, x.id });
                    table.CheckConstraint("ck_chats_id_len", "length(id) between 1 and 64");
                    table.CheckConstraint("ck_chats_title_len", "length(title) between 1 and 120");
                    table.ForeignKey(
                        name: "fk_chats_user_id",
                        column: x => x.user_id,
                        principalSchema: "core",
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_chats_user_id_updated_at",
                schema: "core",
                table: "chats",
                columns: new[] { "user_id", "updated_at" },
                descending: new[] { false, true });

            // Same access rules as the other core tables: RLS on, public rights revoked, only atlas_core may use it,
            // atlas_ai gets NOTHING (chats hold people's questions and answers). Postgres only.
            if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;
            migrationBuilder.Sql(@"
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['chats'] LOOP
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
                name: "chats",
                schema: "core");
        }
    }
}
