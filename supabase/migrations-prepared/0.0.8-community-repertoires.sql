-- Lot 11 — community opening repertoires (prepared, NOT applied).
-- Public catalog of author-owned publications. Strictly separate from
-- user_documents (personal sync) and user_private_backups.
-- Apply only after explicit validation. No paid services.

create table if not exists public.community_publications (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  withdrawn_at timestamptz,
  title text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  public_author_name text not null check (char_length(public_author_name) between 1 and 80),
  side text not null check (side in ('white', 'black')),
  language text not null check (language in ('fr', 'en')),
  version integer not null default 1 check (version >= 1),
  download_count integer not null default 0 check (download_count >= 0),
  line_count integer not null default 0 check (line_count >= 0),
  file_count integer not null default 0 check (file_count >= 0),
  sheet_count integer not null default 0 check (sheet_count >= 0),
  has_pgn_comments boolean not null default false,
  has_folder_sheets boolean not null default false,
  content_sha256 text not null,
  byte_size integer not null check (byte_size >= 0 and byte_size <= 16777216),
  -- Sanitized repertoire payload (folders/files/pgn/sheets only). Never personal stats.
  content jsonb not null,
  rights_attested_at timestamptz not null,
  report_count integer not null default 0 check (report_count >= 0)
);

create index if not exists community_publications_catalog_idx
  on public.community_publications (withdrawn_at, published_at desc)
  where withdrawn_at is null and published_at is not null;

create index if not exists community_publications_author_idx
  on public.community_publications (author_id, updated_at desc);

create index if not exists community_publications_popularity_idx
  on public.community_publications (download_count desc, published_at desc)
  where withdrawn_at is null and published_at is not null;

alter table public.community_publications enable row level security;

-- Public read of published, non-withdrawn rows (authenticated users only for V1).
drop policy if exists community_publications_public_read on public.community_publications;
create policy community_publications_public_read
  on public.community_publications
  for select
  using (
    auth.uid() is not null
    and published_at is not null
    and withdrawn_at is null
  );

-- Authors can always read their own rows (including drafts/withdrawn).
drop policy if exists community_publications_author_read on public.community_publications;
create policy community_publications_author_read
  on public.community_publications
  for select
  using (auth.uid() = author_id);

drop policy if exists community_publications_author_insert on public.community_publications;
create policy community_publications_author_insert
  on public.community_publications
  for insert
  with check (auth.uid() = author_id);

drop policy if exists community_publications_author_update on public.community_publications;
create policy community_publications_author_update
  on public.community_publications
  for update
  using (auth.uid() = author_id)
  with check (auth.uid() = author_id);

drop policy if exists community_publications_author_delete on public.community_publications;
create policy community_publications_author_delete
  on public.community_publications
  for delete
  using (auth.uid() = author_id);

-- Reliable download counter: one row per (publication, user, version) success.
create table if not exists public.community_download_events (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.community_publications (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  publication_version integer not null check (publication_version >= 1),
  created_at timestamptz not null default now(),
  unique (publication_id, user_id, publication_version)
);

alter table public.community_download_events enable row level security;

drop policy if exists community_download_events_insert_own on public.community_download_events;
create policy community_download_events_insert_own
  on public.community_download_events
  for insert
  with check (auth.uid() = user_id);

drop policy if exists community_download_events_read_own on public.community_download_events;
create policy community_download_events_read_own
  on public.community_download_events
  for select
  using (auth.uid() = user_id);

create or replace function public.record_community_download(
  p_publication_id uuid,
  p_publication_version integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_inserted boolean := false;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  insert into public.community_download_events (
    publication_id, user_id, publication_version
  ) values (
    p_publication_id, v_uid, p_publication_version
  )
  on conflict (publication_id, user_id, publication_version) do nothing;

  get diagnostics v_inserted = row_count;
  -- row_count is 1 on insert, 0 on conflict
  if v_inserted then
    update public.community_publications
       set download_count = download_count + 1
     where id = p_publication_id
       and withdrawn_at is null
       and published_at is not null
    returning download_count into v_count;
  else
    select download_count into v_count
      from public.community_publications
     where id = p_publication_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'counted', v_inserted,
    'download_count', coalesce(v_count, 0)
  );
end;
$$;

-- Simple report channel (abuse minimum).
create table if not exists public.community_publication_reports (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.community_publications (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade,
  reason text not null check (char_length(reason) between 1 and 500),
  created_at timestamptz not null default now(),
  unique (publication_id, reporter_id)
);

alter table public.community_publication_reports enable row level security;

drop policy if exists community_reports_insert_own on public.community_publication_reports;
create policy community_reports_insert_own
  on public.community_publication_reports
  for insert
  with check (auth.uid() = reporter_id);

drop policy if exists community_reports_read_own on public.community_publication_reports;
create policy community_reports_read_own
  on public.community_publication_reports
  for select
  using (auth.uid() = reporter_id);

revoke all on public.community_publications from anon, public;
revoke all on public.community_download_events from anon, public;
revoke all on public.community_publication_reports from anon, public;
grant select, insert, update, delete on public.community_publications to authenticated;
grant select, insert on public.community_download_events to authenticated;
grant select, insert on public.community_publication_reports to authenticated;
revoke all on function public.record_community_download(uuid, integer) from public;
grant execute on function public.record_community_download(uuid, integer) to authenticated;
