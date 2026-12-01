-- B-142: Atlas retrieval store (schema ai). Safe to run many times. Synthetic data only.
-- Imported pattern: ai/vector_lab/sql/001_vector_chunks_384.sql (hnsw + gin tsv), with the access
-- fields on ai.documents so a status or visibility change is seen by the very next query.
create extension if not exists vector;   -- Supabase: or switch it on under Database > Extensions
create schema if not exists ai;

create table if not exists ai.documents (
  id           uuid primary key,
  title        text not null,
  department   text not null,
  visibility   text not null check (visibility in ('department', 'org')),
  status       text not null check (status in ('ready', 'flagged')),
  flag_reasons text[] not null default '{}',
  sha256       text not null,
  filename     text not null,
  mime         text not null,
  uploaded_by  text not null,
  created_at   timestamptz not null default now()
);
create index if not exists documents_sha_idx on ai.documents (sha256);
create index if not exists documents_access_idx on ai.documents (status, visibility, department);

create table if not exists ai.chunks (
  document_id uuid not null references ai.documents (id) on delete cascade,
  part        int  not null,
  content     text not null,
  embed_model text not null,                 -- only vectors from the same model are compared
  embedding   vector(384) not null,          -- bge-small-en-v1.5 (D-051); another size needs its own column or table
  tsv         tsvector generated always as (to_tsvector('english', content)) stored,
  primary key (document_id, part)
);
create index if not exists chunks_hnsw_idx on ai.chunks using hnsw (embedding vector_cosine_ops) with (m = 16, ef_construction = 64);
create index if not exists chunks_tsv_idx on ai.chunks using gin (tsv);

-- Daily model-answer budget per person (the DailyCounter, D-037).
create table if not exists ai.daily_counters (
  day  date not null,
  key  text not null,
  used int  not null default 0,
  primary key (day, key)
);

-- Locked down: no policy, so the browser roles cannot read or write. Only the service connection can.
alter table ai.documents enable row level security;
alter table ai.chunks enable row level security;
alter table ai.daily_counters enable row level security;
