-- Lot 04 — sauvegardes cloud SQLite.
-- Une ligne appartient à auth.uid(). Le fichier vit dans un bucket privé.
-- Preview et Dev restent séparés par app_id. Aucune synchronisation métier.
-- Additive. Ne supprime aucune donnée existante.

create table if not exists public.sqlite_cloud_backups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  app_id text not null check (app_id in ('preview', 'dev')),
  owner text not null,
  space_id text not null,
  generation text not null,
  content_sha256 text not null,
  byte_size integer not null check (byte_size > 0 and byte_size <= 33554432),
  inventory jsonb not null default '{}'::jsonb,
  storage_path text not null,
  created_at timestamptz not null default now(),
  unique (user_id, app_id, content_sha256),
  unique (storage_path)
);

create index if not exists sqlite_cloud_backups_owner_app_created_idx
  on public.sqlite_cloud_backups (user_id, app_id, created_at desc);

alter table public.sqlite_cloud_backups enable row level security;

drop policy if exists sqlite_cloud_backups_select_own on public.sqlite_cloud_backups;
create policy sqlite_cloud_backups_select_own
  on public.sqlite_cloud_backups
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists sqlite_cloud_backups_insert_own on public.sqlite_cloud_backups;
create policy sqlite_cloud_backups_insert_own
  on public.sqlite_cloud_backups
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

revoke all on public.sqlite_cloud_backups from anon, public, authenticated;
grant select, insert on public.sqlite_cloud_backups to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'sqlite-cloud-backups',
  'sqlite-cloud-backups',
  false,
  33554432,
  array['application/octet-stream']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists sqlite_cloud_backups_objects_select on storage.objects;
create policy sqlite_cloud_backups_objects_select
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'sqlite-cloud-backups'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists sqlite_cloud_backups_objects_insert on storage.objects;
create policy sqlite_cloud_backups_objects_insert
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'sqlite-cloud-backups'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
