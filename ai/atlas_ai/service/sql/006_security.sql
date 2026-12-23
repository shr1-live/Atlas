-- Security watch. Run ONCE by the database owner, after 001 to 005. Safe to run many times. Touches schema ai only.
-- Until it has run: events are kept in memory only (a restart loses them) and everything else works.
--
-- ai.security_events: what was refused or changed, counted per minute. No question, answer, document text, token or key.
-- It holds an internet address and a user id, which are personal data: rows go after 30 days.
create table if not exists ai.security_events (
  minute     timestamptz not null,
  kind       text not null,
  ip         text not null default '',
  user_id    text not null default '',
  detail     text not null default '',
  n          int  not null default 1,
  primary key (minute, kind, ip, user_id, detail)
);

-- ai.security_marks: an address an admin blocked (kind block, until a time) or an alert an admin has seen (kind seen).
create table if not exists ai.security_marks (
  kind       text not null check (kind in ('block', 'seen')),
  key        text not null,
  until      timestamptz not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (kind, key)
);
alter table ai.security_events enable row level security;
alter table ai.security_marks enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    grant select, insert, update, delete on ai.security_events, ai.security_marks to atlas_ai;
    drop policy if exists atlas_ai_all on ai.security_events;
    create policy atlas_ai_all on ai.security_events for all to atlas_ai using (true) with check (true);
    drop policy if exists atlas_ai_all on ai.security_marks;
    create policy atlas_ai_all on ai.security_marks for all to atlas_ai using (true) with check (true);
  end if;
end $$;
