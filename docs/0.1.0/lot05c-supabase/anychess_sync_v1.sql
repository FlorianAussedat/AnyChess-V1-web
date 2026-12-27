-- AnyChess 0.1.0 — Lot 05C — Proposition de contrat distant v1.
-- FICHIER LOCAL NON APPLIQUÉ. Ne pas copier dans supabase/migrations sans
-- autorisation explicite du propriétaire.
--
-- Additive : crée uniquement le schéma privé anychess_sync et six RPC publiques.
-- Aucune table existante n'est lue ni modifiée, hormis la clé étrangère vers auth.users.
-- Retour arrière : anychess_sync_v1_rollback.sql.

begin;

-- Rôle propriétaire des fonctions privilégiées. Il ne contourne pas RLS :
-- même une erreur dans une fonction reste bornée au compte authentifié.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anychess_sync_writer') then
    create role anychess_sync_writer nologin noinherit nobypassrls;
  end if;
end $$;
grant anychess_sync_writer to current_user;

create schema anychess_sync;
revoke all on schema anychess_sync from public, anon, authenticated;
grant usage on schema anychess_sync to anychess_sync_writer, authenticated;
grant create on schema anychess_sync to anychess_sync_writer;

-- Même lecture que auth.uid(), sans dépendre de droits sur le schéma auth.
create function anychess_sync.uid() returns uuid
language sql stable set search_path = '' as $$
  select nullif(coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'), '')::uuid
$$;

-- Registre des types d'entités. Les lots suivants ajoutent des lignes.
create table anychess_sync.entity_kinds (
  entity_kind text primary key check (entity_kind ~ '^[a-z][a-z0-9_]{0,39}$'),
  rank smallint not null unique,
  min_payload integer not null default 1 check (min_payload >= 1),
  max_payload integer not null default 1,
  recreatable boolean not null default false,
  check (max_payload >= min_payload)
);
insert into anychess_sync.entity_kinds (entity_kind, rank, recreatable) values
  ('folder', 1, false), ('game', 2, false), ('annotation', 3, true);

-- Un espace par compte et par application. Le verrou de cette ligne sérialise
-- toutes les opérations d'un espace et rend head monotone dans l'ordre des commits.
create table anychess_sync.spaces (
  user_id uuid not null references auth.users (id) on delete cascade,
  app_id text not null check (app_id in ('preview', 'dev')),
  space_epoch uuid not null default gen_random_uuid(),
  head bigint not null default 0 check (head >= 0),
  floor bigint not null default 0 check (floor >= 0),
  live_count bigint not null default 0 check (live_count >= 0),
  bytes_used bigint not null default 0 check (bytes_used >= 0),
  quota_bytes bigint not null default 268435456 check (quota_bytes > 0),
  chain text not null default '',
  floor_anchor text,
  state_hash bigint not null default 0 check (state_hash >= 0 and state_hash < 281474976710656),
  created_at timestamptz not null default now(),
  primary key (user_id, app_id),
  check (floor <= head)
);

create table anychess_sync.installations (
  user_id uuid not null,
  app_id text not null,
  install_id text not null check (char_length(install_id) between 1 and 200),
  generation bigint not null default 1,
  state text not null default 'reconciling' check (state in ('reconciling', 'ready')),
  mode text default 'initial' check (mode in ('initial', 'restore', 'expired', 'discontinuity')),
  restore_epoch bigint not null default 0,
  last_seen_at timestamptz not null default now(),
  cursor_seq bigint not null default 0,
  settled_seq bigint not null default 0,
  receipt_floor bigint not null default 0,
  snapshot_cursor bigint,
  snapshot_done boolean not null default false,
  delete_window_at timestamptz not null default now(),
  deletes integer not null default 0,
  issued_seq bigint not null default 0,
  primary key (user_id, app_id, install_id),
  foreign key (user_id, app_id) references anychess_sync.spaces on delete cascade,
  check ((state = 'ready') = (mode is null))
);

-- État courant. Un tombstone est une ligne deleted avec une charge vide.
-- change_seq sert de journal compact : une seule ligne par entité.
create table anychess_sync.entities (
  user_id uuid not null,
  app_id text not null,
  entity_kind text not null references anychess_sync.entity_kinds,
  entity_id text collate "C" not null check (char_length(entity_id) between 1 and 200),
  rank smallint not null,
  revision bigint not null check (revision >= 1),
  change_seq bigint not null check (change_seq >= 1),
  deleted boolean not null default false,
  payload_version integer not null check (payload_version >= 1),
  payload text not null,
  digest bytea not null check (octet_length(digest) = 32),
  origin_install_id text not null,
  anchor text not null check (anchor ~ '^[0-9a-f]{16}$'),
  parent_kind text,
  parent_id text collate "C",
  updated_at timestamptz not null default now(),
  primary key (user_id, app_id, entity_kind, entity_id),
  foreign key (user_id, app_id) references anychess_sync.spaces on delete cascade,
  check (not deleted or payload = ''),
  check (octet_length(payload) <= 1048576)
);
create unique index entities_change_idx on anychess_sync.entities (user_id, app_id, change_seq);
create index entities_snapshot_idx on anychess_sync.entities (user_id, app_id, rank, entity_id);
create index entities_parent_idx on anychess_sync.entities (user_id, app_id, parent_kind, parent_id) where parent_id is not null;
create index entities_tombstone_idx on anychess_sync.entities (updated_at) where deleted;

-- Accusés durables. Aucune charge n'y est dupliquée.
create table anychess_sync.receipts (
  user_id uuid not null,
  app_id text not null,
  op_id text not null check (char_length(op_id) between 1 and 200),
  fingerprint bytea not null check (octet_length(fingerprint) = 32),
  outcome text not null check (outcome in ('applied', 'converged', 'conflict')),
  reason text,
  revision bigint not null,
  change_seq bigint not null,
  install_id text not null,
  seq bigint not null,
  created_at timestamptz not null default now(),
  primary key (user_id, app_id, op_id),
  foreign key (user_id, app_id) references anychess_sync.spaces on delete cascade,
  check ((outcome = 'conflict') = (reason is not null))
);
create index receipts_created_idx on anychess_sync.receipts (created_at);

-- Ancres des curseurs remis aux clients. Elles révèlent un retour arrière du serveur.
create table anychess_sync.anchors (
  user_id uuid not null,
  app_id text not null,
  seq bigint not null check (seq > 0),
  anchor text not null check (anchor ~ '^[0-9a-f]{16}$'),
  issued_at timestamptz not null default now(),
  primary key (user_id, app_id, seq),
  foreign key (user_id, app_id) references anychess_sync.spaces on delete cascade
);

alter table anychess_sync.anchors enable row level security;
alter table anychess_sync.entity_kinds enable row level security;
alter table anychess_sync.spaces enable row level security;
alter table anychess_sync.installations enable row level security;
alter table anychess_sync.entities enable row level security;
alter table anychess_sync.receipts enable row level security;

revoke all on all tables in schema anychess_sync from public, anon, authenticated;
grant select on anychess_sync.entity_kinds to anychess_sync_writer;
grant select, insert, update, delete on anychess_sync.spaces, anychess_sync.installations,
  anychess_sync.entities, anychess_sync.receipts, anychess_sync.anchors to anychess_sync_writer;

create policy entity_kinds_read on anychess_sync.entity_kinds
  for select to anychess_sync_writer using (true);
create policy spaces_own on anychess_sync.spaces
  for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);
create policy installations_own on anychess_sync.installations
  for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);
create policy entities_own on anychess_sync.entities
  for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);
create policy receipts_own on anychess_sync.receipts
  for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);

create policy anchors_own on anychess_sync.anchors
  for all to anychess_sync_writer
  using ((select anychess_sync.uid()) = user_id) with check ((select anychess_sync.uid()) = user_id);

-- Fonctions utilitaires -------------------------------------------------------

create function anychess_sync.fail(p_code text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = 'anychess_sync:' || p_code;
end $$;

create function anychess_sync.num(p_value jsonb) returns bigint
language plpgsql immutable set search_path = '' as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}') !~ '^[0-9]{1,15}$' then
    return null;
  end if;
  return (p_value #>> '{}')::bigint;
end $$;

create function anychess_sync.valid_id(p_value jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_typeof(p_value) = 'string'
    and char_length(p_value #>> '{}') between 1 and 200
    and (p_value #>> '{}') !~ '[\x01-\x1f\x7f]', false)
$$;

create function anychess_sync.cursor(p_epoch uuid, p_seq bigint, p_anchor text) returns text
language sql immutable set search_path = '' as $$
  select 'v1.' || p_epoch::text || '.' || p_seq::text || '.' || p_anchor
$$;

create function anychess_sync.genesis(p_epoch uuid) returns text
language sql immutable set search_path = '' as $$
  select left(encode(sha256(convert_to('genesis' || E'\n' || p_epoch::text, 'UTF8')), 'hex'), 16)
$$;

create function anychess_sync.next_anchor(p_prev text, p_seq bigint, p_kind text, p_id text, p_rev bigint, p_digest text) returns text
language sql immutable set search_path = '' as $$
  select left(encode(sha256(convert_to(concat_ws(E'\n', p_prev, p_seq::text, p_kind, p_id, p_rev::text, p_digest), 'UTF8')), 'hex'), 16)
$$;

create function anychess_sync.state_term(p_kind text, p_id text, p_rev bigint, p_digest bytea) returns bigint
language plpgsql immutable set search_path = '' as $$
declare
  m constant numeric := 281474976710656;
  b bytea := convert_to(p_kind || E'\n' || p_id, 'UTF8');
  h numeric := 0;
begin
  for n in 0 .. octet_length(b) - 1 loop
    h := mod(h * 131 + get_byte(b, n), m);
  end loop;
  return mod(('x' || lpad(encode(substring(p_digest from 1 for 6), 'hex'), 16, '0'))::bit(64)::bigint + h + p_rev::numeric * 2654435761, m)::bigint;
end $$;

create function anychess_sync.state_text(p_hash bigint) returns text
language sql immutable set search_path = '' as $$ select lpad(to_hex(p_hash), 12, '0') $$;

create function anychess_sync.anchor_at(s anychess_sync.spaces, p_seq bigint) returns text
language plpgsql stable set search_path = '' as $$
declare
  v text;
begin
  if p_seq = 0 then return anychess_sync.genesis(s.space_epoch); end if;
  if p_seq = s.head then return s.chain; end if;
  if p_seq = s.floor and s.floor_anchor is not null then return s.floor_anchor; end if;
  select anchor into v from anychess_sync.anchors where user_id = s.user_id and app_id = s.app_id and seq = p_seq;
  if found then return v; end if;
  select anchor into v from anychess_sync.entities where user_id = s.user_id and app_id = s.app_id and change_seq = p_seq;
  return v;
end $$;

create function anychess_sync.issue(s anychess_sync.spaces, p_seq bigint, p_install text default null) returns text
language plpgsql set search_path = '' as $$
declare
  v text := anychess_sync.anchor_at(s, p_seq);
begin
  if p_seq > 0 then
    insert into anychess_sync.anchors (user_id, app_id, seq, anchor) values (s.user_id, s.app_id, p_seq, v)
    on conflict (user_id, app_id, seq) do update set issued_at = now()
      where anychess_sync.anchors.issued_at < now() - interval '1 day';
  end if;
  if p_install is not null then
    update anychess_sync.installations set issued_seq = p_seq where user_id = s.user_id and app_id = s.app_id and install_id = p_install;
  end if;
  return anychess_sync.cursor(s.space_epoch, p_seq, v);
end $$;

create function anychess_sync.floor_cursor(s anychess_sync.spaces) returns text
language sql immutable set search_path = '' as $$
  select anychess_sync.cursor(s.space_epoch, s.floor, coalesce(s.floor_anchor, anychess_sync.genesis(s.space_epoch)))
$$;

-- Classe un curseur : ok, invalid_cursor, cursor_expired, discontinuity ou unanchored.
create function anychess_sync.classify(s anychess_sync.spaces, p_cursor text, out status text, out seq bigint)
language plpgsql stable set search_path = '' as $$
declare
  m text[];
  v text;
begin
  m := regexp_match(coalesce(p_cursor, ''), '^v1\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(0|[1-9][0-9]{0,14})\.([0-9a-f]{16})$');
  if m is null then status := 'invalid_cursor'; return; end if;
  seq := m[2]::bigint;
  if m[1] <> s.space_epoch::text or seq > s.head then status := 'discontinuity'; return; end if;
  if seq < s.floor then status := 'cursor_expired'; return; end if;
  v := anychess_sync.anchor_at(s, seq);
  if v is null then status := 'unanchored'; return; end if;
  status := case when v = m[3] then 'ok' else 'discontinuity' end;
end $$;

create function anychess_sync.read_cursor(p_space anychess_sync.spaces, p_cursor text) returns bigint
language plpgsql set search_path = '' as $$
declare
  c record;
begin
  select * into c from anychess_sync.classify(p_space, p_cursor);
  if c.status = 'invalid_cursor' then perform anychess_sync.fail('invalid_cursor'); end if;
  if c.status <> 'ok' then perform anychess_sync.fail('cursor_expired'); end if;
  return c.seq;
end $$;

create function anychess_sync.entity_json(e anychess_sync.entities) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'entityKind', e.entity_kind, 'entityId', e.entity_id, 'revision', e.revision,
    'changeSeq', e.change_seq, 'deleted', e.deleted, 'payloadVersion', e.payload_version,
    'payload', e.payload, 'digest', encode(e.digest, 'hex'), 'originInstallId', e.origin_install_id, 'anchor', e.anchor)
$$;

create function anychess_sync.caller(p_request jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_user uuid := anychess_sync.uid();
begin
  if v_user is null
     or coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'is_anonymous', 'false') = 'true' then
    perform anychess_sync.fail('unauthenticated');
  end if;
  if p_request is null or jsonb_typeof(p_request) <> 'object' then perform anychess_sync.fail('invalid_request'); end if;
  if anychess_sync.num(p_request -> 'protocol') is distinct from 1 then perform anychess_sync.fail('unsupported_protocol'); end if;
  if (p_request ->> 'expectedUserId') is distinct from v_user::text then perform anychess_sync.fail('owner_mismatch'); end if;
  if coalesce(p_request ->> 'appId', '') not in ('preview', 'dev') then perform anychess_sync.fail('unsupported_app'); end if;
  if not anychess_sync.valid_id(p_request -> 'installId') then perform anychess_sync.fail('invalid_request'); end if;
  return v_user;
end $$;

-- Verrouille l'espace et vérifie la génération de l'installation.
create function anychess_sync.session(p_request jsonb) returns anychess_sync.spaces
language plpgsql set search_path = '' as $$
declare
  v_user uuid := anychess_sync.caller(p_request);
  s anychess_sync.spaces;
  i anychess_sync.installations;
begin
  select * into s from anychess_sync.spaces
    where user_id = v_user and app_id = p_request ->> 'appId' for update;
  if not found then perform anychess_sync.fail('stale_generation'); end if;
  select * into i from anychess_sync.installations
    where user_id = v_user and app_id = s.app_id and install_id = p_request ->> 'installId';
  if not found or i.generation is distinct from anychess_sync.num(p_request -> 'generation') then
    perform anychess_sync.fail('stale_generation');
  end if;
  if i.last_seen_at < now() - interval '180 days' then perform anychess_sync.fail('reconcile_required'); end if;
  update anychess_sync.installations set last_seen_at = now()
    where user_id = v_user and app_id = s.app_id and install_id = i.install_id;
  return s;
end $$;

create function anychess_sync.check_batch(p_ops jsonb) returns void
language plpgsql set search_path = '' as $$
declare
  v_bytes bigint;
begin
  if p_ops is null or jsonb_typeof(p_ops) <> 'array' or jsonb_array_length(p_ops) = 0 then
    perform anychess_sync.fail('invalid_request');
  end if;
  if jsonb_array_length(p_ops) > 50 then perform anychess_sync.fail('batch_too_large'); end if;
  select coalesce(sum(octet_length(coalesce(o ->> 'payload', '')) + 512), 0) into v_bytes from jsonb_array_elements(p_ops) o;
  if v_bytes > 2097152 then perform anychess_sync.fail('batch_too_large'); end if;
end $$;

create function anychess_sync.validate_op(o jsonb) returns text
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
  return null;
end $$;

create function anychess_sync.fingerprint(o jsonb) returns bytea
language sql immutable set search_path = '' as $$
  select sha256(convert_to(concat_ws(E'\n', o ->> 'entityKind', o ->> 'entityId', o ->> 'kind',
    anychess_sync.num(o -> 'baseRevision')::text, anychess_sync.num(o -> 'payloadVersion')::text, o ->> 'digest'), 'UTF8'))
$$;

create function anychess_sync.rejected(o jsonb, p_code text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object('opId', o -> 'opId', 'outcome', 'rejected', 'code', p_code)
$$;

create function anychess_sync.receipt_json(o jsonb, r anychess_sync.receipts, p_replayed boolean) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  e anychess_sync.entities;
begin
  if r.fingerprint <> anychess_sync.fingerprint(o) then return anychess_sync.rejected(o, 'op_id_reused'); end if;
  if r.outcome = 'conflict' then
    select * into e from anychess_sync.entities
      where user_id = r.user_id and app_id = r.app_id and entity_kind = o ->> 'entityKind' and entity_id = o ->> 'entityId';
    return jsonb_build_object('opId', r.op_id, 'outcome', 'conflict', 'reason', r.reason,
      'remote', case when found then anychess_sync.entity_json(e) end, 'replayed', p_replayed);
  end if;
  return jsonb_build_object('opId', r.op_id, 'outcome', r.outcome, 'revision', r.revision, 'changeSeq', r.change_seq,
    'proof', 'ack:' || r.op_id || ':' || (o ->> 'digest'), 'replayed', p_replayed);
end $$;

-- 05D devra valider la charge canonique avant d'en lire le parent.
create function anychess_sync.parent_of(p_kind text, p_id text, p_payload text, out kind text, out id text)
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
    kind := 'folder';
    id := v #>> '{}';
  end if;
end $$;

create function anychess_sync.reference_conflict(s anychess_sync.spaces, o jsonb) returns text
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

create function anychess_sync.page_term(e anychess_sync.entities) returns bigint
language sql immutable set search_path = '' as $$
  select mod(anychess_sync.state_term(e.entity_kind, e.entity_id, e.revision, e.digest) + e.change_seq, 281474976710656)
$$;

-- Opérations du protocole -----------------------------------------------------

create function anychess_sync.open(p_request jsonb) returns jsonb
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
  insert into anychess_sync.spaces (user_id, app_id, space_epoch, chain) values (v_user, v_app, v_epoch, anychess_sync.genesis(v_epoch))
    on conflict do nothing;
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
  return jsonb_build_object('protocol', 1, 'spaceEpoch', s.space_epoch,
    'head', anychess_sync.issue(s, s.head), 'floor', anychess_sync.floor_cursor(s),
    'liveCount', s.live_count, 'stateHash', anychess_sync.state_text(s.state_hash),
    'generation', i.generation, 'state', i.state, 'mode', i.mode);
end $$;

create function anychess_sync.installation(s anychess_sync.spaces, p_request jsonb) returns anychess_sync.installations
language sql stable set search_path = '' as $$
  select * from anychess_sync.installations
  where user_id = s.user_id and app_id = s.app_id and install_id = p_request ->> 'installId'
$$;

create function anychess_sync.lookup(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  o jsonb;
  r anychess_sync.receipts;
  v_code text;
  v_out jsonb := '[]'::jsonb;
begin
  perform anychess_sync.check_batch(p_request -> 'ops');
  for o in select value from jsonb_array_elements(p_request -> 'ops') loop
    v_code := anychess_sync.validate_op(o);
    if v_code is not null then
      v_out := v_out || jsonb_build_array(anychess_sync.rejected(o, v_code));
      continue;
    end if;
    select * into r from anychess_sync.receipts where user_id = s.user_id and app_id = s.app_id and op_id = o ->> 'opId';
    v_out := v_out || jsonb_build_array(case when found then anychess_sync.receipt_json(o, r, true) end);
  end loop;
  return jsonb_build_object('results', v_out);
end $$;

create function anychess_sync.push(p_request jsonb) returns jsonb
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
  v_out jsonb := '[]'::jsonb;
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
      v_out := v_out || jsonb_build_array(anychess_sync.rejected(o, v_code));
      continue;
    end if;
    select * into r from anychess_sync.receipts where user_id = s.user_id and app_id = s.app_id and op_id = o ->> 'opId';
    if found then
      v_out := v_out || jsonb_build_array(anychess_sync.receipt_json(o, r, true));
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
        v_out := v_out || jsonb_build_array(jsonb_build_object('opId', o ->> 'opId', 'outcome', 'deferred', 'code', 'quota_exceeded'));
        continue;
      end if;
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
    v_out := v_out || jsonb_build_array(anychess_sync.receipt_json(o, r, false));
  end loop;

  update anychess_sync.spaces set head = s.head, live_count = s.live_count, bytes_used = s.bytes_used,
    chain = s.chain, state_hash = s.state_hash
    where user_id = s.user_id and app_id = s.app_id;
  update anychess_sync.installations set settled_seq = greatest(settled_seq, v_settled),
    delete_window_at = i.delete_window_at, deletes = i.deletes
    where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  return jsonb_build_object('head', anychess_sync.issue(s, s.head, i.install_id), 'stateHash', anychess_sync.state_text(s.state_hash), 'results', v_out);
end $$;

create function anychess_sync.page_limit(p_request jsonb) returns integer
language plpgsql set search_path = '' as $$
declare
  v bigint := anychess_sync.num(p_request -> 'limit');
begin
  if v is null or v < 1 or v > 200 then perform anychess_sync.fail('invalid_request'); end if;
  return v;
end $$;

create function anychess_sync.pull(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  i anychess_sync.installations := anychess_sync.installation(s, p_request);
  v_from bigint := anychess_sync.read_cursor(s, p_request ->> 'cursor');
  v_limit integer := anychess_sync.page_limit(p_request);
  e anychess_sync.entities;
  v_rows jsonb[] := '{}';
  v_bytes bigint := 0;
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
    if cardinality(v_rows) >= v_limit or (cardinality(v_rows) > 0 and v_bytes + octet_length(e.payload) + 256 > 2097152) then
      v_more := true;
      exit;
    end if;
    v_rows := v_rows || anychess_sync.entity_json(e);
    v_bytes := v_bytes + octet_length(e.payload) + 256;
    v_last := e.change_seq;
    v_hash := mod(v_hash + anychess_sync.page_term(e), 281474976710656);
  end loop;
  return jsonb_build_object('entities', to_jsonb(v_rows),
    'cursor', anychess_sync.issue(s, v_last, i.install_id), 'floor', anychess_sync.floor_cursor(s),
    'hasMore', v_more, 'stateHash', anychess_sync.state_text(s.state_hash),
    'rangeCount', (select count(*) from anychess_sync.entities x where x.user_id = s.user_id and x.app_id = s.app_id
      and x.change_seq > v_from and x.change_seq <= v_last),
    'pageHash', anychess_sync.state_text(v_hash));
end $$;

create function anychess_sync.snapshot(p_request jsonb) returns jsonb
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
  v_bytes bigint := 0;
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
    if cardinality(v_rows) >= v_limit or (cardinality(v_rows) > 0 and v_bytes + octet_length(e.payload) + 256 > 2097152) then
      v_more := true;
      exit;
    end if;
    v_rows := v_rows || anychess_sync.entity_json(e);
    v_bytes := v_bytes + octet_length(e.payload) + 256;
    v_last := e;
    v_hash := mod(v_hash + anychess_sync.page_term(e), 281474976710656);
  end loop;
  if not v_more then
    update anychess_sync.installations set snapshot_done = true
      where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  end if;
  return jsonb_build_object('entities', to_jsonb(v_rows),
    'nextPage', case when v_more then jsonb_build_array(i.generation, v_last.rank, v_last.entity_id)::text end,
    'resumeCursor', anychess_sync.issue(s, i.snapshot_cursor, i.install_id),
    'rangeCount', (select count(*) from anychess_sync.entities x where x.user_id = s.user_id and x.app_id = s.app_id
      and (x.rank, x.entity_id) > (v_rank::smallint, v_id collate "C")
      and (not v_more or (x.rank, x.entity_id) <= (v_last.rank, v_last.entity_id))),
    'pageHash', anychess_sync.state_text(v_hash),
    'total', case when v_page is null then (select count(*) from anychess_sync.entities where user_id = s.user_id and app_id = s.app_id) end);
end $$;

create function anychess_sync.complete_reconcile(p_request jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s anychess_sync.spaces := anychess_sync.session(p_request);
  i anychess_sync.installations := anychess_sync.installation(s, p_request);
  v_settled bigint := anychess_sync.num(p_request -> 'settledSeq');
  v_cursor bigint;
begin
  if v_settled is null then perform anychess_sync.fail('invalid_request'); end if;
  if i.state = 'ready' then return jsonb_build_object('state', 'ready', 'generation', i.generation); end if;
  v_cursor := anychess_sync.read_cursor(s, p_request ->> 'cursor');
  if not i.snapshot_done or v_cursor < i.snapshot_cursor then perform anychess_sync.fail('reconcile_required'); end if;
  update anychess_sync.installations set state = 'ready', mode = null, cursor_seq = v_cursor,
    settled_seq = greatest(settled_seq, v_settled)
    where user_id = s.user_id and app_id = s.app_id and install_id = i.install_id;
  return jsonb_build_object('state', 'ready', 'generation', i.generation);
end $$;

-- Maintenance. Réservée à l'administrateur de la base (pg_cron ou tâche manuelle).
create function anychess_sync.compact(p_retention interval default interval '180 days') returns jsonb
language plpgsql set search_path = '' as $$
declare
  s anychess_sync.spaces;
  v_cutoff timestamptz := now() - p_retention;
  v_lowest bigint;
  v_max bigint;
  v_count bigint;
  v_tombstones bigint := 0;
  v_receipts bigint := 0;
  v_anchor text;
begin
  if p_retention < interval '180 days' then raise exception 'retention_too_short'; end if;
  for s in select * from anychess_sync.spaces order by user_id, app_id for update skip locked loop
    select coalesce(min(cursor_seq), s.head) into v_lowest from anychess_sync.installations
      where user_id = s.user_id and app_id = s.app_id and last_seen_at >= v_cutoff;
    with gone as (
      delete from anychess_sync.entities
      where user_id = s.user_id and app_id = s.app_id and deleted and updated_at < v_cutoff and change_seq <= v_lowest
      returning change_seq, anchor)
    select count(*), max(change_seq), (array_agg(anchor order by change_seq desc))[1] into v_count, v_max, v_anchor from gone;
    v_tombstones := v_tombstones + v_count;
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
      returning install_id, seq),
    bumped as (
      update anychess_sync.installations n set receipt_floor = greatest(n.receipt_floor, g.seq)
      from (select install_id, max(seq) as seq from gone group by install_id) g
      where n.user_id = s.user_id and n.app_id = s.app_id and n.install_id = g.install_id
      returning 1)
    select count(*) into v_count from gone;
    v_receipts := v_receipts + v_count;
  end loop;
  return jsonb_build_object('tombstones', v_tombstones, 'receipts', v_receipts);
end $$;

-- Droits ----------------------------------------------------------------------

revoke all on all functions in schema anychess_sync from public, anon, authenticated;
grant execute on all functions in schema anychess_sync to anychess_sync_writer;
revoke execute on function anychess_sync.compact(interval) from anychess_sync_writer;

alter function anychess_sync.open(jsonb) owner to anychess_sync_writer;
alter function anychess_sync.push(jsonb) owner to anychess_sync_writer;
alter function anychess_sync.lookup(jsonb) owner to anychess_sync_writer;
alter function anychess_sync.pull(jsonb) owner to anychess_sync_writer;
alter function anychess_sync.snapshot(jsonb) owner to anychess_sync_writer;
alter function anychess_sync.complete_reconcile(jsonb) owner to anychess_sync_writer;
revoke create on schema anychess_sync from anychess_sync_writer;

grant execute on function anychess_sync.open(jsonb), anychess_sync.push(jsonb), anychess_sync.lookup(jsonb),
  anychess_sync.pull(jsonb), anychess_sync.snapshot(jsonb), anychess_sync.complete_reconcile(jsonb) to authenticated;

-- Façade publique en SECURITY INVOKER. Le schéma anychess_sync n'est pas exposé.
create function public.anychess_sync_v1_open(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.open(p_request) $$;
create function public.anychess_sync_v1_push(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.push(p_request) $$;
create function public.anychess_sync_v1_lookup(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.lookup(p_request) $$;
create function public.anychess_sync_v1_pull(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.pull(p_request) $$;
create function public.anychess_sync_v1_snapshot(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.snapshot(p_request) $$;
create function public.anychess_sync_v1_complete_reconcile(p_request jsonb) returns jsonb
language sql security invoker set search_path = '' as $$ select anychess_sync.complete_reconcile(p_request) $$;

revoke all on function public.anychess_sync_v1_open(jsonb), public.anychess_sync_v1_push(jsonb),
  public.anychess_sync_v1_lookup(jsonb), public.anychess_sync_v1_pull(jsonb), public.anychess_sync_v1_snapshot(jsonb),
  public.anychess_sync_v1_complete_reconcile(jsonb) from public, anon, authenticated;
grant execute on function public.anychess_sync_v1_open(jsonb), public.anychess_sync_v1_push(jsonb),
  public.anychess_sync_v1_lookup(jsonb), public.anychess_sync_v1_pull(jsonb), public.anychess_sync_v1_snapshot(jsonb),
  public.anychess_sync_v1_complete_reconcile(jsonb) to authenticated;

commit;
