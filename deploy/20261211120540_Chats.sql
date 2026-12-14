-- Atlas Core: chat history table (EF migration 20261211120540_Chats), as plain SQL.
-- Run once in the Supabase SQL editor, project bpixiuropzjotxhjdpqo. Schema: core.
CREATE TABLE core.chats (
  user_id uuid NOT NULL,
  id varchar(64) NOT NULL,
  title varchar(120) NOT NULL,
  doc jsonb NULL,
  items jsonb NOT NULL,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  CONSTRAINT pk_chats PRIMARY KEY (user_id, id),
  CONSTRAINT ck_chats_id_len CHECK (length(id) between 1 and 64),
  CONSTRAINT ck_chats_title_len CHECK (length(title) between 1 and 120),
  CONSTRAINT fk_chats_user_id FOREIGN KEY (user_id) REFERENCES core.users (id) ON DELETE CASCADE
);
CREATE INDEX ix_chats_user_id_updated_at ON core.chats (user_id, updated_at DESC);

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
END $$;

INSERT INTO core.__ef_migrations_history ("MigrationId", "ProductVersion")
VALUES ('20261211120540_Chats', '10.0.15')
ON CONFLICT DO NOTHING;
