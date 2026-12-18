-- P5: Atlas serves many apps. Run ONCE by the database owner, after 001 and 002. Safe to run many times. Touches schema ai only.
-- Synthetic data only. No key, password or connection string is written here.
--
-- ai.tenants: one row per app that uses Atlas as its assistant. Only the PUBLIC key of the app is stored (the private key is
-- shown once, when the admin registers the app, and is never kept). The tenant id is also the org_id of the app's documents.
create table if not exists ai.tenants (
  id              text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name            text not null,
  public_key_pem  text not null,
  key_fingerprint text not null,
  origins         text[] not null default '{}',
  daily_questions int  not null default 200 check (daily_questions between 1 and 100000),
  max_documents   int  not null default 500 check (max_documents between 1 and 5000),
  max_bytes       int  not null default 200000 check (max_bytes between 1000 and 2000000),
  enabled         boolean not null default true,
  created_at      timestamptz not null default now(),
  created_by      text not null default ''
);

-- The app's own id for a document, so the app can replace or delete it later (an upsert on (org_id, external_id)).
alter table ai.documents add column if not exists external_id text;
create unique index if not exists documents_external_uq on ai.documents (org_id, external_id) where external_id is not null;

alter table ai.tenants enable row level security;

-- The limited service role (002) may use the table; nobody else has a policy. Skipped where that role does not exist
-- (a local scratch database), so this file runs anywhere.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    grant select, insert, update, delete on ai.tenants to atlas_ai;
    drop policy if exists atlas_ai_all on ai.tenants;
    create policy atlas_ai_all on ai.tenants for all to atlas_ai using (true) with check (true);
  end if;
end $$;
