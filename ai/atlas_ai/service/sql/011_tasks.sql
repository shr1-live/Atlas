-- Each person's own to-do list (service/tasks.py).
-- Run ONCE by the database owner, after 001 to 010. Safe to run many times. Touches schema ai only.
-- Until it has run: everything else works; the Tasks page answers 503 with a clear text.
create table if not exists ai.tasks (
  id         uuid primary key,
  org_id     text not null,
  user_id    text not null,
  title      text not null check (char_length(title) between 1 and 200),
  due        date,
  done       boolean not null default false,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
create index if not exists tasks_person_idx on ai.tasks (org_id, user_id);
alter table ai.tasks enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    grant select, insert, update, delete on ai.tasks to atlas_ai;
    drop policy if exists atlas_ai_all on ai.tasks;
    create policy atlas_ai_all on ai.tasks for all to atlas_ai using (true) with check (true);
  end if;
end $$;
