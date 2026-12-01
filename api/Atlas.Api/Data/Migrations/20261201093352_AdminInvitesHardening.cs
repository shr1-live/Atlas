using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Atlas.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AdminInvitesHardening : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Before the unique index can exist, older duplicates of a pending invite (same org and email, not accepted, not revoked)
            // are revoked; the newest one stays. Without this the index creation would fail on a database that already has duplicates.
            migrationBuilder.Sql(@"
UPDATE core.invites i SET revoked_at = now()
WHERE i.accepted_at IS NULL AND i.revoked_at IS NULL
  AND EXISTS (SELECT 1 FROM core.invites n
              WHERE n.org_id = i.org_id AND n.email = i.email AND n.accepted_at IS NULL AND n.revoked_at IS NULL
                AND (n.created_at > i.created_at OR (n.created_at = i.created_at AND n.id > i.id)));");

            migrationBuilder.DropForeignKey(
                name: "fk_invites_created_by",
                schema: "core",
                table: "invites");

            migrationBuilder.DropIndex(
                name: "ix_invites_org_id_email",
                schema: "core",
                table: "invites");

            migrationBuilder.CreateIndex(
                name: "ix_invites_org_id_email",
                schema: "core",
                table: "invites",
                columns: new[] { "org_id", "email" },
                unique: true,
                filter: "accepted_at IS NULL AND revoked_at IS NULL");

            migrationBuilder.AddForeignKey(
                name: "fk_invites_created_by",
                schema: "core",
                table: "invites",
                column: "created_by",
                principalSchema: "core",
                principalTable: "users",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_invites_created_by",
                schema: "core",
                table: "invites");

            migrationBuilder.DropIndex(
                name: "ix_invites_org_id_email",
                schema: "core",
                table: "invites");

            migrationBuilder.CreateIndex(
                name: "ix_invites_org_id_email",
                schema: "core",
                table: "invites",
                columns: new[] { "org_id", "email" });

            migrationBuilder.AddForeignKey(
                name: "fk_invites_created_by",
                schema: "core",
                table: "invites",
                column: "created_by",
                principalSchema: "core",
                principalTable: "users",
                principalColumn: "id",
                onDelete: ReferentialAction.Cascade);
        }
    }
}
