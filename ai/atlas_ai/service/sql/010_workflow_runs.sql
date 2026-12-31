-- Runs of the "is this missing topic covered now?" workflow, with a checkpoint after every step (service/workflow.py).
-- Run ONCE by the database owner, after 001 to 007. Safe to run many times. Touches schema ai only.
-- Until it has run: everything else works; "Check now" on the Missing topics page answers 503.
-- 008 and 009 are used by the branch wave/pending.
create table if not exists ai.workflow_runs (
  id         uuid primary key,
  org_id     text not null,
  run_key    text not null,
  node       text not null,
  status     text not null check (status in ('running', 'waiting', 'done', 'failed')),
  state      jsonb not null default '{}'::jsonb,   -- the answer is here only while a run waits for a decision
  trace      jsonb not null default '[]'::jsonb,   -- step names, times and who decided; never a question or an answer
  version    integer not null default 0,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now()
);
create index if not exists workflow_runs_key_idx on ai.workflow_runs (org_id, run_key, created_at desc);
alter table ai.workflow_runs enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    grant select, insert, update, delete on ai.workflow_runs to atlas_ai;
    drop policy if exists atlas_ai_all on ai.workflow_runs;
    create policy atlas_ai_all on ai.workflow_runs for all to atlas_ai using (true) with check (true);
  end if;
end $$;
