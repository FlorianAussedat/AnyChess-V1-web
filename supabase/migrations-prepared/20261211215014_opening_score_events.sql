-- Prepared for an isolated test environment. Requires user_documents and workspace generation.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table public.opening_score_events (
  owner_id uuid not null references auth.users (id) on delete cascade,
  generation bigint not null check (generation >= 0),
  position bigint generated always as identity,
  attempt_id text not null,
  sequence bigint not null,
  fingerprint bytea not null,
  event jsonb not null,
  primary key (owner_id, generation, position),
  unique (owner_id, generation, attempt_id, sequence, fingerprint)
);
alter table public.opening_score_events enable row level security;
revoke all on public.opening_score_events from public, anon, authenticated;
grant select on public.opening_score_events to authenticated;
revoke all on sequence public.opening_score_events_position_seq from public, anon, authenticated;
create policy read_own_score on public.opening_score_events for select to authenticated
  using (owner_id = (select auth.uid()));

-- Definer is required for RPC-only inserts. Clients may only read their rows.
-- The expected owner is a session-change guard. The stored owner comes from auth.uid().
create function public.append_opening_score_events(
  p_expected_owner uuid, p_generation bigint, p_events jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_generation bigint;
  v_event jsonb;
begin
  if v_owner is null or v_owner is distinct from p_expected_owner then
    raise exception 'score_owner_changed' using errcode = '42501';
  end if;
  if p_generation is null or p_generation < 0 or
     jsonb_typeof(p_events) is distinct from 'array' then
    raise exception 'invalid_score_page' using errcode = '22023';
  end if;
  if jsonb_array_length(p_events) > 250 or octet_length(p_events::text) > 2097152 then
    raise exception 'score_page_too_large' using errcode = '22023';
  end if;
  -- Serialize allocation and commit order for this owner's cursor.
  perform pg_advisory_xact_lock(hashtextextended('anychess-score:' || v_owner::text, 0));
  select (payload ->> 'generation')::bigint into v_generation
    from public.user_documents where user_id = v_owner and
      doc_key = 'anychess.cloud.workspaceGeneration.v1' and deleted_at is null for share;
  if coalesce(v_generation, 0) <> p_generation then
    raise exception 'stale_score_generation' using errcode = '22023';
  end if;
  for v_event in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(v_event) is distinct from 'object' or v_event -> 'rulesVersion' is distinct from '1'::jsonb
      or jsonb_typeof(v_event -> 'attemptId') is distinct from 'string'
      or char_length(v_event ->> 'attemptId') not between 1 and 128
      or jsonb_typeof(v_event -> 'episodeId') is distinct from 'string'
      or char_length(v_event ->> 'episodeId') not between 1 and 128
      or coalesce(v_event ->> 'mode', '') not in ('play','recite')
      or coalesce(v_event ->> 'kind', '') not in
        ('start','knowledge','progress','wrong','hint','reveal','complete','interrupt','leave')
      or jsonb_typeof(v_event -> 'at') is distinct from 'number'
      or (v_event ->> 'at') !~ '^(0|[1-9][0-9]{0,15})$'
      or (v_event ->> 'at')::numeric > 8640000000000000
      or coalesce(jsonb_typeof(v_event -> 'line'), '') not in ('object','null')
      or jsonb_typeof(v_event -> 'sequence') is distinct from 'number'
      or (v_event ->> 'sequence') !~ '^(0|[1-9][0-9]{0,15})$'
      or (v_event ->> 'sequence')::numeric > 9007199254740991 then
      raise exception 'invalid_score_event' using errcode = '22023';
    end if;
    insert into public.opening_score_events (owner_id, generation, attempt_id, sequence, fingerprint, event)
    values (v_owner, p_generation, v_event ->> 'attemptId', (v_event ->> 'sequence')::bigint,
      sha256(convert_to(v_event::text, 'UTF8')), v_event)
    on conflict (owner_id, generation, attempt_id, sequence, fingerprint) do nothing;
  end loop;
end;
$$;
revoke all on function public.append_opening_score_events(uuid, bigint, jsonb) from public, anon;
grant execute on function public.append_opening_score_events(uuid, bigint, jsonb) to authenticated;

create function public.pull_opening_score_events(
  p_expected_owner uuid, p_generation bigint, p_after bigint
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_generation bigint;
  v_page jsonb;
begin
  if v_owner is null or v_owner is distinct from p_expected_owner then
    raise exception 'score_owner_changed' using errcode = '42501';
  end if;
  if p_generation is null or p_generation < 0 or p_after is null or p_after < 0 then
    raise exception 'invalid_score_cursor' using errcode = '22023';
  end if;
  select (payload ->> 'generation')::bigint into v_generation
    from public.user_documents where user_id = v_owner and
      doc_key = 'anychess.cloud.workspaceGeneration.v1' and deleted_at is null;
  if coalesce(v_generation, 0) <> p_generation then
    raise exception 'stale_score_generation' using errcode = '22023';
  end if;
  with candidates as (
    select position, event from public.opening_score_events
      where owner_id = v_owner and generation = p_generation and position > p_after
      order by position limit 251
  ), numbered as (
    select position, event, row_number() over (order by position) as n,
      sum(octet_length(event::text)) over (order by position) as bytes
    from candidates
  )
  select jsonb_build_object(
    'cursor', coalesce(max(position) filter (where n <= 250 and bytes <= 2097152), p_after)::text,
    'more', coalesce(bool_or(n > 250 or bytes > 2097152), false),
    'events', coalesce(jsonb_agg(event order by position) filter (where n <= 250 and bytes <= 2097152), '[]'::jsonb)
  ) into v_page from numbered;
  return v_page;
end;
$$;
revoke all on function public.pull_opening_score_events(uuid, bigint, bigint) from public, anon;
grant execute on function public.pull_opening_score_events(uuid, bigint, bigint) to authenticated;

commit;
