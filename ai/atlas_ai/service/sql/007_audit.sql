-- Admin actions and answer votes, so that a restart does not lose them. Run ONCE by the database owner, after 001 to 006.
-- Safe to run many times. Touches schema ai only. Until it has run: both are kept in memory only and everything else works.
--
-- ai.audit_log: who did what to which document, app or address. Ids and action names, no text; a blocked internet address without its last part. Rows go after 365 days.
create table if not exists ai.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor      text not null,
  action     text not null,
  target     text not null,
  request_id text not null default '',
  detail     text
);
create index if not exists audit_log_at_idx on ai.audit_log (at);

-- ai.feedback: helpful or not, per request. asked_by is a one-way code, only so that one person counts once. 180 days.
create table if not exists ai.feedback (
  request_id text not null,
  asked_by   text not null,
  helpful    boolean not null,
  at         timestamptz not null default now(),
  primary key (request_id, asked_by)
);
create index if not exists feedback_at_idx on ai.feedback (at);
alter table ai.audit_log enable row level security;
alter table ai.feedback enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    -- the action list is append only for the service: it may add, read and drop old rows, never change one
    revoke all on ai.audit_log from atlas_ai;
    grant select, insert, delete on ai.audit_log to atlas_ai;
    grant select, insert, update, delete on ai.feedback to atlas_ai;
    drop policy if exists atlas_ai_all on ai.audit_log;
    create policy atlas_ai_all on ai.audit_log for all to atlas_ai using (true) with check (true);
    drop policy if exists atlas_ai_old on ai.audit_log;
    create policy atlas_ai_old on ai.audit_log as restrictive for delete to atlas_ai using (at < now() - interval '365 days');
    drop policy if exists atlas_ai_all on ai.feedback;
    create policy atlas_ai_all on ai.feedback for all to atlas_ai using (true) with check (true);
  end if;
end $$;
