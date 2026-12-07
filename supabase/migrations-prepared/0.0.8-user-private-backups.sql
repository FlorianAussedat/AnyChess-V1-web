-- Lot 10 — private historical cloud backups (prepared, not auto-applied).
-- Distinct from public.user_documents (live sync LWW docs).
-- Accidental repertoire deletions must NOT cascade into these rows via doc sync.
-- Apply manually in Supabase SQL editor after review. Non-destructive / additive.

create table if not exists public.user_private_backups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  label text,
  inventory jsonb not null default '{}'::jsonb,
  content_sha256 text not null,
  byte_size integer not null check (byte_size >= 0),
  -- Portable .anychess wire payload (gzip/json text). Soft size expected << 32 MiB.
  file_text text not null,
  unique (user_id, content_sha256)
);

create index if not exists user_private_backups_user_created_idx
  on public.user_private_backups (user_id, created_at desc);

alter table public.user_private_backups enable row level security;

drop policy if exists user_private_backups_owner_all on public.user_private_backups;
create policy user_private_backups_owner_all
  on public.user_private_backups
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on public.user_private_backups from anon, public;
grant select, insert, update, delete on public.user_private_backups to authenticated;

-- Retention is application-enforced (keep recent daily + weekly). No destructive SQL here.
