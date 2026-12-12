-- Lot 10 — atomic full workspace replace (prepared, NOT applied).
-- Replaces every user_documents row for the caller in one transaction and
-- publishes a workspace generation that is strictly greater than the prior
-- remote generation. Sequential client upserts are NOT an acceptable substitute.
--
-- Apply only after explicit validation. Do not run in production from this PR alone.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create or replace function public.replace_user_workspace_atomic(
  p_documents jsonb,
  p_generation_doc_key text,
  p_generation_payload jsonb,
  p_new_generation bigint
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_remote_gen bigint := 0;
  v_row jsonb;
  v_doc_key text;
  v_payload jsonb;
  v_deleted_at timestamptz;
  v_updated_at timestamptz;
  v_count int := 0;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_documents is null or jsonb_typeof(p_documents) <> 'array' then
    raise exception 'documents must be a jsonb array' using errcode = '22023';
  end if;
  if p_generation_doc_key is null or p_generation_doc_key = '' then
    raise exception 'generation doc_key required' using errcode = '22023';
  end if;
  if p_new_generation is null or p_new_generation < 1 then
    raise exception 'generation must be >= 1' using errcode = '22023';
  end if;

  -- Lock every existing row for this user so concurrent writers cannot interleave.
  perform 1 from public.user_documents where user_id = v_uid for update;

  select coalesce((payload ->> 'generation')::bigint, 0)
    into v_remote_gen
  from public.user_documents
  where user_id = v_uid and doc_key = p_generation_doc_key;

  v_remote_gen := coalesce(v_remote_gen, 0);
  if p_new_generation <= v_remote_gen then
    raise exception 'generation_not_strictly_greater'
      using errcode = 'P0001';
  end if;

  -- Tombstone everything first, then upsert the desired inventory.
  update public.user_documents
     set deleted_at = coalesce(deleted_at, now()),
         payload = null,
         updated_at = now(),
         revision = revision + 1
   where user_id = v_uid
     and deleted_at is null;

  for v_row in select * from jsonb_array_elements(p_documents)
  loop
    v_doc_key := v_row ->> 'doc_key';
    if v_doc_key is null or v_doc_key = '' then
      raise exception 'doc_key required on each document' using errcode = '22023';
    end if;
    v_payload := v_row -> 'payload';
    if v_payload is not null and jsonb_typeof(v_payload) = 'null' then
      v_payload := null;
    end if;
    v_deleted_at := nullif(v_row ->> 'deleted_at', '')::timestamptz;
    v_updated_at := coalesce(nullif(v_row ->> 'updated_at', '')::timestamptz, now());

    insert into public.user_documents as ud (
      user_id, doc_key, payload, updated_at, deleted_at, revision
    ) values (
      v_uid, v_doc_key, v_payload, v_updated_at, v_deleted_at, 1
    )
    on conflict (user_id, doc_key) do update
      set payload = excluded.payload,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at,
          revision = ud.revision + 1;
    v_count := v_count + 1;
  end loop;

  -- Publish generation last inside the same transaction.
  insert into public.user_documents as ud (
    user_id, doc_key, payload, updated_at, deleted_at, revision
  ) values (
    v_uid, p_generation_doc_key, p_generation_payload, now(), null, 1
  )
  on conflict (user_id, doc_key) do update
    set payload = excluded.payload,
        updated_at = excluded.updated_at,
        deleted_at = null,
        revision = ud.revision + 1;

  return jsonb_build_object(
    'ok', true,
    'document_count', v_count,
    'generation', p_new_generation
  );
end;
$$;

revoke all on function public.replace_user_workspace_atomic(jsonb, text, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.replace_user_workspace_atomic(jsonb, text, jsonb, bigint) to authenticated;
commit;
