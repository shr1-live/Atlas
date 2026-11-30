using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Atlas.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class CoreAccessControl : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Raw SQL is Postgres only; logic tests build the model on SQLite without migrations.
            if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;

            // D-020: two runtime roles. NOLOGIN here; the owner sets LOGIN and a password in Supabase (never in code).
            migrationBuilder.Sql(@"
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'atlas_core') THEN CREATE ROLE atlas_core NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'atlas_ai')   THEN CREATE ROLE atlas_ai NOLOGIN; END IF;
END $$;");

            // One read-only view for the AI service: user id, role, department ids, active. Nothing else.
            migrationBuilder.Sql(@"
CREATE OR REPLACE VIEW core.v_user_access AS
SELECT u.id AS user_id,
       u.org_id,
       u.role,
       (u.status = 'active') AS active,
       COALESCE(array_agg(ud.department_id) FILTER (WHERE ud.department_id IS NOT NULL), ARRAY[]::uuid[]) AS department_ids
FROM core.users u
LEFT JOIN core.user_departments ud ON ud.user_id = u.id
GROUP BY u.id, u.org_id, u.role, u.status;");

            // The audit log is append only: a trigger refuses UPDATE and DELETE (doc 02 section 2.2).
            migrationBuilder.Sql(@"
CREATE OR REPLACE FUNCTION core.audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'core.audit_log is append only';
END $$;");
            migrationBuilder.Sql(@"
CREATE TRIGGER trg_audit_log_append_only BEFORE UPDATE OR DELETE ON core.audit_log
FOR EACH ROW EXECUTE FUNCTION core.audit_log_append_only();");

            // Row level security on every core table, no policy for anon / authenticated, public rights revoked.
            migrationBuilder.Sql(@"
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['orgs','departments','users','user_departments','leave_types','leave_balances','holidays','audit_log'] LOOP
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON core.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON core.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON core.%I FROM authenticated', t); END IF;
    EXECUTE format('DROP POLICY IF EXISTS atlas_core_all ON core.%I', t);
    EXECUTE format('CREATE POLICY atlas_core_all ON core.%I FOR ALL TO atlas_core USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON core.%I TO atlas_core', t);
  END LOOP;
  -- audit_log: INSERT and SELECT only for the runtime role
  REVOKE UPDATE, DELETE ON core.audit_log FROM atlas_core;
  EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO atlas_core', pg_get_serial_sequence('core.audit_log', 'id'));
END $$;");

            // Schema access: atlas_core uses core; atlas_ai reads only the view (no rights on core tables).
            migrationBuilder.Sql(@"
REVOKE ALL ON SCHEMA core FROM PUBLIC;
GRANT USAGE ON SCHEMA core TO atlas_core, atlas_ai;
REVOKE ALL ON ALL TABLES IN SCHEMA core FROM atlas_ai;
GRANT SELECT ON core.v_user_access TO atlas_ai;");
            migrationBuilder.Sql(@"
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON SCHEMA core FROM anon; REVOKE ALL ON core.v_user_access FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON SCHEMA core FROM authenticated; REVOKE ALL ON core.v_user_access FROM authenticated; END IF;
END $$;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            if (migrationBuilder.ActiveProvider != "Npgsql.EntityFrameworkCore.PostgreSQL") return;
            migrationBuilder.Sql("DROP TRIGGER IF EXISTS trg_audit_log_append_only ON core.audit_log;");
            migrationBuilder.Sql("DROP FUNCTION IF EXISTS core.audit_log_append_only();");
            migrationBuilder.Sql("DROP VIEW IF EXISTS core.v_user_access;");
        }
    }
}
