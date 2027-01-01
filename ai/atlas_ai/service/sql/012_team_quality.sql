-- Team tasks and Quality (ADR-0081): shared tasks, projects, reviews of merged pull requests, defects, history, notices.
-- Run ONCE by the database owner, after 001 to 011. Run on the live database on 2027-01-01. Safe to run many times. Touches schema ai only.
-- Until it has run: everything else works; the two pages answer 503 with a clear text.

create table if not exists ai.qa_projects (
  id          uuid primary key,
  org_id      text not null,
  name        text not null check (char_length(name) between 1 and 60),
  repo        text not null check (repo ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$'),
  branch      text not null check (char_length(branch) between 1 and 200),
  qa_user     text not null,
  members     text[] not null default '{}',
  notes       jsonb,                                   -- what Atlas learned when it read the project
  notes_at    timestamptz,
  since       timestamptz not null default now(),      -- merges before this are not reviewed
  looked_at   timestamptz,                             -- the last time the computer looked for merges
  created_by  text not null,
  created_at  timestamptz not null default now()
);
create unique index if not exists qa_projects_repo_idx on ai.qa_projects (org_id, lower(repo));

create table if not exists ai.qa_reviews (
  id          uuid primary key,
  org_id      text not null,
  project_id  uuid not null references ai.qa_projects (id) on delete cascade,
  pr          integer not null check (pr > 0),
  title       text not null check (char_length(title) <= 300),
  url         text not null check (char_length(url) <= 300),
  author      text not null default '',
  merge_sha   text not null,
  merged_at   timestamptz not null,
  status      text not null default 'waiting' check (status in ('waiting', 'reviewing', 'done', 'failed')),
  summary     text not null default '',
  try_this    jsonb not null default '[]',             -- what QA can try by hand
  partly      boolean not null default false,          -- the change was too large to read all of it
  created_at  timestamptz not null default now(),
  finished_at timestamptz,
  unique (project_id, pr)                              -- the same merge seen twice is reviewed once
);
create index if not exists qa_reviews_project_idx on ai.qa_reviews (project_id, merged_at desc);

create table if not exists ai.qa_defects (
  id          uuid primary key,
  org_id      text not null,
  project_id  uuid not null references ai.qa_projects (id) on delete cascade,
  review_id   uuid references ai.qa_reviews (id) on delete cascade,   -- null: a person reported it
  title       text not null check (char_length(title) between 1 and 200),
  file        text not null default '' check (char_length(file) <= 300),
  line        integer,
  severity    text not null check (severity in ('high', 'medium', 'low')),
  sure        boolean not null default false,          -- a second look confirmed it
  reason      text not null default '' check (char_length(reason) <= 2000),
  steps       jsonb not null default '[]',             -- how to see it
  status      text not null default 'found' check (status in ('found', 'fixing', 'fix_ready', 'checking', 'ready', 'closed', 'rejected')),
  fixer       text,                                    -- 'atlas' or the id of a person
  fix_url     text,
  note        text not null default '' check (char_length(note) <= 1000),
  rev         integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists qa_defects_project_idx on ai.qa_defects (project_id, status);
create index if not exists qa_defects_review_idx on ai.qa_defects (review_id);

-- Work for Atlas Fixer. It is kept here, so that nothing is lost while the computer is off.
create table if not exists ai.qa_jobs (
  id          uuid primary key,
  org_id      text not null,
  project_id  uuid not null references ai.qa_projects (id) on delete cascade,
  kind        text not null check (kind in ('read', 'review', 'fix', 'check', 'ask')),
  ref_id      uuid,                                    -- the review or the defect
  body        jsonb not null default '{}',
  status      text not null default 'waiting' check (status in ('waiting', 'taken', 'done', 'failed')),
  tries       integer not null default 0,
  answer      jsonb,
  by_user     text,                                    -- null: Atlas itself
  created_at  timestamptz not null default clock_timestamp(),
  taken_at    timestamptz,
  finished_at timestamptz
);
create index if not exists qa_jobs_open_idx on ai.qa_jobs (org_id, status, created_at);
create index if not exists qa_jobs_project_idx on ai.qa_jobs (project_id, kind, created_at desc);

create table if not exists ai.team_tasks (
  id          uuid primary key,
  org_id      text not null,
  title       text not null check (char_length(title) between 1 and 200),
  details     text not null default '' check (char_length(details) <= 2000),
  due         date,
  status      text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  created_by  text not null,
  assignee    text not null,
  defect_id   uuid references ai.qa_defects (id) on delete set null,
  rev         integer not null default 1,
  created_at  timestamptz not null default clock_timestamp(),
  updated_at  timestamptz not null default now(),
  done_at     timestamptz
);
create index if not exists team_tasks_assignee_idx on ai.team_tasks (org_id, assignee, status);
create index if not exists team_tasks_creator_idx on ai.team_tasks (org_id, created_by, status);
create index if not exists team_tasks_defect_idx on ai.team_tasks (defect_id) where defect_id is not null;

-- Who did what, and when. by_user null: Atlas itself.
create table if not exists ai.team_events (
  id          bigint generated always as identity primary key,
  org_id      text not null,
  item_kind   text not null check (item_kind in ('task', 'defect')),
  item_id     uuid not null,
  by_user     text,
  what        text not null check (char_length(what) <= 40),
  note        text not null default '' check (char_length(note) <= 1000),
  at          timestamptz not null default clock_timestamp()
);
create index if not exists team_events_item_idx on ai.team_events (org_id, item_kind, item_id, id);

create table if not exists ai.notices (
  id          uuid primary key,
  org_id      text not null,
  user_id     text not null,
  words       text not null check (char_length(words) between 1 and 300),
  link        text not null check (link ~ '^/[A-Za-z0-9/_-]{1,120}$'),
  seen        boolean not null default false,
  at          timestamptz not null default clock_timestamp()
);
create index if not exists notices_person_idx on ai.notices (org_id, user_id, at desc);

do $$
declare t text;
begin
  foreach t in array array['qa_projects', 'qa_reviews', 'qa_defects', 'qa_jobs', 'team_tasks', 'team_events', 'notices'] loop
    execute format('alter table ai.%I enable row level security', t);
    if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
      -- The history can be added to and read, never changed. The revoke is needed: the default rights of this schema (002) give all four.
      execute format('revoke all on ai.%I from atlas_ai', t);
      execute format('grant select, insert%s on ai.%I to atlas_ai', case when t = 'team_events' then '' else ', update, delete' end, t);
      execute format('drop policy if exists atlas_ai_all on ai.%I', t);
      execute format('create policy atlas_ai_all on ai.%I for all to atlas_ai using (true) with check (true)', t);
    end if;
  end loop;
end $$;
