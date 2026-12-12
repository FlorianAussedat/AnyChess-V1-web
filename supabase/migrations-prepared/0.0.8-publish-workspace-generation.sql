-- Lot 10 — transactional workspace generation publish (prepared, NOT applied).
-- Ensures a keep-local / global replace cannot publish a generation that is not
-- strictly greater than the currently stored remote generation for that user.
--
-- Apply only after explicit validation. Does not rewrite live sync docs other
-- than the workspace-generation key.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.publish_workspace_generation(
  p_doc_key text,
  p_payload jsonb,
  p_updated_at timestamptz,
  p_new_generation bigint
)
returns public.user_documents
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.user_documents;
  v_remote_gen bigint := 0;
  v_row public.user_documents;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_doc_key is null or p_doc_key = '' then
    raise exception 'doc_key required' using errcode = '22023';
  end if;
  if p_new_generation is null or p_new_generation < 1 then
    raise exception 'generation must be >= 1' using errcode = '22023';
  end if;

  select * into v_existing
  from public.user_documents
  where user_id = v_uid and doc_key = p_doc_key
  for update;

  if found and v_existing.payload is not null then
    begin
      v_remote_gen := coalesce((v_existing.payload ->> 'generation')::bigint, 0);
    exception when others then
      v_remote_gen := 0;
    end;
  end if;

  if p_new_generation <= v_remote_gen then
    raise exception 'generation_not_strictly_greater'
      using errcode = 'P0001';
  end if;

  insert into public.user_documents as ud (
    user_id, doc_key, payload, updated_at, deleted_at, revision
  ) values (
    v_uid,
    p_doc_key,
    p_payload,
    coalesce(p_updated_at, now()),
    null,
    1
  )
  on conflict (user_id, doc_key) do update
    set payload = excluded.payload,
        updated_at = excluded.updated_at,
        deleted_at = null,
        revision = ud.revision + 1
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.publish_workspace_generation(text, jsonb, timestamptz, bigint) from public, anon, authenticated;
grant execute on function public.publish_workspace_generation(text, jsonb, timestamptz, bigint) to authenticated;
commit;
