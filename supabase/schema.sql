-- SmartScribe knowledge base: RAG over known smart contract vulnerabilities.
-- Run this once against your Supabase project (SQL Editor, or `psql` with the
-- connection string). Idempotent — safe to re-run.

create extension if not exists vector;

-- ---------------------------------------------------------------------------
-- EMBEDDING WIDTH — read this before switching AI providers.
--
-- A pgvector column is FIXED-WIDTH, and every embedding model emits a
-- different width AND a different geometry. The knowledge base can only be
-- queried with the same model that seeded it.
--
--   Gemini  text-embedding-004      ->  768   (the default used below)
--   NVIDIA  nv-embedqa-e5-v5        -> 1024
--   OpenAI  text-embedding-3-small  -> 1536
--   OpenAI  text-embedding-3-large  -> 3072
--
-- To switch providers: change BOTH vector(...) declarations in this file (the
-- table below and the match_vulnerabilities argument), re-run it, then
-- `npm run seed:kb`. Existing rows are NOT reusable — they live in the old
-- model's vector space — so drop the table first:
--
--   drop table if exists contract_vulnerabilities cascade;
--
-- Groq serves no embeddings API; it is a chat-only provider.
-- ---------------------------------------------------------------------------

create table if not exists contract_vulnerabilities (
  id uuid primary key default gen_random_uuid(),
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  embedding vector(768) not null,
  created_at timestamptz not null default now()
);

-- Stores real analysis runs and the vulnerabilities found in each run.
-- This is separate from the RAG knowledge base above: the knowledge base is
-- seeded with known examples, while this table records actual scans produced
-- by the app for later review.
create table if not exists contract_scan_reports (
  id uuid primary key default gen_random_uuid(),
  source_hash text not null,
  contract_name text,
  source_length integer not null,
  overall_risk text not null,
  engine text not null,
  providers_used text[] not null default '{}'::text[],
  finding_count integer not null default 0,
  analysis jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists contract_scan_reports_source_hash_idx
  on contract_scan_reports (source_hash);

create index if not exists contract_scan_reports_created_at_idx
  on contract_scan_reports (created_at desc);

-- Approximate nearest-neighbor index for cosine similarity search.
-- ivfflat needs `analyze` after bulk inserts to build good lists; requires
-- at least a few hundred rows before the planner will actually use it.
create index if not exists contract_vulnerabilities_embedding_idx
  on contract_vulnerabilities
  using ivfflat (embedding vector_cosine_ops)
  with (lists = 100);

create index if not exists contract_vulnerabilities_metadata_idx
  on contract_vulnerabilities using gin (metadata);

-- RPC used by lib/rag.ts. SECURITY DEFINER + explicit search_path so it
-- works from the anon/service-role client without needing table grants.
create or replace function match_vulnerabilities(
  query_embedding vector(768),
  match_threshold float default 0.72,
  match_count int default 5
)
returns table (
  id uuid,
  content text,
  metadata jsonb,
  similarity float
)
language sql
stable
security definer
set search_path = public
as $$
  select
    contract_vulnerabilities.id,
    contract_vulnerabilities.content,
    contract_vulnerabilities.metadata,
    1 - (contract_vulnerabilities.embedding <=> query_embedding) as similarity
  from contract_vulnerabilities
  where 1 - (contract_vulnerabilities.embedding <=> query_embedding) > match_threshold
  order by contract_vulnerabilities.embedding <=> query_embedding
  limit match_count;
$$;
