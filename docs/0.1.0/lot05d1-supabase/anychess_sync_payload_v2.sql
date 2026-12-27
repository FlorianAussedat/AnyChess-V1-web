-- AnyChess 0.1.0 — Lot 05D.1 — Validation des charges canoniques de version 2.
-- FICHIER LOCAL NON APPLIQUÉ. Complète docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql.
-- Aucune migration distante. À exécuter seulement dans un environnement isolé autorisé.

begin;

create function anychess_sync.canonical_json(v jsonb, depth integer default 0) returns text
language plpgsql immutable set search_path = '' as $$
declare
  t text := jsonb_typeof(v);
  n text;
  out text;
begin
  if depth > 32 then raise exception 'depth'; end if;
  case t
    when 'null', 'boolean' then return v::text;
    when 'string' then return to_json(v #>> '{}')::text;
    when 'number' then
      n := v::text;
      if n !~ '^-?[0-9]{1,16}$' or abs(n::numeric) > 9007199254740991 then raise exception 'number'; end if;
      return n;
    when 'array' then
      select coalesce(string_agg(anychess_sync.canonical_json(e, depth + 1), ',' order by i), '')
        into out from jsonb_array_elements(v) with ordinality as x(e, i);
      return '[' || out || ']';
    else
      if depth + 1 > 32 and v <> '{}'::jsonb then raise exception 'depth'; end if;
      select coalesce(string_agg(to_json(k)::text || ':' || anychess_sync.canonical_json(e, depth + 1), ',' order by k collate "C"), '')
        into out from jsonb_each(v) as x(k, e);
      return '{' || out || '}';
  end case;
end $$;

create function anychess_sync.has_keys(v jsonb, keys text[]) returns boolean
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'object'
    then v ?& keys and (select count(*) from jsonb_object_keys(v)) = cardinality(keys) else false end
$$;

create function anychess_sync.is_str(v jsonb) returns boolean
language sql immutable set search_path = '' as $$ select coalesce(jsonb_typeof(v) = 'string', false) $$;

create function anychess_sync.opt_str(v jsonb) returns boolean
language sql immutable set search_path = '' as $$ select coalesce(jsonb_typeof(v) in ('string', 'null'), false) $$;

create function anychess_sync.is_int(v jsonb) returns boolean
language sql immutable set search_path = '' as $$ select coalesce(jsonb_typeof(v) = 'number', false) $$;

create function anychess_sync.opt_id(v jsonb) returns boolean
language sql immutable set search_path = '' as $$ select coalesce(jsonb_typeof(v) = 'null', false) or anychess_sync.valid_id(v) $$;

create function anychess_sync.is_comment(v jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(v) = 'string' and (v #>> '{}') ~ '[^ \t\n\r]', false)
$$;

create function anychess_sync.valid_move(m jsonb, idx integer) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  t text := jsonb_typeof(m);
  x jsonb;
begin
  if t = 'string' then return true; end if;
  if t = 'array' then
    if jsonb_array_length(m) not in (2, 3) or not anychess_sync.is_str(m -> 0) or not anychess_sync.is_str(m -> 1) then return false; end if;
    if jsonb_array_length(m) = 2 then return true; end if;
    x := m -> 2;
    return jsonb_typeof(x) = 'object' and x <> '{}'::jsonb and not (x ?| array['ply', 'san', 'fenAfter'])
      and not anychess_sync.is_comment(x -> 'comment');
  end if;
  if t <> 'object' or not anychess_sync.is_str(m -> 'san') then return false; end if;
  if anychess_sync.is_comment(m -> 'comment') and m -> 'ply' = to_jsonb(idx + 1) and idx < 999999 then
    return false;
  end if;
  return true;
end $$;

create function anychess_sync.valid_payload_v2(p_kind text, p_id text, p_payload text, p_deleted boolean) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  b jsonb;
  m jsonb;
  s jsonb;
  prev text;
  cut integer;
  tail text;
  k text;
begin
  begin
    b := p_payload::jsonb;
    if jsonb_typeof(b) <> 'object' or b -> 'v' is distinct from '2'::jsonb then return false; end if;
    if anychess_sync.canonical_json(b) <> p_payload then return false; end if;
  exception when others then
    return false;
  end;
  if p_kind = 'annotation' then
    cut := strpos(reverse(p_id), ':');
    if cut = 0 or cut >= char_length(p_id) then return false; end if;
    tail := right(p_id, cut - 1);
    if tail !~ '^[1-9][0-9]{0,5}$' then return false; end if;
  end if;
  if p_kind = 'folder' and p_id = 'folder_system_unfiled' then return false; end if;
  if p_deleted then
    return anychess_sync.has_keys(b, array['v', 'id', 'deleted']) and b -> 'id' = to_jsonb(p_id) and b -> 'deleted' = 'true'::jsonb;
  end if;
  if p_kind = 'folder' then
    return anychess_sync.has_keys(b, array['v', 'id', 'name', 'parentId', 'systemKey', 'sortIndex', 'createdAt', 'updatedAt'])
      and b -> 'id' = to_jsonb(p_id)
      and anychess_sync.is_str(b -> 'name') and b ->> 'name' <> ''
      and anychess_sync.opt_id(b -> 'parentId')
      and anychess_sync.opt_str(b -> 'systemKey') and (b ->> 'systemKey') is distinct from 'unfiled'
      and (jsonb_typeof(b -> 'sortIndex') = 'null' or anychess_sync.is_int(b -> 'sortIndex'))
      and anychess_sync.is_int(b -> 'createdAt') and anychess_sync.is_int(b -> 'updatedAt');
  elsif p_kind = 'annotation' then
    return anychess_sync.has_keys(b, array['v', 'gameId', 'ply', 'target', 'comment', 'clock'])
      and b -> 'gameId' = to_jsonb(left(p_id, char_length(p_id) - cut))
      and b -> 'ply' = to_jsonb(tail::integer)
      and anychess_sync.is_comment(b -> 'comment')
      and anychess_sync.is_str(b -> 'target') and (b ->> 'target') ~ '^[0-9a-f]{64}$'
      and anychess_sync.opt_str(b -> 'clock');
  elsif p_kind <> 'game' then
    return false;
  end if;
  if not anychess_sync.has_keys(b, array['v', 'id', 'folderId', 'displayName', 'fingerprint', 'movesFingerprint', 'headers',
    'initialFen', 'moves', 'hasVariations', 'result', 'white', 'black', 'gameDate', 'importedAt', 'sourceFileName', 'platform',
    'externalId', 'unknownFields', 'analysisMeta', 'source', 'extraAnnotations']) then
    return false;
  end if;
  if b -> 'id' <> to_jsonb(p_id) or not anychess_sync.opt_id(b -> 'folderId') then return false; end if;
  foreach k in array array['displayName', 'result', 'white', 'black', 'gameDate', 'sourceFileName', 'platform', 'externalId',
    'unknownFields', 'analysisMeta'] loop
    if not anychess_sync.opt_str(b -> k) then return false; end if;
  end loop;
  foreach k in array array['fingerprint', 'movesFingerprint', 'initialFen'] loop
    if not anychess_sync.is_str(b -> k) then return false; end if;
  end loop;
  if jsonb_typeof(b -> 'headers') <> 'object' or jsonb_typeof(b -> 'moves') <> 'array'
     or jsonb_typeof(b -> 'hasVariations') <> 'boolean' or not anychess_sync.is_int(b -> 'importedAt')
     or jsonb_typeof(b -> 'extraAnnotations') <> 'array' then
    return false;
  end if;
  for m, cut in select value, (ordinality - 1)::integer from jsonb_array_elements(b -> 'moves') with ordinality loop
    if not anychess_sync.valid_move(m, cut) then return false; end if;
  end loop;
  s := b -> 'source';
  if jsonb_typeof(s) <> 'null' and not (anychess_sync.has_keys(s, array['pgn', 'provenance'])
     and anychess_sync.is_str(s -> 'pgn') and anychess_sync.opt_str(s -> 'provenance')) then
    return false;
  end if;
  for m in select value from jsonb_array_elements(b -> 'extraAnnotations') loop
    if not (anychess_sync.has_keys(m, array['kind', 'payload', 'updatedAt']) and anychess_sync.is_str(m -> 'kind')
       and m ->> 'kind' <> '' and left(m ->> 'kind', 13) <> 'move-comment:'
       and anychess_sync.is_str(m -> 'payload') and anychess_sync.is_int(m -> 'updatedAt')) then
      return false;
    end if;
    if prev is not null and (prev collate "C") >= ((m ->> 'kind') collate "C") then return false; end if;
    prev := m ->> 'kind';
  end loop;
  return true;
end $$;

create or replace function anychess_sync.validate_op(o jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  k anychess_sync.entity_kinds;
  v_version bigint;
begin
  if jsonb_typeof(o) <> 'object' or not anychess_sync.valid_id(o -> 'opId') or not anychess_sync.valid_id(o -> 'entityId')
     or coalesce(o ->> 'kind', '') not in ('upsert', 'delete')
     or anychess_sync.num(o -> 'baseRevision') is null
     or coalesce(anychess_sync.num(o -> 'seq'), 0) < 1
     or anychess_sync.num(o -> 'payloadVersion') is null
     or jsonb_typeof(o -> 'payload') is distinct from 'string' then
    return 'invalid_op';
  end if;
  if octet_length(o ->> 'payload') > 1048576 then return 'payload_too_large'; end if;
  if coalesce(o ->> 'digest', '') !~ '^[0-9a-f]{64}$' then return 'invalid_op'; end if;
  select * into k from anychess_sync.entity_kinds where entity_kind = o ->> 'entityKind';
  if not found then return 'unsupported_kind'; end if;
  v_version := anychess_sync.num(o -> 'payloadVersion');
  if v_version < k.min_payload or v_version > k.max_payload then return 'unsupported_payload'; end if;
  if encode(sha256(convert_to(o ->> 'payload', 'UTF8')), 'hex') <> o ->> 'digest' then return 'digest_mismatch'; end if;
  if v_version = 2 and not coalesce(anychess_sync.valid_payload_v2(k.entity_kind, o ->> 'entityId', o ->> 'payload', o ->> 'kind' = 'delete'), false) then
    return 'invalid_payload';
  end if;
  return null;
end $$;

-- Called only after validate_op. The system folder is implicit in version 2.
create or replace function anychess_sync.parent_of(p_kind text, p_id text, p_payload text, out kind text, out id text)
language plpgsql immutable set search_path = '' as $$
declare
  body jsonb;
  v jsonb;
  cut integer;
begin
  if p_kind = 'annotation' then
    cut := strpos(reverse(p_id), ':');
    if cut > 0 and cut < char_length(p_id) then
      kind := 'game';
      id := left(p_id, char_length(p_id) - cut);
    end if;
    return;
  end if;
  if p_kind not in ('game', 'folder') then return; end if;
  begin
    body := p_payload::jsonb;
  exception when others then
    return;
  end;
  if jsonb_typeof(body) <> 'object' then return; end if;
  v := body -> case when p_kind = 'game' then 'folderId' else 'parentId' end;
  if jsonb_typeof(v) = 'string' and (v #>> '{}') <> '' then
    if body -> 'v' = '2'::jsonb and (v #>> '{}') = 'folder_system_unfiled' then return; end if;
    kind := 'folder';
    id := v #>> '{}';
  end if;
end $$;

create function anychess_sync.annotation_target(g jsonb, ply integer) returns text
language plpgsql immutable set search_path = '' as $$
declare
  moves jsonb := g -> 'moves';
  m jsonb := moves -> (ply - 1);
  sans jsonb;
begin
  if m is null or jsonb_typeof(m) = 'string' then return null; end if;
  if jsonb_typeof(m) = 'object' and m -> 'ply' is distinct from to_jsonb(ply) then return null; end if;
  select jsonb_agg(case jsonb_typeof(e) when 'string' then e when 'array' then e -> 0 else e -> 'san' end order by i)
    into sans from jsonb_array_elements(moves) with ordinality as x(e, i) where i <= ply;
  return encode(sha256(convert_to(anychess_sync.canonical_json(jsonb_build_array('anychess-move-v1', g -> 'initialFen', sans)), 'UTF8')), 'hex');
end $$;

create or replace function anychess_sync.reference_conflict(s anychess_sync.spaces, o jsonb) returns text
language plpgsql stable set search_path = '' as $$
declare
  v_kind text := o ->> 'entityKind';
  v_id text := o ->> 'entityId';
  p record;
  t anychess_sync.entities;
  depth integer := 0;
begin
  if o ->> 'kind' = 'delete' then
    if exists (select 1 from anychess_sync.entities c where c.user_id = s.user_id and c.app_id = s.app_id
      and c.parent_kind = v_kind and c.parent_id = v_id and not c.deleted) then
      return 'has_children';
    end if;
    return null;
  end if;
  select * into p from anychess_sync.parent_of(v_kind, v_id, o ->> 'payload');
  if p.id is null then return null; end if;
  if v_kind = 'folder' and p.id = v_id then return 'reference_cycle'; end if;
  select * into t from anychess_sync.entities where user_id = s.user_id and app_id = s.app_id and entity_kind = p.kind and entity_id = p.id;
  if not found then return 'parent_missing'; end if;
  if t.deleted then return 'parent_deleted'; end if;
  if v_kind = 'annotation' and anychess_sync.num(o -> 'payloadVersion') = 2 then
    if t.payload_version <> 2 then return 'target_mismatch'; end if;
    if anychess_sync.annotation_target(t.payload::jsonb, ((o ->> 'payload')::jsonb ->> 'ply')::integer)
       is distinct from ((o ->> 'payload')::jsonb ->> 'target') then
      return 'target_mismatch';
    end if;
  end if;
  if v_kind = 'folder' then
    while depth < 64 loop
      if t.parent_id is null then return null; end if;
      if t.parent_id = v_id then return 'reference_cycle'; end if;
      select * into t from anychess_sync.entities where user_id = s.user_id and app_id = s.app_id and entity_kind = 'folder' and entity_id = t.parent_id;
      if not found then return null; end if;
      depth := depth + 1;
    end loop;
    return 'reference_cycle';
  end if;
  return null;
end $$;

update anychess_sync.entity_kinds set max_payload = 2 where entity_kind in ('folder', 'game', 'annotation');

revoke all on function anychess_sync.canonical_json(jsonb, integer), anychess_sync.has_keys(jsonb, text[]),
  anychess_sync.is_str(jsonb), anychess_sync.opt_str(jsonb), anychess_sync.is_int(jsonb), anychess_sync.opt_id(jsonb),
  anychess_sync.is_comment(jsonb), anychess_sync.valid_move(jsonb, integer), anychess_sync.annotation_target(jsonb, integer), anychess_sync.valid_payload_v2(text, text, text, boolean)
  from public, anon, authenticated;
grant execute on function anychess_sync.canonical_json(jsonb, integer), anychess_sync.has_keys(jsonb, text[]),
  anychess_sync.is_str(jsonb), anychess_sync.opt_str(jsonb), anychess_sync.is_int(jsonb), anychess_sync.opt_id(jsonb),
  anychess_sync.is_comment(jsonb), anychess_sync.valid_move(jsonb, integer), anychess_sync.annotation_target(jsonb, integer), anychess_sync.valid_payload_v2(text, text, text, boolean)
  to anychess_sync_writer;

commit;
