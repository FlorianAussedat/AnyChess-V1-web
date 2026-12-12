-- Lot 10 — private historical cloud backups (prepared, not auto-applied).
-- Distinct from public.user_documents (live sync LWW docs).
-- Accidental repertoire deletions must NOT cascade into these rows via doc sync.
-- Apply manually in Supabase SQL editor after review. Non-destructive / additive.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table if not exists public.user_private_backups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  label text,
  -- manual backups are user-kept; automatic follow app retention.
  source text not null default 'manual' check (source in ('manual', 'automatic')),
  keep_forever boolean not null default false,
  inventory jsonb not null default '{}'::jsonb,
  content_sha256 text not null,
  byte_size integer not null check (byte_size >= 0),
  -- Portable .anychess wire payload (gzip/json text). Soft size expected << 32 MiB.
  file_text text not null,
  unique (user_id, content_sha256)
);

-- Additive upgrades when the table already existed without source columns:
alter table public.user_private_backups
  add column if not exists source text;
alter table public.user_private_backups
  add column if not exists keep_forever boolean;
update public.user_private_backups
  set source = coalesce(source, 'manual'),
      keep_forever = coalesce(keep_forever, false)
  where source is null or keep_forever is null;

create index if not exists user_private_backups_user_created_idx
  on public.user_private_backups (user_id, created_at desc);

alter table public.user_private_backups enable row level security;

drop policy if exists user_private_backups_owner_all on public.user_private_backups;
create policy user_private_backups_owner_all
  on public.user_private_backups
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

revoke all on public.user_private_backups from anon, public, authenticated;
grant select, insert, update, delete on public.user_private_backups to authenticated;

-- Retention is application-enforced (keep recent daily + weekly). No destructive SQL here.
commit;
