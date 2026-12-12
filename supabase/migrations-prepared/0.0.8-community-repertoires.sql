-- Lot 11 — community opening repertoires (prepared, NOT applied).
-- Apply only after explicit validation. No production apply without authorization.
--
-- Client download confirmation limitation:
-- record_community_download is invoked by the client AFTER a successful local
-- import + durable provenance write. Network drop after provenance but before
-- the RPC leaves the counter uncounted; the client may retry (idempotent per
-- user+version). Stale version / withdrawn pubs drop pending retries.
-- Consultations and failed local imports never call this RPC.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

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

-- Direct INSERT/UPDATE revoked for clients — use publish_community_publication RPC.
drop policy if exists community_publications_author_insert on public.community_publications;
drop policy if exists community_publications_author_update on public.community_publications;

drop policy if exists community_publications_author_delete on public.community_publications;
create policy community_publications_author_delete
  on public.community_publications
  for delete
  using (auth.uid() = author_id);

-- Withdraw remains a narrow author UPDATE via RPC only; protect computed fields.
create or replace function public.community_publications_protect_computed()
returns trigger
language plpgsql
as $$
begin
  if current_setting('anychess.community_rpc', true) = '1' then
    return new;
  end if;
  raise exception 'community_publications writes require publish/withdraw/report RPCs'
    using errcode = '42501';
end;
$$;

drop trigger if exists community_publications_protect_computed_trg
  on public.community_publications;
create trigger community_publications_protect_computed_trg
  before update on public.community_publications
  for each row
  execute function public.community_publications_protect_computed();

create table if not exists public.community_download_events (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.community_publications (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  publication_version integer not null check (publication_version >= 1),
  created_at timestamptz not null default now(),
  unique (publication_id, user_id, publication_version)
);

alter table public.community_download_events enable row level security;

-- No direct INSERT policy — only SECURITY DEFINER RPC may write events.
drop policy if exists community_download_events_insert_own on public.community_download_events;

drop policy if exists community_download_events_read_own on public.community_download_events;
create policy community_download_events_read_own
  on public.community_download_events
  for select
  using (auth.uid() = user_id);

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

drop policy if exists community_reports_read_own on public.community_publication_reports;
create policy community_reports_read_own
  on public.community_publication_reports
  for select
  using (auth.uid() = reporter_id);

-- Server-side content structure / size validation (independent of client metadata).
create or replace function public.validate_community_content(p_content jsonb, p_declared_byte_size integer)
returns void
language plpgsql
immutable
as $$
declare
  v_root text;
  v_folders jsonb;
  v_files jsonb;
  v_sheets jsonb;
  v_folder_ids text[];
  v_file_ids text[];
  v_size integer;
begin
  if p_content is null or jsonb_typeof(p_content) <> 'object' then
    raise exception 'invalid content' using errcode = '22023';
  end if;
  if coalesce((p_content->>'version')::integer, 0) <> 1 then
    raise exception 'invalid content version' using errcode = '22023';
  end if;
  v_root := p_content->>'rootFolderId';
  v_folders := p_content->'folders';
  v_files := p_content->'files';
  v_sheets := coalesce(p_content->'sheets', '[]'::jsonb);
  if v_root is null or jsonb_typeof(v_folders) <> 'array' or jsonb_typeof(v_files) <> 'array' then
    raise exception 'invalid content tree' using errcode = '22023';
  end if;
  if jsonb_array_length(v_folders) < 1 or jsonb_array_length(v_folders) > 500 then
    raise exception 'folder count out of bounds' using errcode = '22023';
  end if;
  if jsonb_array_length(v_files) > 2000 then
    raise exception 'file count out of bounds' using errcode = '22023';
  end if;
  select array_agg(f->>'id') into v_folder_ids from jsonb_array_elements(v_folders) f;
  if v_folder_ids is null or not (v_root = any (v_folder_ids)) then
    raise exception 'root missing from folders' using errcode = '22023';
  end if;
  -- Orphan folder parents / files.
  if exists (
    select 1
      from jsonb_array_elements(v_folders) f
     where f->>'id' <> v_root
       and (f->>'parentId' is null or not ((f->>'parentId') = any (v_folder_ids)))
  ) then
    raise exception 'orphan folder' using errcode = '22023';
  end if;
  if exists (
    select 1
      from jsonb_array_elements(v_files) f
     where f->>'folderId' is null
        or not ((f->>'folderId') = any (v_folder_ids))
        or coalesce(f->>'pgnText', '') = ''
  ) then
    raise exception 'orphan or empty file' using errcode = '22023';
  end if;
  select array_agg(f->>'id') into v_file_ids from jsonb_array_elements(v_files) f;
  if exists (
    select 1
      from jsonb_array_elements(v_sheets) s
     where not ((s->>'folderId') = any (v_folder_ids))
  ) then
    raise exception 'orphan sheet' using errcode = '22023';
  end if;
  -- Real storage size of jsonb (not client-declared JS string length).
  v_size := pg_column_size(p_content);
  if v_size is null or v_size <= 0 or v_size > 16777216 then
    raise exception 'content size out of bounds' using errcode = '22023';
  end if;
  if p_declared_byte_size is null or p_declared_byte_size < 0 or p_declared_byte_size > 16777216 then
    raise exception 'declared byte_size invalid' using errcode = '22023';
  end if;
end;
$$;

-- Author publish / update with server-owned version + CAS.
create or replace function public.publish_community_publication(
  p_payload jsonb,
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_existing public.community_publications%rowtype;
  v_content jsonb;
  v_sha text;
  v_bytes integer;
  v_next_version integer;
  v_row public.community_publications%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  v_content := p_payload->'content';
  v_sha := p_payload->>'content_sha256';
  v_bytes := coalesce((p_payload->>'byte_size')::integer, -1);
  perform public.validate_community_content(v_content, v_bytes);

  if v_sha is null or char_length(v_sha) < 32 then
    raise exception 'content_sha256 required' using errcode = '22023';
  end if;

  perform set_config('anychess.community_rpc', '1', true);

  v_id := nullif(p_payload->>'id', '')::uuid;

  if v_id is null then
    insert into public.community_publications (
      author_id, title, description, public_author_name, side, language,
      version, download_count, report_count,
      line_count, file_count, sheet_count,
      has_pgn_comments, has_folder_sheets, comment_coverage,
      content_sha256, byte_size, content, rights_attested_at,
      published_at, withdrawn_at, updated_at
    ) values (
      v_uid,
      left(trim(p_payload->>'title'), 120),
      left(coalesce(p_payload->>'description', ''), 2000),
      left(trim(p_payload->>'public_author_name'), 80),
      p_payload->>'side',
      p_payload->>'language',
      1, 0, 0,
      greatest(coalesce((p_payload->>'line_count')::integer, 0), 0),
      greatest(coalesce((p_payload->>'file_count')::integer, 0), 0),
      greatest(coalesce((p_payload->>'sheet_count')::integer, 0), 0),
      coalesce((p_payload->>'has_pgn_comments')::boolean, false),
      coalesce((p_payload->>'has_folder_sheets')::boolean, false),
      nullif(p_payload->>'comment_coverage', '')::real,
      v_sha, v_bytes, v_content,
      coalesce((p_payload->>'rights_attested_at')::timestamptz, now()),
      now(), null, now()
    )
    returning * into v_row;
    return to_jsonb(v_row);
  end if;

  select * into v_existing
    from public.community_publications
   where id = v_id
   for update;

  if not found then
    raise exception 'publication missing' using errcode = 'P0002';
  end if;
  if v_existing.author_id <> v_uid then
    raise exception 'publication not owned' using errcode = '42501';
  end if;

  -- CAS: caller must pass the version they read.
  if p_expected_version is null or p_expected_version <> v_existing.version then
    raise exception 'version conflict' using errcode = '40001';
  end if;

  if v_existing.content_sha256 = v_sha and v_existing.content = v_content then
    -- Metadata-only update: keep version.
    v_next_version := v_existing.version;
  else
    -- Any content change bumps version exactly once (server-controlled).
    v_next_version := v_existing.version + 1;
  end if;

  update public.community_publications set
    title = left(trim(p_payload->>'title'), 120),
    description = left(coalesce(p_payload->>'description', ''), 2000),
    public_author_name = left(trim(p_payload->>'public_author_name'), 80),
    side = p_payload->>'side',
    language = p_payload->>'language',
    version = v_next_version,
    line_count = greatest(coalesce((p_payload->>'line_count')::integer, 0), 0),
    file_count = greatest(coalesce((p_payload->>'file_count')::integer, 0), 0),
    sheet_count = greatest(coalesce((p_payload->>'sheet_count')::integer, 0), 0),
    has_pgn_comments = coalesce((p_payload->>'has_pgn_comments')::boolean, false),
    has_folder_sheets = coalesce((p_payload->>'has_folder_sheets')::boolean, false),
    comment_coverage = nullif(p_payload->>'comment_coverage', '')::real,
    content_sha256 = v_sha,
    byte_size = v_bytes,
    content = v_content,
    rights_attested_at = coalesce((p_payload->>'rights_attested_at')::timestamptz, rights_attested_at),
    published_at = coalesce(published_at, now()),
    withdrawn_at = null,
    updated_at = now()
  where id = v_id
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.withdraw_community_publication(p_publication_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.community_publications%rowtype;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  perform set_config('anychess.community_rpc', '1', true);
  update public.community_publications
     set withdrawn_at = now(), updated_at = now()
   where id = p_publication_id
     and author_id = v_uid
  returning * into v_row;
  if not found then
    raise exception 'publication missing' using errcode = 'P0002';
  end if;
  return jsonb_build_object('ok', true, 'id', v_row.id);
end;
$$;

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

create or replace view public.community_publication_catalog
with (security_invoker = true)
as
select
  id, author_id, created_at, updated_at, published_at, withdrawn_at,
  title, description, public_author_name, side, language, version,
  download_count, line_count, file_count, sheet_count,
  has_pgn_comments, has_folder_sheets, comment_coverage,
  content_sha256, byte_size
from public.community_publications
where published_at is not null
  and withdrawn_at is null;

revoke all on public.community_publications from anon, public, authenticated;
revoke all on public.community_download_events from anon, public, authenticated;
revoke all on public.community_publication_reports from anon, public, authenticated;
revoke all on public.community_publication_catalog from anon, public, authenticated;

grant select on public.community_publications to authenticated;
grant select on public.community_publication_catalog to authenticated;
grant select on public.community_download_events to authenticated;
grant select on public.community_publication_reports to authenticated;
revoke all on function public.record_community_download(uuid, integer) from public, anon, authenticated;
grant execute on function public.record_community_download(uuid, integer) to authenticated;
revoke all on function public.report_community_publication(uuid, text) from public, anon, authenticated;
grant execute on function public.report_community_publication(uuid, text) to authenticated;
revoke all on function public.publish_community_publication(jsonb, integer) from public, anon, authenticated;
grant execute on function public.publish_community_publication(jsonb, integer) to authenticated;
revoke all on function public.withdraw_community_publication(uuid) from public, anon, authenticated;
grant execute on function public.withdraw_community_publication(uuid) to authenticated;
revoke all on function public.validate_community_content(jsonb, integer) from public, anon, authenticated;

revoke all on function public.community_publications_protect_computed() from public, anon, authenticated;
commit;
