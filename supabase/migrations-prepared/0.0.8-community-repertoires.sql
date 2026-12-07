-- Lot 11 — community opening repertoires (prepared, NOT applied).
-- Public catalog of author-owned publications. Strictly separate from
-- user_documents (personal sync) and user_private_backups.
-- Apply only after explicit validation. No paid services.
--
-- Client download confirmation limitation:
-- record_community_download is invoked by the client AFTER a successful local
-- import. A network drop after import but before the RPC leaves the counter
-- uncounted; the client may retry (idempotent per user+version). Consultations
-- and failed local imports never call this RPC. A malicious client could claim
-- a download without importing — accepted V1 limit without a server-side
-- content delivery pipeline.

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
  comment_coverage real check (comment_coverage is null or (comment_coverage >= 0 and comment_coverage <= 1)),
  content_sha256 text not null,
  byte_size integer not null check (byte_size >= 0 and byte_size <= 16777216),
  -- Sanitized repertoire payload (folders/files/pgn/sheets only). Never personal stats.
  content jsonb not null,
  rights_attested_at timestamptz not null,
  report_count integer not null default 0 check (report_count >= 0),
  constraint community_publications_sha_len check (char_length(content_sha256) between 32 and 128)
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

drop policy if exists community_publications_author_read on public.community_publications;
create policy community_publications_author_read
  on public.community_publications
  for select
  using (auth.uid() = author_id);

drop policy if exists community_publications_author_insert on public.community_publications;
create policy community_publications_author_insert
  on public.community_publications
  for insert
  with check (
    auth.uid() = author_id
    and download_count = 0
    and report_count = 0
    and version = 1
    and published_at is not null
    and withdrawn_at is null
  );

-- Authors may update their own rows, but computed fields are protected by trigger.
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

-- Block direct client writes to download_count / report_count / version bumps
-- except when a SECURITY DEFINER RPC sets local config anychess.community_rpc.
create or replace function public.community_publications_protect_computed()
returns trigger
language plpgsql
as $$
begin
  if current_setting('anychess.community_rpc', true) = '1' then
    return new;
  end if;
  -- Authors bump version themselves when publishing a new content revision;
  -- they must not invent download_count / report_count.
  if new.download_count is distinct from old.download_count then
    raise exception 'download_count is server-managed' using errcode = '42501';
  end if;
  if new.report_count is distinct from old.report_count then
    raise exception 'report_count is server-managed' using errcode = '42501';
  end if;
  if new.version < old.version then
    raise exception 'version cannot decrease' using errcode = '22000';
  end if;
  if new.version > old.version + 1 then
    raise exception 'version may only increment by 1' using errcode = '22000';
  end if;
  if new.author_id is distinct from old.author_id then
    raise exception 'author_id is immutable' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists community_publications_protect_computed_trg
  on public.community_publications;
create trigger community_publications_protect_computed_trg
  before update on public.community_publications
  for each row
  execute function public.community_publications_protect_computed();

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

-- SECURITY DEFINER: increments download_count atomically without relying on
-- author-only UPDATE RLS. Invoker cannot forge auth.uid().
create or replace function public.record_community_download(
  p_publication_id uuid,
  p_publication_version integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rowcount integer := 0;
  v_count integer;
  v_pub_version integer;
  v_published_at timestamptz;
  v_withdrawn_at timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  if p_publication_version is null or p_publication_version < 1 then
    raise exception 'invalid publication version' using errcode = '22023';
  end if;

  select version, published_at, withdrawn_at
    into v_pub_version, v_published_at, v_withdrawn_at
    from public.community_publications
   where id = p_publication_id
   for update;

  if not found then
    raise exception 'publication missing' using errcode = 'P0002';
  end if;

  if v_withdrawn_at is not null or v_published_at is null then
    raise exception 'publication unavailable' using errcode = 'P0002';
  end if;

  -- Reject fictional / stale version numbers (must match the live published version).
  if v_pub_version is distinct from p_publication_version then
    raise exception 'publication version mismatch' using errcode = '22023';
  end if;

  insert into public.community_download_events (
    publication_id, user_id, publication_version
  ) values (
    p_publication_id, v_uid, p_publication_version
  )
  on conflict (publication_id, user_id, publication_version) do nothing;

  get diagnostics v_rowcount = row_count;

  if v_rowcount > 0 then
    perform set_config('anychess.community_rpc', '1', true);
    update public.community_publications
       set download_count = download_count + 1
     where id = p_publication_id
    returning download_count into v_count;
  else
    select download_count into v_count
      from public.community_publications
     where id = p_publication_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'counted', (v_rowcount > 0),
    'download_count', coalesce(v_count, 0)
  );
end;
$$;

-- Report channel: inserts report + increments report_count via DEFINER helper.
create or replace function public.report_community_publication(
  p_publication_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_rowcount integer := 0;
  v_report_count integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_reason is null or char_length(trim(p_reason)) < 1 or char_length(p_reason) > 500 then
    raise exception 'invalid reason' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.community_publications
     where id = p_publication_id
       and published_at is not null
       and withdrawn_at is null
  ) then
    raise exception 'publication missing' using errcode = 'P0002';
  end if;

  insert into public.community_publication_reports (
    publication_id, reporter_id, reason
  ) values (
    p_publication_id, v_uid, trim(p_reason)
  )
  on conflict (publication_id, reporter_id) do nothing;

  get diagnostics v_rowcount = row_count;

  if v_rowcount > 0 then
    perform set_config('anychess.community_rpc', '1', true);
    update public.community_publications
       set report_count = report_count + 1
     where id = p_publication_id
    returning report_count into v_report_count;
  else
    select report_count into v_report_count
      from public.community_publications
     where id = p_publication_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'recorded', (v_rowcount > 0),
    'report_count', coalesce(v_report_count, 0)
  );
end;
$$;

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

-- Meta-only catalog view (hides content jsonb for list endpoints).
create or replace view public.community_publication_catalog
with (security_invoker = true)
as
select
  id,
  author_id,
  created_at,
  updated_at,
  published_at,
  withdrawn_at,
  title,
  description,
  public_author_name,
  side,
  language,
  version,
  download_count,
  line_count,
  file_count,
  sheet_count,
  has_pgn_comments,
  has_folder_sheets,
  comment_coverage,
  content_sha256,
  byte_size
from public.community_publications
where published_at is not null
  and withdrawn_at is null;

revoke all on public.community_publications from anon, public;
revoke all on public.community_download_events from anon, public;
revoke all on public.community_publication_reports from anon, public;
revoke all on public.community_publication_catalog from anon, public;

grant select, insert, update, delete on public.community_publications to authenticated;
grant select on public.community_publication_catalog to authenticated;
grant select, insert on public.community_download_events to authenticated;
grant select, insert on public.community_publication_reports to authenticated;

revoke all on function public.record_community_download(uuid, integer) from public;
grant execute on function public.record_community_download(uuid, integer) to authenticated;
revoke all on function public.report_community_publication(uuid, text) from public;
grant execute on function public.report_community_publication(uuid, text) to authenticated;
