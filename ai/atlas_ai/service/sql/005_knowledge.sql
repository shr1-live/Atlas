-- Verified documents and knowledge gaps. Run ONCE by the database owner, after 001 to 004. Safe to run many times. Touches schema ai only.
-- Until it has run: uploads, search and answers work as before; documents have no owner or review date and the gaps list answers 503.
alter table ai.documents add column if not exists owner       text;          -- who keeps this document right (a name or a team, typed by an admin)
alter table ai.documents add column if not exists review_by   date;          -- after this day the document counts as out of date
alter table ai.documents add column if not exists verified_at timestamptz;   -- when an admin last confirmed the content

-- A question Atlas could not answer. A row exists ONLY because the person pressed "Ask for this to be added"; nothing is
-- stored on its own. asked_by is a one-way code (it only stops one person counting twice). Rows go after 180 days.
create table if not exists ai.knowledge_gaps (
  id         bigint generated always as identity primary key,
  org_id     text not null,
  gap_key    text not null,
  question   text not null check (char_length(question) <= 500),
  asked_by   text not null,
  asked_at   timestamptz not null default now(),
  done       boolean not null default false,
  unique (org_id, gap_key, asked_by)
);
create index if not exists knowledge_gaps_org_idx on ai.knowledge_gaps (org_id, done);
alter table ai.knowledge_gaps enable row level security;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'atlas_ai') then
    grant select, insert, update, delete on ai.knowledge_gaps to atlas_ai;
    drop policy if exists atlas_ai_all on ai.knowledge_gaps;
    create policy atlas_ai_all on ai.knowledge_gaps for all to atlas_ai using (true) with check (true);
  end if;
end $$;
