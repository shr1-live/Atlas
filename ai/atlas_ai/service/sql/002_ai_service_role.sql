-- Run ONCE by the database owner, after 001_ai_schema.sql. Safe to run many times. No password is set here.
--
-- Creates the LOGIN role the AI service connects with. It can use schema "ai" and nothing else: no right on schema "core"
-- (invites, tokens, users, leave), so a stolen ATLAS_DB_URL does not open the core tables (ADR-0016, review finding 12).
-- The role is NOT the owner of the ai tables and has no BYPASSRLS, so the row level security policies below apply to it.
-- The owner sets the password outside this repository, then puts the connection string into ATLAS_DB_URL in host settings:
--   alter role atlas_ai_svc password '...';     -- typed by the owner in a SQL console; never written to a file
--
-- Group role atlas_ai: already created by the core migration (CoreAccessControl); created here when it is missing (local scratch).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    create role atlas_ai nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'atlas_ai_svc') then
    create role atlas_ai_svc login nosuperuser nocreatedb nocreaterole inherit nobypassrls;
  end if;
end $$;

-- Re-grant so the membership inherits the group's rights (on Postgres 16 the INHERIT choice is stored per membership).
alter role atlas_ai_svc inherit;
revoke atlas_ai from atlas_ai_svc;
grant atlas_ai to atlas_ai_svc;

-- ai schema only
grant usage on schema ai to atlas_ai;
grant select, insert, update, delete on all tables in schema ai to atlas_ai;
alter default privileges in schema ai grant select, insert, update, delete on tables to atlas_ai;

-- The service must never touch core: take every right away (the group role and the login role), when schema core exists.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'core') then
    revoke all on all tables in schema core from atlas_ai, atlas_ai_svc;
    revoke all on schema core from atlas_ai, atlas_ai_svc;
  end if;
end $$;

-- Row level security is on for every ai table (001); these policies let the service role through and nobody else.
do $$
declare t text;
begin
  foreach t in array array['documents', 'chunks', 'daily_counters', 'request_log'] loop
    execute format('drop policy if exists atlas_ai_all on ai.%I', t);
    execute format('create policy atlas_ai_all on ai.%I for all to atlas_ai using (true) with check (true)', t);
  end loop;
end $$;
