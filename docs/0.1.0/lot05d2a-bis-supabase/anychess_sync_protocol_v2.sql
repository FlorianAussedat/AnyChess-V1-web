-- AnyChess 0.1.0 — Lot 05D.2A bis — Protocole 2 : réponses bornées et versions de conflit immuables.
-- FICHIER LOCAL NON APPLIQUÉ. S'applique après anychess_sync_v1.sql (et, pour le contrat final,
-- anychess_sync_payload_v2.sql et anychess_sync_hardening.sql).
-- Aucune migration distante. À exécuter seulement dans un environnement isolé autorisé.

begin;
grant create on schema anychess_sync to anychess_sync_writer;

-- Suspension explicite du service, distincte d'un refus de droits.
create table anychess_sync.service (
  id boolean primary key default true check (id),
  suspended boolean not null default false
);
insert into anychess_sync.service default values;

-- Version distante qui a provoqué un conflit. Le contenu reste dans entities tant
-- que cette révision est courante ; il n'est copié dans blobs qu'au remplacement.
create table anychess_sync.versions (
  user_id uuid not null,
  app_id text not null,
  entity_kind text not null,
  entity_id text collate "C" not null,
  revision bigint not null check (revision >= 1),
  change_seq bigint not null check (change_seq >= 1),
  deleted boolean not null,
  payload_version integer not null,
  digest bytea not null check (octet_length(digest) = 32),
  origin_install_id text not null,
  anchor text not null check (anchor ~ '^[0-9a-f]{16}$'),
  bytes integer not null check (bytes between 0 and 1048576),
  primary key (user_id, app_id, entity_kind, entity_id, revision),
  foreign key (user_id, app_id) references anychess_sync.spaces on delete cascade
);
create index versions_change_idx on anychess_sync.versions (user_id, app_id, change_seq);
create index versions_digest_idx on anychess_sync.versions (user_id, app_id, digest);

-- Une seule copie physique par contenu et par espace.
create table anychess_sync.blobs (
  user_id uuid not null,
  app_id text not null,
  digest bytea not null check (octet_length(digest) = 32),
  payload text not null check (octet_length(payload) <= 1048576),
  primary key (user_id, app_id, digest),
  foreign key (user_id, app_id) references anychess_sync.spaces on delete cascade
);
create index receipts_conflict_idx on anychess_sync.receipts (user_id, app_id, change_seq) where outcome = 'conflict';

alter table anychess_sync.service enable row level security;
alter table anychess_sync.versions enable row level security;
alter table anychess_sync.blobs enable row level security;
revoke all on anychess_sync.service, anychess_sync.versions, anychess_sync.blobs from public, anon, authenticated;
grant select on anychess_sync.service to anychess_sync_writer;
grant select, insert, update, delete on anychess_sync.versions, anychess_sync.blobs to anychess_sync_writer;
create policy service_read on anychess_sync.service for select to anychess_sync_writer using (true);
create policy versions_own on anychess_sync.versions for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);
create policy blobs_own on anychess_sync.blobs for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);

-- Octets d'un texte écrit dans une chaîne JSON, échappements compris.
create function anychess_sync.json_bytes(p text) returns bigint
language sql immutable set search_path = '' as $$
  select octet_length(to_json(p)::text)::bigint - 2
$$;

-- Borne haute d'une entité sérialisée. Identique à entityWireBytes côté client.
create function anychess_sync.wire_bytes(e anychess_sync.entities, p_payload text) returns bigint
language sql immutable set search_path = '' as $$
  select 512 + anychess_sync.json_bytes(e.entity_id) + anychess_sync.json_bytes(e.origin_install_id) + anychess_sync.json_bytes(p_payload)
$$;

create function anychess_sync.wire_ref(e anychess_sync.entities, p_content text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'entityKind', e.entity_kind, 'entityId', e.entity_id, 'revision', e.revision,
    'changeSeq', e.change_seq, 'deleted', e.deleted, 'payloadVersion', e.payload_version,
    'payload', '', 'digest', encode(e.digest, 'hex'), 'originInstallId', e.origin_install_id, 'anchor', e.anchor,
    'content', p_content, 'bytes', octet_length(e.payload))
$$;

create function anychess_sync.budget(p_request jsonb) returns bigint
language plpgsql set search_path = '' as $$
declare
  v bigint;
begin
  if not p_request ? 'maxBytes' then return 1048576; end if;
  v := anychess_sync.num(p_request -> 'maxBytes');
  if v is null or v < 65536 or v > 1048576 then perform anychess_sync.fail('invalid_request'); end if;
  return v;
end $$;

create function anychess_sync.known(p_request jsonb) returns text[]
language plpgsql set search_path = '' as $$
declare
  k jsonb := p_request -> 'known';
begin
  if k is null then return '{}'; end if;
  if jsonb_typeof(k) <> 'array' or jsonb_array_length(k) > 200 or exists (
    select 1 from jsonb_array_elements(k) x where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^[0-9a-f]{64}$') then
    perform anychess_sync.fail('invalid_request');
  end if;
  return array(select jsonb_array_elements_text(k));
end $$;

create function anychess_sync.keep_version(e anychess_sync.entities) returns void
language sql set search_path = '' as $$
  insert into anychess_sync.blobs (user_id, app_id, digest, payload)
  select e.user_id, e.app_id, e.digest, e.payload
  where not e.deleted and exists (select 1 from anychess_sync.versions v
    where v.user_id = e.user_id and v.app_id = e.app_id and v.entity_kind = e.entity_kind
      and v.entity_id = e.entity_id and v.revision = e.revision)
  on conflict do nothing
$$;

create function anychess_sync.release_versions(p_user uuid, p_app text) returns void
language sql set search_path = '' as $$
  delete from anychess_sync.versions v where v.user_id = p_user and v.app_id = p_app and not exists (
    select 1 from anychess_sync.receipts r where r.user_id = p_user and r.app_id = p_app
      and r.outcome = 'conflict' and r.change_seq = v.change_seq);
  delete from anychess_sync.blobs b where b.user_id = p_user and b.app_id = p_app and not exists (
    select 1 from anychess_sync.versions v where v.user_id = p_user and v.app_id = p_app and v.digest = b.digest);
$$;

create or replace function anychess_sync.receipt_json(o jsonb, r anychess_sync.receipts, p_replayed boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v anychess_sync.versions;
begin
  if r.fingerprint <> anychess_sync.fingerprint(o) then return anychess_sync.rejected(o, 'op_id_reused'); end if;
  if r.outcome = 'conflict' then
    select * into v from anychess_sync.versions
      where user_id = r.user_id and app_id = r.app_id and entity_kind = o ->> 'entityKind'
        and entity_id = o ->> 'entityId' and revision = r.revision;
    return jsonb_build_object('opId', r.op_id, 'outcome', 'conflict', 'reason', r.reason,
      'remote', case when found then jsonb_build_object(
        'entityKind', v.entity_kind, 'entityId', v.entity_id, 'revision', v.revision, 'changeSeq', v.change_seq,
        'deleted', v.deleted, 'payloadVersion', v.payload_version, 'digest', encode(v.digest, 'hex'),
        'originInstallId', v.origin_install_id, 'anchor', v.anchor, 'bytes', v.bytes) end,
      'replayed', p_replayed);
  end if;
  return jsonb_build_object('opId', r.op_id, 'outcome', r.outcome, 'revision', r.revision, 'changeSeq', r.change_seq,
    'proof', 'ack:' || r.op_id || ':' || (o ->> 'digest'), 'replayed', p_replayed);
end $$;

-- Enveloppe seule d'une opération : l'empreinte du reçu couvre tous ces champs.
create function anychess_sync.validate_ref(o jsonb) returns text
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
     or coalesce(o ->> 'digest', '') !~ '^[0-9a-f]{64}$' then
    return 'invalid_op';
  end if;
  select * into k from anychess_sync.entity_kinds where entity_kind = o ->> 'entityKind';
  if not found then return 'unsupported_kind'; end if;
  v_version := anychess_sync.num(o -> 'payloadVersion');
  if v_version < k.min_payload or v_version > k.max_payload then return 'unsupported_payload'; end if;
  return null;
end $$;

create or replace function anychess_sync.lookup(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  o jsonb;
  r anychess_sync.receipts;
  v_code text;
  v_out jsonb[] := '{}';
begin
  perform anychess_sync.check_batch(p_request -> 'ops');
  for o in select value from jsonb_array_elements(p_request -> 'ops') loop
    if jsonb_typeof(o) = 'object' and not o ? 'payload' then v_code := anychess_sync.validate_ref(o);
    else v_code := anychess_sync.validate_op(o);
    end if;
    if v_code is not null then
      v_out := v_out || anychess_sync.rejected(o, v_code);
      continue;
    end if;
    select * into r from anychess_sync.receipts where user_id = s.user_id and app_id = s.app_id and op_id = o ->> 'opId';
    v_out := v_out || coalesce(case when found then anychess_sync.receipt_json(o, r, true) end, 'null'::jsonb);
  end loop;
  return jsonb_build_object('results', to_jsonb(v_out));
end $$;

-- Lecture progressive d'un contenu immuable, par tranches d'octets UTF-8 en base64.
create function anychess_sync.content(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  v_budget bigint := anychess_sync.budget(p_request);
  v_items jsonb := p_request -> 'items';
  it jsonb;
  v_out jsonb[] := '{}';
  v_free bigint := v_budget - 4096;
  v_room bigint;
  v_payload text;
  v_raw bytea;
  v_part bytea;
  v_off bigint;
  v_rev bigint;
  v_digest bytea;
  v_head jsonb;
  v_found boolean;
  v_fragment bigint := 1048576;
begin
  if p_request ? 'fragmentBytes' then
    v_fragment := anychess_sync.num(p_request -> 'fragmentBytes');
    if v_fragment is null or v_fragment < 1024 or v_fragment > 1048576 then perform anychess_sync.fail('invalid_request'); end if;
  end if;
  if v_items is null or jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    perform anychess_sync.fail('invalid_request');
  end if;
  if jsonb_array_length(v_items) > 50 then perform anychess_sync.fail('batch_too_large'); end if;
  for it in select value from jsonb_array_elements(v_items) loop
    if jsonb_typeof(it) <> 'object' or jsonb_typeof(it -> 'entityKind') is distinct from 'string'
       or not anychess_sync.valid_id(it -> 'entityId') or coalesce(anychess_sync.num(it -> 'revision'), 0) < 1
       or jsonb_typeof(it -> 'digest') is distinct from 'string' or (it ->> 'digest') !~ '^[0-9a-f]{64}$'
       or anychess_sync.num(it -> 'offset') is null then
      perform anychess_sync.fail('invalid_request');
    end if;
  end loop;
  for it in select value from jsonb_array_elements(v_items) loop
    v_off := anychess_sync.num(it -> 'offset');
    v_rev := anychess_sync.num(it -> 'revision');
    v_digest := decode(it ->> 'digest', 'hex');
    v_head := jsonb_build_object('entityKind', it ->> 'entityKind', 'entityId', it ->> 'entityId',
      'revision', v_rev, 'digest', it ->> 'digest', 'offset', v_off);
    v_free := v_free - 512 - anychess_sync.json_bytes(it ->> 'entityId');
    v_room := least(v_fragment, greatest(0, (v_free / 4) * 3));
    exit when v_room = 0 and cardinality(v_out) > 0;
    select e.payload into v_payload from anychess_sync.entities e
      where e.user_id = s.user_id and e.app_id = s.app_id and e.entity_kind = it ->> 'entityKind'
        and e.entity_id = it ->> 'entityId' and e.revision = v_rev and e.digest = v_digest;
    v_found := found;
    if not v_found then
      select case when v.deleted then '' else b.payload end into v_payload
        from anychess_sync.versions v
        left join anychess_sync.blobs b on b.user_id = v.user_id and b.app_id = v.app_id and b.digest = v.digest
        where v.user_id = s.user_id and v.app_id = s.app_id and v.entity_kind = it ->> 'entityKind'
          and v.entity_id = it ->> 'entityId' and v.revision = v_rev and v.digest = v_digest;
      v_found := found and v_payload is not null;
    end if;
    if not v_found then
      v_out := v_out || (v_head || '{"missing": true}'::jsonb);
      continue;
    end if;
    v_raw := convert_to(v_payload, 'UTF8');
    if v_off > octet_length(v_raw) then perform anychess_sync.fail('invalid_request'); end if;
    v_part := substring(v_raw from (v_off + 1)::integer for greatest(v_room, 3)::integer);
    v_out := v_out || (v_head || jsonb_build_object('data', translate(encode(v_part, 'base64'), E'\n', ''), 'total', octet_length(v_raw)));
    v_free := v_free - ((octet_length(v_part) + 2) / 3) * 4;
    exit when v_off + octet_length(v_part) < octet_length(v_raw);
  end loop;
  return jsonb_build_object('chunks', to_jsonb(v_out));
end $$;

create or replace function anychess_sync.caller(p_request jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_user uuid := anychess_sync.uid();
begin
  if exists (select 1 from anychess_sync.service where suspended) then perform anychess_sync.fail('service_disabled'); end if;
  if v_user is null
     or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous', 'false') = 'true' then
    perform anychess_sync.fail('unauthenticated');
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then perform anychess_sync.fail('invalid_request'); end if;
  if anychess_sync.num(p_request -> 'protocol') is distinct from 2 then perform anychess_sync.fail('unsupported_protocol'); end if;
  if (p_request ->> 'expectedUserId') is distinct from v_user::text then perform anychess_sync.fail('owner_mismatch'); end if;
  if coalesce(p_request ->> 'appId', '') not in ('preview', 'dev') then perform anychess_sync.fail('unsupported_app'); end if;
  if not anychess_sync.valid_id(p_request -> 'installId') then perform anychess_sync.fail('invalid_request'); end if;
  return v_user;
end $$;

create or replace function anychess_sync.open(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := anychess_sync.caller(p_request);
  v_app text := p_request ->> 'appId';
  v_install text := p_request ->> 'installId';
  v_restore bigint := anychess_sync.num(p_request -> 'restoreEpoch');
  v_settled bigint := anychess_sync.num(p_request -> 'settledSeq');
  v_epoch uuid := gen_random_uuid();
  s anychess_sync.spaces;
  i anychess_sync.installations;
  c record;
  v_status text;
  v_cursor bigint;
  v_broken boolean := false;
  v_found boolean;
  v_mode text;
  v_oldest anychess_sync.installations;
begin
  if v_restore is null or v_settled is null then perform anychess_sync.fail('invalid_request'); end if;
  begin
    insert into anychess_sync.spaces (user_id, app_id, space_epoch, chain) values (v_user, v_app, v_epoch, anychess_sync.genesis(v_epoch))
      on conflict do nothing;
  exception when foreign_key_violation then
    -- The only foreign key of spaces is auth.users: the token outlived its account.
    perform anychess_sync.fail('account_deleted');
  end;
  select * into s from anychess_sync.spaces where user_id = v_user and app_id = v_app for update;
  select * into i from anychess_sync.installations where user_id = v_user and app_id = v_app and install_id = v_install;
  v_found := found;
  if coalesce(jsonb_typeof(p_request -> 'cursor'), 'null') <> 'null' then
    select * into c from anychess_sync.classify(s, p_request ->> 'cursor');
    v_status := c.status;
    if v_status = 'ok' then v_cursor := c.seq; end if;
    v_broken := v_status = 'discontinuity'
      or (v_status = 'unanchored' and (not v_found or i.last_seen_at >= now() - interval '180 days'));
  end if;
  if not v_found then
    if (select count(*) from anychess_sync.installations where user_id = v_user and app_id = v_app) >= 20 then
      select * into v_oldest from anychess_sync.installations where user_id = v_user and app_id = v_app
        order by last_seen_at limit 1;
      if v_oldest.last_seen_at >= now() - interval '180 days' then perform anychess_sync.fail('quota_exceeded'); end if;
      delete from anychess_sync.installations where user_id = v_user and app_id = v_app and install_id = v_oldest.install_id;
    end if;
    insert into anychess_sync.installations (user_id, app_id, install_id, mode, restore_epoch, settled_seq)
      values (v_user, v_app, v_install,
        case when v_broken then 'discontinuity' when v_restore > 0 then 'restore' else 'initial' end, v_restore, v_settled)
      returning * into i;
  else
    if v_broken and i.mode is distinct from 'discontinuity' then v_mode := 'discontinuity';
    elsif v_restore <> i.restore_epoch then v_mode := case when i.mode = 'discontinuity' then 'discontinuity' else 'restore' end;
    elsif i.last_seen_at < now() - interval '180 days' and coalesce(i.mode, 'initial') = 'initial' then v_mode := 'expired';
    elsif i.state = 'ready' and v_cursor is null then v_mode := 'expired';
    end if;
    update anychess_sync.installations set
      generation = generation + case when v_mode is null then 0 else 1 end,
      state = case when v_mode is null then state else 'reconciling' end,
      mode = coalesce(v_mode, mode),
      snapshot_cursor = case when v_mode is null then snapshot_cursor end,
      snapshot_done = case when v_mode is null then snapshot_done else false end,
      restore_epoch = v_restore,
      cursor_seq = case when v_mode is null and state = 'ready' then greatest(cursor_seq, v_cursor) else cursor_seq end,
      settled_seq = greatest(settled_seq, v_settled),
      last_seen_at = now()
      where user_id = v_user and app_id = v_app and install_id = v_install
      returning * into i;
  end if;
  return jsonb_build_object('protocol', 2, 'spaceEpoch', s.space_epoch,
    'head', anychess_sync.issue(s, s.head), 'floor', anychess_sync.floor_cursor(s),
    'liveCount', s.live_count, 'stateHash', anychess_sync.state_text(s.state_hash),
    'generation', i.generation, 'state', i.state, 'mode', i.mode);
end $$;

create or replace function anychess_sync.push(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  i anychess_sync.installations := anychess_sync.installation(s, p_request);
  v_settled bigint := anychess_sync.num(p_request -> 'settledSeq');
  o jsonb;
  r anychess_sync.receipts;
  e anychess_sync.entities;
  k anychess_sync.entity_kinds;
  v_code text;
  v_out jsonb[] := '{}';
  v_deletes bigint;
  v_base bigint;
  v_seq bigint;
  v_version integer;
  v_deleting boolean;
  v_exists boolean;
  v_digest bytea;
  v_outcome text;
  v_reason text;
  v_revision bigint;
  v_change bigint;
  v_payload text;
  v_delta bigint;
  v_parent record;
begin
  if i.state <> 'ready' then perform anychess_sync.fail('reconcile_required'); end if;
  perform anychess_sync.check_batch(p_request -> 'ops');
  if v_settled is null then perform anychess_sync.fail('invalid_request'); end if;
  if i.delete_window_at < now() - interval '1 day' then
    i.delete_window_at := now();
    i.deletes := 0;
  end if;
  select count(*) into v_deletes from jsonb_array_elements(p_request -> 'ops') x
    where x ->> 'kind' = 'delete' and not exists (
      select 1 from anychess_sync.receipts q where q.user_id = s.user_id and q.app_id = s.app_id and q.op_id = x ->> 'opId');
  if v_deletes > 0 and (p_request -> 'confirmMassDelete') is distinct from 'true'::jsonb
     and (i.deletes + v_deletes > 200
          or (i.deletes + v_deletes >= 20 and (i.deletes + v_deletes) * 2 > s.live_count + i.deletes)) then
    perform anychess_sync.fail('mass_delete_refused');
  end if;

  for o in select value from jsonb_array_elements(p_request -> 'ops') loop
    v_code := anychess_sync.validate_op(o);
    if v_code is not null then
      v_out := v_out || (anychess_sync.rejected(o, v_code));
      continue;
    end if;
    select * into r from anychess_sync.receipts where user_id = s.user_id and app_id = s.app_id and op_id = o ->> 'opId';
    if found then
      v_out := v_out || (anychess_sync.receipt_json(o, r, true));
      continue;
    end if;

    select * into k from anychess_sync.entity_kinds where entity_kind = o ->> 'entityKind';
    select * into e from anychess_sync.entities
      where user_id = s.user_id and app_id = s.app_id and entity_kind = k.entity_kind and entity_id = o ->> 'entityId';
    v_exists := found;
    v_base := anychess_sync.num(o -> 'baseRevision');
    v_seq := anychess_sync.num(o -> 'seq');
    v_version := anychess_sync.num(o -> 'payloadVersion');
    v_deleting := o ->> 'kind' = 'delete';
    v_digest := decode(o ->> 'digest', 'hex');
    v_outcome := 'applied';
    v_reason := null;

    if v_seq <= i.receipt_floor then v_reason := 'stale_operation';
    elsif not v_exists then
      if v_deleting then v_outcome := 'converged';
      elsif v_base > 0 then v_reason := 'entity_missing';
      end if;
    elsif e.deleted and v_deleting then v_outcome := 'converged';
    elsif not e.deleted and not v_deleting and e.digest = v_digest and e.payload_version = v_version then v_outcome := 'converged';
    elsif e.deleted and (not k.recreatable or v_base <> e.revision) then v_reason := 'tombstoned';
    elsif v_base <> e.revision then v_reason := 'revision_mismatch';
    elsif not v_deleting and v_version < e.payload_version then v_reason := 'payload_downgrade';
    end if;
    if v_reason is null and v_outcome = 'applied' then v_reason := anychess_sync.reference_conflict(s, o); end if;
    if v_reason is not null then v_outcome := 'conflict'; end if;

    v_revision := case when v_exists then e.revision else 0 end;
    v_change := case when v_exists then e.change_seq else 0 end;

    if v_outcome = 'applied' then
      v_payload := case when v_deleting then '' else o ->> 'payload' end;
      v_delta := octet_length(v_payload) - case when v_exists then octet_length(e.payload) else 0 end;
      if v_delta > 0 and s.bytes_used + v_delta > s.quota_bytes then
        v_out := v_out || (jsonb_build_object('opId', o ->> 'opId', 'outcome', 'deferred', 'code', 'quota_exceeded'));
        continue;
      end if;
      if v_exists then perform anychess_sync.keep_version(e); end if;
      if v_exists and not e.deleted then
        s.state_hash := mod(s.state_hash - anychess_sync.state_term(e.entity_kind, e.entity_id, e.revision, e.digest) + 281474976710656, 281474976710656);
      end if;
      s.bytes_used := s.bytes_used + v_delta;
      if not v_exists or (e.deleted and not v_deleting) then s.live_count := s.live_count + 1;
      elsif not e.deleted and v_deleting then
        s.live_count := s.live_count - 1;
        i.deletes := i.deletes + 1;
      end if;
      s.head := s.head + 1;
      v_revision := v_revision + 1;
      v_change := s.head;
      if not v_deleting then
        s.state_hash := mod(s.state_hash + anychess_sync.state_term(k.entity_kind, o ->> 'entityId', v_revision, v_digest), 281474976710656);
      end if;
      s.chain := anychess_sync.next_anchor(s.chain, v_change, k.entity_kind, o ->> 'entityId', v_revision, o ->> 'digest');
      select * into v_parent from anychess_sync.parent_of(k.entity_kind, o ->> 'entityId', v_payload);
      insert into anychess_sync.entities (user_id, app_id, entity_kind, entity_id, rank, revision, change_seq, deleted,
        payload_version, payload, digest, origin_install_id, anchor, parent_kind, parent_id, updated_at)
      values (s.user_id, s.app_id, k.entity_kind, o ->> 'entityId', k.rank, v_revision, v_change, v_deleting,
        v_version, v_payload, v_digest, i.install_id, s.chain,
        case when v_deleting then null else v_parent.kind end, case when v_deleting then null else v_parent.id end, now())
      on conflict (user_id, app_id, entity_kind, entity_id) do update set
        revision = excluded.revision, change_seq = excluded.change_seq, deleted = excluded.deleted,
        payload_version = excluded.payload_version, payload = excluded.payload, digest = excluded.digest,
        origin_install_id = excluded.origin_install_id, anchor = excluded.anchor, parent_kind = excluded.parent_kind, parent_id = excluded.parent_id, updated_at = excluded.updated_at;
    end if;

    insert into anychess_sync.receipts (user_id, app_id, op_id, fingerprint, outcome, reason, revision, change_seq, install_id, seq)
    values (s.user_id, s.app_id, o ->> 'opId', anychess_sync.fingerprint(o), v_outcome, v_reason, v_revision, v_change, i.install_id, v_seq)
    returning * into r;
    if v_outcome = 'conflict' and v_exists then
      insert into anychess_sync.versions (user_id, app_id, entity_kind, entity_id, revision, change_seq, deleted,
        payload_version, digest, origin_install_id, anchor, bytes)
      values (s.user_id, s.app_id, e.entity_kind, e.entity_id, e.revision, e.change_seq, e.deleted,
        e.payload_version, e.digest, e.origin_install_id, e.anchor, octet_length(e.payload))
      on conflict do nothing;
    end if;
    v_out := v_out || (anychess_sync.receipt_json(o, r, false));
  end loop;

  update anychess_sync.spaces set head = s.head, live_count = s.live_count, bytes_used = s.bytes_used,
    chain = s.chain, state_hash = s.state_hash
    where user_id = s.user_id and app_id = s.app_id;
  update anychess_sync.installations set settled_seq = greatest(settled_seq, v_settled),
    delete_window_at = i.delete_window_at, deletes = i.deletes
    where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  return jsonb_build_object('head', anychess_sync.issue(s, s.head, i.install_id), 'stateHash', anychess_sync.state_text(s.state_hash), 'results', to_jsonb(v_out));
end $$;

create or replace function anychess_sync.pull(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  i anychess_sync.installations := anychess_sync.installation(s, p_request);
  v_from bigint := anychess_sync.read_cursor(s, p_request ->> 'cursor');
  v_limit integer := anychess_sync.page_limit(p_request);
  e anychess_sync.entities;
  v_rows jsonb[] := '{}';
  v_bytes bigint := 4096;
  v_budget bigint := anychess_sync.budget(p_request);
  v_known text[] := anychess_sync.known(p_request);
  v_size bigint;
  v_item jsonb;
  v_page_out jsonb;
  v_more boolean := false;
  v_last bigint := v_from;
  v_hash bigint := 0;
begin
  if i.state = 'reconciling' and (not i.snapshot_done or v_from < i.snapshot_cursor) then
    perform anychess_sync.fail('reconcile_required');
  end if;
  update anychess_sync.installations set cursor_seq = greatest(cursor_seq, v_from)
    where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  for e in select * from anychess_sync.entities
      where user_id = s.user_id and app_id = s.app_id and change_seq > v_from
      order by change_seq limit v_limit + 1 loop
    if cardinality(v_rows) >= v_limit then
      v_more := true;
      exit;
    end if;
    -- Représentation effective d'abord, contrôle de capacité ensuite pour toutes les formes.
    if not e.deleted and encode(e.digest, 'hex') = any (v_known) then
      v_item := anychess_sync.wire_ref(e, 'held');
      v_size := anychess_sync.wire_bytes(e, '');
    else
      v_item := null;
      v_size := anychess_sync.wire_bytes(e, e.payload);
    end if;
    if v_bytes + v_size > v_budget then
      if cardinality(v_rows) > 0 then
        v_more := true;
        exit;
      end if;
      if v_item is not null or e.deleted then perform anychess_sync.fail('response_too_large'); end if;
      v_item := anychess_sync.wire_ref(e, 'deferred');
      v_size := anychess_sync.wire_bytes(e, '');
      if v_bytes + v_size > v_budget then perform anychess_sync.fail('response_too_large'); end if;
    elsif v_item is null then
      v_item := anychess_sync.entity_json(e);
    end if;
    v_rows := v_rows || v_item;
    v_bytes := v_bytes + v_size;
    v_last := e.change_seq;
    v_hash := mod(v_hash + anychess_sync.page_term(e), 281474976710656);
  end loop;
  v_page_out := jsonb_build_object('entities', to_jsonb(v_rows),
    'cursor', anychess_sync.issue(s, v_last, i.install_id), 'floor', anychess_sync.floor_cursor(s),
    'hasMore', v_more, 'stateHash', anychess_sync.state_text(s.state_hash),
    'rangeCount', (select count(*) from anychess_sync.entities x where x.user_id = s.user_id and x.app_id = s.app_id
      and x.change_seq > v_from and x.change_seq <= v_last),
    'pageHash', anychess_sync.state_text(v_hash));
  if octet_length(v_page_out::text) > v_budget then perform anychess_sync.fail('response_too_large'); end if;
  return v_page_out;
end $$;

create or replace function anychess_sync.snapshot(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  i anychess_sync.installations := anychess_sync.installation(s, p_request);
  v_limit integer := anychess_sync.page_limit(p_request);
  v_page jsonb;
  v_rank integer := -1;
  v_id text := '';
  e anychess_sync.entities;
  v_rows jsonb[] := '{}';
  v_bytes bigint := 4096;
  v_budget bigint := anychess_sync.budget(p_request);
  v_known text[] := anychess_sync.known(p_request);
  v_size bigint;
  v_item jsonb;
  v_page_out jsonb;
  v_more boolean := false;
  v_last anychess_sync.entities;
  v_hash bigint := 0;
begin
  if i.state <> 'reconciling' then perform anychess_sync.fail('invalid_request'); end if;
  if coalesce(jsonb_typeof(p_request -> 'page'), 'null') = 'null' then
    i.snapshot_cursor := s.head;
    update anychess_sync.installations set snapshot_cursor = s.head, snapshot_done = false, cursor_seq = s.head
      where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  else
    begin
      v_page := (p_request ->> 'page')::jsonb;
    exception when others then
      perform anychess_sync.fail('invalid_cursor');
    end;
    if jsonb_typeof(v_page) <> 'array' or anychess_sync.num(v_page -> 0) is distinct from i.generation
       or i.snapshot_cursor is null or anychess_sync.num(v_page -> 1) is null or anychess_sync.num(v_page -> 1) > 32767
       or not anychess_sync.valid_id(v_page -> 2) then
      perform anychess_sync.fail('invalid_cursor');
    end if;
    if i.snapshot_cursor < s.floor then perform anychess_sync.fail('cursor_expired'); end if;
    v_rank := anychess_sync.num(v_page -> 1);
    v_id := v_page ->> 2;
  end if;
  for e in select * from anychess_sync.entities
      where user_id = s.user_id and app_id = s.app_id and (rank, entity_id) > (v_rank::smallint, v_id collate "C")
      order by rank, entity_id limit v_limit + 1 loop
    if cardinality(v_rows) >= v_limit then
      v_more := true;
      exit;
    end if;
    -- Représentation effective d'abord, contrôle de capacité ensuite pour toutes les formes.
    if not e.deleted and encode(e.digest, 'hex') = any (v_known) then
      v_item := anychess_sync.wire_ref(e, 'held');
      v_size := anychess_sync.wire_bytes(e, '');
    else
      v_item := null;
      v_size := anychess_sync.wire_bytes(e, e.payload);
    end if;
    if v_bytes + v_size > v_budget then
      if cardinality(v_rows) > 0 then
        v_more := true;
        exit;
      end if;
      if v_item is not null or e.deleted then perform anychess_sync.fail('response_too_large'); end if;
      v_item := anychess_sync.wire_ref(e, 'deferred');
      v_size := anychess_sync.wire_bytes(e, '');
      if v_bytes + v_size > v_budget then perform anychess_sync.fail('response_too_large'); end if;
    elsif v_item is null then
      v_item := anychess_sync.entity_json(e);
    end if;
    v_rows := v_rows || v_item;
    v_bytes := v_bytes + v_size;
    v_last := e;
    v_hash := mod(v_hash + anychess_sync.page_term(e), 281474976710656);
  end loop;
  if not v_more then
    update anychess_sync.installations set snapshot_done = true
      where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  end if;
  v_page_out := jsonb_build_object('entities', to_jsonb(v_rows),
    'nextPage', case when v_more then jsonb_build_array(i.generation, v_last.rank, v_last.entity_id)::text end,
    'resumeCursor', anychess_sync.issue(s, i.snapshot_cursor, i.install_id),
    'rangeCount', (select count(*) from anychess_sync.entities x where x.user_id = s.user_id and x.app_id = s.app_id
      and (x.rank, x.entity_id) > (v_rank::smallint, v_id collate "C")
      and (not v_more or (x.rank, x.entity_id) <= (v_last.rank, v_last.entity_id))),
    'pageHash', anychess_sync.state_text(v_hash),
    'total', case when v_page is null then (select count(*) from anychess_sync.entities where user_id = s.user_id and app_id = s.app_id) end);
  if octet_length(v_page_out::text) > v_budget then perform anychess_sync.fail('response_too_large'); end if;
  return v_page_out;
end $$;

create function anychess_sync.compact_space(s anychess_sync.spaces, v_cutoff timestamptz, out tombstones bigint, out receipts bigint)
language plpgsql set search_path = '' as $$
declare
  v_lowest bigint;
  v_max bigint;
  v_count bigint;
  v_tombstones bigint := 0;
  v_receipts bigint := 0;
  v_anchor text;
begin
  select coalesce(min(cursor_seq), s.head) into v_lowest from anychess_sync.installations
    where user_id = s.user_id and app_id = s.app_id and last_seen_at >= v_cutoff;
  with gone as (
    delete from anychess_sync.entities
    where user_id = s.user_id and app_id = s.app_id and deleted and updated_at < v_cutoff and change_seq <= v_lowest
    returning change_seq, anchor)
  select count(*), max(change_seq), (array_agg(anchor order by change_seq desc))[1] into v_count, v_max, v_anchor from gone;
  v_tombstones := v_count;
  if v_max is not null and v_max > s.floor then
    update anychess_sync.spaces set floor = v_max, floor_anchor = v_anchor where user_id = s.user_id and app_id = s.app_id;
    s.floor := v_max;
  end if;
  delete from anychess_sync.anchors a
  where a.user_id = s.user_id and a.app_id = s.app_id and (a.seq < s.floor or (a.issued_at < v_cutoff and not exists (
    select 1 from anychess_sync.installations n where n.user_id = a.user_id and n.app_id = a.app_id and n.last_seen_at >= v_cutoff
      and a.seq in (n.cursor_seq, n.issued_seq, coalesce(n.snapshot_cursor, -1)))));
  with gone as (
    delete from anychess_sync.receipts r
    where r.user_id = s.user_id and r.app_id = s.app_id and r.created_at < v_cutoff
      and not exists (select 1 from anychess_sync.installations n
        where n.user_id = r.user_id and n.app_id = r.app_id and n.install_id = r.install_id
          and n.last_seen_at >= v_cutoff and r.seq > n.settled_seq)
      -- Un conflit non réglé reste récupérable quelle que soit l'absence de son installation.
      and (r.outcome <> 'conflict' or exists (select 1 from anychess_sync.installations n
        where n.user_id = r.user_id and n.app_id = r.app_id and n.install_id = r.install_id and r.seq <= n.settled_seq))
    returning install_id, seq),
  bumped as (
    update anychess_sync.installations n set receipt_floor = greatest(n.receipt_floor, g.seq)
    from (select install_id, max(seq) as seq from gone group by install_id) g
    where n.user_id = s.user_id and n.app_id = s.app_id and n.install_id = g.install_id
    returning 1)
  select count(*) into v_count from gone;
  v_receipts := v_count;
  perform anychess_sync.release_versions(s.user_id, s.app_id);
  tombstones := v_tombstones;
  receipts := v_receipts;
end $$;

create or replace function anychess_sync.compact(p_retention interval default interval '180 days') returns jsonb
language plpgsql set search_path = '' as $$
declare
  s anychess_sync.spaces;
  r record;
  v_tombstones bigint := 0;
  v_receipts bigint := 0;
begin
  if p_retention < interval '180 days' then raise exception 'retention_too_short'; end if;
  for s in select * from anychess_sync.spaces order by user_id, app_id for update skip locked loop
    select * into r from anychess_sync.compact_space(s, now() - p_retention);
    v_tombstones := v_tombstones + r.tombstones;
    v_receipts := v_receipts + r.receipts;
  end loop;
  return jsonb_build_object('tombstones', v_tombstones, 'receipts', v_receipts);
end $$;

-- Maintenance bornée : un appel traite au plus p_spaces espaces dans sa transaction.
create function anychess_sync.compact_slice(p_after_user uuid default null, p_after_app text default '', p_spaces integer default 100, p_retention interval default interval '180 days') returns jsonb
language plpgsql set search_path = '' as $$
declare
  s anychess_sync.spaces;
  r record;
  v_tombstones bigint := 0;
  v_receipts bigint := 0;
  v_last_user uuid;
  v_last_app text;
  v_seen integer := 0;
begin
  if p_retention < interval '180 days' then raise exception 'retention_too_short'; end if;
  if p_spaces < 1 then raise exception 'invalid_slice'; end if;
  for s in select * from anychess_sync.spaces where p_after_user is null or (user_id, app_id) > (p_after_user, p_after_app)
    order by user_id, app_id limit p_spaces for update skip locked loop
    v_last_user := s.user_id; v_last_app := s.app_id; v_seen := v_seen + 1;
    select * into r from anychess_sync.compact_space(s, now() - p_retention);
    v_tombstones := v_tombstones + r.tombstones;
    v_receipts := v_receipts + r.receipts;
  end loop;
  return jsonb_build_object('tombstones', v_tombstones, 'receipts', v_receipts, 'spaces', v_seen,
    'nextUser', case when v_seen >= p_spaces then v_last_user end, 'nextApp', case when v_seen >= p_spaces then v_last_app end);
end $$;

revoke all on function anychess_sync.json_bytes(text), anychess_sync.wire_bytes(anychess_sync.entities, text),
  anychess_sync.wire_ref(anychess_sync.entities, text), anychess_sync.budget(jsonb), anychess_sync.known(jsonb),
  anychess_sync.keep_version(anychess_sync.entities), anychess_sync.release_versions(uuid, text),
  anychess_sync.validate_ref(jsonb), anychess_sync.content(jsonb),
  anychess_sync.compact_space(anychess_sync.spaces, timestamptz), anychess_sync.compact_slice(uuid, text, integer, interval) from public, anon, authenticated;
grant execute on function anychess_sync.json_bytes(text), anychess_sync.wire_bytes(anychess_sync.entities, text),
  anychess_sync.wire_ref(anychess_sync.entities, text), anychess_sync.budget(jsonb), anychess_sync.known(jsonb),
  anychess_sync.keep_version(anychess_sync.entities), anychess_sync.validate_ref(jsonb), anychess_sync.content(jsonb)
  to anychess_sync_writer;
alter function anychess_sync.content(jsonb) owner to anychess_sync_writer;
revoke create on schema anychess_sync from anychess_sync_writer;
grant execute on function anychess_sync.content(jsonb) to authenticated;

create function public.anychess_sync_v1_content(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.content(p_request) $$;
revoke all on function public.anychess_sync_v1_content(jsonb) from public, anon, authenticated;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on function public.anychess_sync_v1_content(jsonb) from service_role;
  end if;
end $$;
grant execute on function public.anychess_sync_v1_content(jsonb) to authenticated;

commit;
