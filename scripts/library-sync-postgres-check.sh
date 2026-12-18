#!/usr/bin/env bash
# Isolated local PostgreSQL contract for library sync RPCs (no Docker, no hosted Supabase).
# auth.uid is a fixture via request.jwt.claim.sub — not production Auth.
set -euo pipefail
cd "$(dirname "$0")/.."

DB_NAME="anychess_library_sync_$$"
OWNER_A='aaaaaaaa-0000-0000-0000-000000000001'
OWNER_B='bbbbbbbb-0000-0000-0000-000000000002'

cleanup() {
  sudo -u postgres dropdb --if-exists "$DB_NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

sudo -u postgres createdb "$DB_NAME"
sql() { sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d "$DB_NAME" "$@"; }

sql <<'SQL'
do $$ begin
  create role anon nologin;
exception when duplicate_object then null;
end $$;
do $$ begin
  create role authenticated nologin;
exception when duplicate_object then null;
end $$;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
grant usage on schema auth to authenticated, anon;
SQL

sql -c "insert into auth.users values ('$OWNER_A'), ('$OWNER_B');"
sql < supabase/user_documents.sql
sql < supabase/migrations-prepared/0.0.7-user-documents-revision.sql
sql < supabase/migrations-prepared/20261218120000_library_sync_events.sql

sql <<SQL
set role authenticated;
select set_config('request.jwt.claim.sub', '$OWNER_A', false);

insert into public.user_documents (user_id, doc_key, payload)
values (auth.uid(), 'anychess.cloud.workspaceGeneration.v1', '{"generation":1}');

select public.append_library_sync_events(
  auth.uid(), 1,
  '[{"kind":"game","id":"g1","revision":1,"digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":"{\\"moves\\":\\"1. e4\\"}"}]'::jsonb
);

-- Idempotent replay
select public.append_library_sync_events(
  auth.uid(), 1,
  '[{"kind":"game","id":"g1","revision":1,"digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":"{\\"moves\\":\\"1. e4\\"}"}]'::jsonb
);

do \$\$
declare
  page jsonb;
begin
  page := public.pull_library_sync_events(auth.uid(), 1, '0');
  if jsonb_array_length(page->'events') <> 1 then
    raise exception 'Expected one event after idempotent push, got %', page;
  end if;
  if (page->>'more')::boolean then
    raise exception 'Unexpected more=true on single event';
  end if;

  begin
    perform public.append_library_sync_events(auth.uid(), 0, '[]'::jsonb);
    raise exception 'Wrong library generation accepted';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.append_library_sync_events(
      auth.uid(), 1,
      '[{"kind":"game","id":"g1","revision":1,"digest":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","payload":"{\\"moves\\":\\"1. d4\\"}"}]'::jsonb
    );
    raise exception 'Divergent digest accepted';
  exception when unique_violation then null;
  end;
end \$\$;

select set_config('request.jwt.claim.sub', '$OWNER_B', false);
do \$\$
begin
  if exists (select from public.library_sync_events) then
    raise exception 'Library sync isolation failed';
  end if;
  begin
    perform public.pull_library_sync_events('$OWNER_A'::uuid, 1, '0');
    raise exception 'Cross-owner pull succeeded';
  exception when insufficient_privilege then null;
  end;
  if has_table_privilege(current_user, 'public.library_sync_events', 'INSERT,UPDATE,DELETE') then
    raise exception 'Direct library_sync_events mutations granted';
  end if;
end \$\$;

select set_config('request.jwt.claim.sub', '$OWNER_A', false);
do \$\$
declare
  batch jsonb;
  i int;
  page jsonb;
  cursor text := '0';
  seen int := 0;
begin
  batch := '[]'::jsonb;
  for i in 2..51 loop
    batch := batch || jsonb_build_array(jsonb_build_object(
      'kind', 'game',
      'id', 'g' || i,
      'revision', 1,
      'digest', lpad(to_hex(i), 64, '0'),
      'payload', '{"n":' || i || '}'
    ));
  end loop;
  perform public.append_library_sync_events(auth.uid(), 1, batch);

  batch := '[]'::jsonb;
  for i in 52..60 loop
    batch := batch || jsonb_build_array(jsonb_build_object(
      'kind', 'game',
      'id', 'g' || i,
      'revision', 1,
      'digest', lpad(to_hex(i), 64, '0'),
      'payload', '{"n":' || i || '}'
    ));
  end loop;
  perform public.append_library_sync_events(auth.uid(), 1, batch);

  loop
    page := public.pull_library_sync_events(auth.uid(), 1, cursor);
    seen := seen + jsonb_array_length(page->'events');
    cursor := page->>'cursor';
    exit when not coalesce((page->>'more')::boolean, false);
  end loop;
  if seen <> 60 then
    raise exception 'Pagination lost events: %', seen;
  end if;
end \$\$;
reset role;
SQL

echo "library-sync-postgres-check: OK"
