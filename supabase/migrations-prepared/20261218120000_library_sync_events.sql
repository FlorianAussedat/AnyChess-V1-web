-- Prepared for an isolated test environment. Requires user_documents and workspace generation.
-- Mirrors opening_score_events: RPC-only writes, owner session guard, paginated pull.
-- Do not apply to production project zqfxnzwtptepulmgpxhb without an explicit GO.
begin;

create table public.library_sync_events (
  owner_id uuid not null references auth.users (id) on delete cascade,
  generation bigint not null check (generation >= 0),
  position bigint generated always as identity,
  entity_kind text not null check (entity_kind in ('game', 'folder', 'deleted')),
  entity_id text not null check (char_length(entity_id) between 1 and 128),
  revision bigint not null check (revision >= 0),
  digest text not null check (char_length(digest) = 64 and digest ~ '^[0-9a-f]{64}$'),
  payload text not null check (octet_length(payload) <= 1048576),
  primary key (owner_id, generation, position),
  unique (owner_id, generation, entity_kind, entity_id, revision, digest)
);
alter table public.library_sync_events enable row level security;
revoke all on public.library_sync_events from public, anon, authenticated;
grant select on public.library_sync_events to authenticated;
create policy read_own_library_sync on public.library_sync_events for select to authenticated
  using (owner_id = (select auth.uid()));

-- Definer is required for RPC-only inserts. Clients may only read their rows.
-- The expected owner is a session-change guard. The stored owner comes from auth.uid().
create function public.append_library_sync_events(
  p_expected_owner uuid, p_generation bigint, p_events jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_generation bigint;
  v_event jsonb;
  v_kind text;
  v_id text;
  v_revision bigint;
  v_digest text;
  v_payload text;
begin
  if v_owner is null or v_owner is distinct from p_expected_owner then
    raise exception 'library_owner_changed' using errcode = '42501';
  end if;
  if p_generation is null or p_generation < 0 or
     jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'invalid_library_page' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 50 or octet_length(p_events::text) > 2097152 then
    raise exception 'library_page_too_large' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('anychess-library:' || v_owner::text, 0));
  select (payload ->> 'generation')::bigint into v_generation
    from public.user_documents where user_id = v_owner and
      doc_key = 'anychess.cloud.workspaceGeneration.v1' and deleted_at is null for share;
  if coalesce(v_generation, 0) <> p_generation then
    raise exception 'stale_library_generation' using errcode = '22023';
  end if;
  for v_event in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(v_event) is distinct from 'object' then
      raise exception 'invalid_library_event' using errcode = '22023';
    end if;
    v_kind := v_event ->> 'kind';
    v_id := v_event ->> 'id';
    v_digest := lower(v_event ->> 'digest');
    v_payload := v_event ->> 'payload';
    if v_kind is null or v_kind not in ('game', 'folder', 'deleted')
      or v_id is null or char_length(v_id) not between 1 and 128
      or jsonb_typeof(v_event -> 'revision') is distinct from 'number'
      or (v_event ->> 'revision') !~ '^(0|[1-9][0-9]{0,15})$'
      or (v_event ->> 'revision')::numeric > 9007199254740991
      or v_digest is null or v_digest !~ '^[0-9a-f]{64}$'
      or v_payload is null or octet_length(v_payload) > 1048576 then
      raise exception 'invalid_library_event' using errcode = '22023';
    end if;
    v_revision := (v_event ->> 'revision')::bigint;
    -- Same revision, different digest → conflict (do not overwrite).
    if exists (
      select 1 from public.library_sync_events
      where owner_id = v_owner and generation = p_generation
        and entity_kind = v_kind and entity_id = v_id and revision = v_revision
        and digest is distinct from v_digest
    ) then
      raise exception 'library_sync_conflict' using errcode = '23505';
    end if;
    insert into public.library_sync_events
      (owner_id, generation, entity_kind, entity_id, revision, digest, payload)
    values (v_owner, p_generation, v_kind, v_id, v_revision, v_digest, v_payload)
    on conflict (owner_id, generation, entity_kind, entity_id, revision, digest) do nothing;
  end loop;
end;
$$;
revoke all on function public.append_library_sync_events(uuid, bigint, jsonb) from public, anon;
grant execute on function public.append_library_sync_events(uuid, bigint, jsonb) to authenticated;

create function public.pull_library_sync_events(
  p_expected_owner uuid, p_generation bigint, p_after text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_generation bigint;
  v_after bigint;
  v_page jsonb;
begin
  if v_owner is null or v_owner is distinct from p_expected_owner then
    raise exception 'library_owner_changed' using errcode = '42501';
  end if;
  if p_generation is null or p_generation < 0
     or p_after is null or p_after !~ '^(0|[1-9][0-9]{0,18})$' then
    raise exception 'invalid_library_cursor' using errcode = '22023';
  end if;
  v_after := p_after::bigint;
  select (payload ->> 'generation')::bigint into v_generation
    from public.user_documents where user_id = v_owner and
      doc_key = 'anychess.cloud.workspaceGeneration.v1' and deleted_at is null;
  if coalesce(v_generation, 0) <> p_generation then
    raise exception 'stale_library_generation' using errcode = '22023';
  end if;
  with candidates as (
    select position, entity_kind, entity_id, revision, digest, payload
      from public.library_sync_events
      where owner_id = v_owner and generation = p_generation and position > v_after
      order by position limit 51
  ), numbered as (
    select position, entity_kind, entity_id, revision, digest, payload,
      row_number() over (order by position) as n,
      sum(octet_length(payload)) over (order by position) as bytes
    from candidates
  )
  select jsonb_build_object(
    'cursor', coalesce(max(position) filter (where n <= 50 and bytes <= 2097152), v_after)::text,
    'more', coalesce(bool_or(n > 50 or bytes > 2097152), false),
    'events', coalesce(
      jsonb_agg(
        jsonb_build_object(
          'kind', entity_kind,
          'id', entity_id,
          'revision', revision,
          'digest', digest,
          'payload', payload
        ) order by position
      ) filter (where n <= 50 and bytes <= 2097152),
      '[]'::jsonb
    )
  ) into v_page from numbered;
  return v_page;
end;
$$;
revoke all on function public.pull_library_sync_events(uuid, bigint, text) from public, anon;
grant execute on function public.pull_library_sync_events(uuid, bigint, text) to authenticated;

commit;
