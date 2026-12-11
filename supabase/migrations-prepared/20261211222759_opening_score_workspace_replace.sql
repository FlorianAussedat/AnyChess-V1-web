-- Apply after opening_score_events and the prepared Lot 10/11 RPCs.
begin;

create table public.opening_score_replace_stage (
  owner_id uuid not null references auth.users(id) on delete cascade,
  token text not null,
  event jsonb not null,
  attempt_id text not null,
  sequence bigint not null,
  created_at timestamptz not null default now(),
  primary key(owner_id, token, attempt_id, sequence)
);
alter table public.opening_score_replace_stage enable row level security;
revoke all on public.opening_score_replace_stage from public, anon, authenticated;

create function public.stage_opening_score_replace(p_owner uuid, p_token text, p_events jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare v_owner uuid := auth.uid();
begin
  if v_owner is null or v_owner is distinct from p_owner then
    raise exception 'score_owner_changed' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) not between 1 and 128 or jsonb_typeof(p_events) is distinct from 'array'
     or jsonb_array_length(p_events) > 250 or octet_length(p_events::text) > 2097152 then
    raise exception 'invalid_score_stage' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('anychess-score:' || v_owner::text, 0));
  delete from public.opening_score_replace_stage where owner_id = v_owner and created_at < now() - interval '1 day';
  insert into public.opening_score_replace_stage(owner_id, token, event, attempt_id, sequence)
    select v_owner, p_token, e, e->>'attemptId', (e->>'sequence')::bigint
    from jsonb_array_elements(p_events) e
    on conflict (owner_id, token, attempt_id, sequence) do nothing;
  if exists (
    select 1 from jsonb_array_elements(p_events) e
    join public.opening_score_replace_stage s
      on s.owner_id = v_owner and s.token = p_token and s.attempt_id = (e->>'attemptId')
      and s.sequence = (e->>'sequence')::bigint
    where s.event is distinct from e
  ) then raise exception 'score_stage_conflict' using errcode = '22023'; end if;
end;
$$;
revoke all on function public.stage_opening_score_replace(uuid,text,jsonb) from public, anon;
grant execute on function public.stage_opening_score_replace(uuid,text,jsonb) to authenticated;

create function public.replace_workspace_with_score(
  p_owner uuid, p_token text, p_event_count integer, p_expected_generation bigint,
  p_documents jsonb, p_generation_doc_key text, p_generation_payload jsonb, p_new_generation bigint
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := auth.uid();
  v_generation bigint;
  v_result jsonb;
begin
  if v_owner is null or v_owner is distinct from p_owner then
    raise exception 'score_owner_changed' using errcode = '42501';
  end if;
  if p_token is null or char_length(p_token) not between 1 and 128 or p_event_count is null or p_event_count not between 0 and 100000
     or p_expected_generation is null or p_new_generation is null
     or p_generation_doc_key is distinct from 'anychess.cloud.workspaceGeneration.v1'
     or (p_generation_payload->>'generation')::bigint is distinct from p_new_generation
     or p_generation_payload->>'ownerId' is distinct from v_owner::text then
    raise exception 'invalid_score_replace' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('anychess-score:' || v_owner::text, 0));
  perform 1 from public.user_documents where user_id = v_owner for update;
  select (payload->>'generation')::bigint into v_generation from public.user_documents
    where user_id = v_owner and doc_key = p_generation_doc_key and deleted_at is null;
  if coalesce(v_generation, 0) <> p_expected_generation then
    raise exception 'stale_score_generation' using errcode = '22023';
  end if;
  if p_event_count <> (select count(*) from public.opening_score_replace_stage
    where owner_id = v_owner and token = p_token) then
    raise exception 'incomplete_score_stage' using errcode = '22023';
  end if;
  v_result := public.replace_user_workspace_atomic(
    p_documents, p_generation_doc_key, p_generation_payload, p_new_generation);
  insert into public.opening_score_events(owner_id, generation, attempt_id, sequence, fingerprint, event)
    select v_owner, p_new_generation, attempt_id, sequence,
      sha256(convert_to(event::text, 'UTF8')), event
    from public.opening_score_replace_stage where owner_id = v_owner and token = p_token;
  delete from public.opening_score_replace_stage where owner_id = v_owner and token = p_token;
  return v_result;
end;
$$;
revoke all on function public.replace_workspace_with_score(uuid,text,integer,bigint,jsonb,text,jsonb,bigint)
  from public, anon;
grant execute on function public.replace_workspace_with_score(uuid,text,integer,bigint,jsonb,text,jsonb,bigint)
  to authenticated;

-- A stale application version is a permanent CAS rejection using the same request.
-- Do not expose SQL serialization_failure to HTTP gateways that retry transactions.
alter function public.publish_community_publication(jsonb,integer)
  rename to publish_community_publication_impl;
revoke all on function public.publish_community_publication_impl(jsonb,integer)
  from public, anon, authenticated;
create function public.publish_community_publication(p_payload jsonb, p_expected_version integer default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public.publish_community_publication_impl(p_payload, p_expected_version);
exception when serialization_failure then
  raise exception 'version conflict' using errcode = 'PT409';
end;
$$;
revoke all on function public.publish_community_publication(jsonb,integer) from public, anon;
grant execute on function public.publish_community_publication(jsonb,integer) to authenticated;
commit;
