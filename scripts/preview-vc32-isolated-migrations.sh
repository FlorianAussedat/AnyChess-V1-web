#!/usr/bin/env bash
# Isolated local PostgreSQL validation for Preview vc32 missing Supabase objects.
# Never talks to production zqfxnzwtptepulmgpxhb. No Docker required.
set -euo pipefail
cd "$(dirname "$0")/.."

PROD_REF='zqfxnzwtptepulmgpxhb'
if printenv | grep -E "https?://[^[:space:]]*${PROD_REF}" >/dev/null; then
  echo "Refusing isolated validation: production Supabase host is present in the environment" >&2
  exit 1
fi

DB_NAME="anychess_vc32_iso_$$"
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

# Production currently has user_documents. Apply the prepared missing objects in deploy order.
for migration in \
  0.0.7-user-documents-revision \
  0.0.8-user-private-backups \
  0.0.8-publish-workspace-generation \
  0.0.8-replace-user-workspace-atomic \
  0.0.8-community-repertoires
do
  sql < "supabase/migrations-prepared/$migration.sql"
done
sql < supabase/migrations-prepared/20261211215014_opening_score_events.sql
sql < supabase/migrations-prepared/20261211222759_opening_score_workspace_replace.sql
sql < supabase/migrations-prepared/20261218120000_library_sync_events.sql

sql <<'SQL'
do $$
begin
  if to_regclass('public.user_private_backups') is null
     or to_regclass('public.community_publications') is null
     or to_regclass('public.opening_score_events') is null
     or to_regclass('public.opening_score_replace_stage') is null
     or to_regclass('public.library_sync_events') is null then
    raise exception 'Prepared missing objects were not created';
  end if;
  if to_regprocedure('public.publish_workspace_generation(text,jsonb,timestamptz,bigint)') is null
     or to_regprocedure('public.replace_user_workspace_atomic(jsonb,text,jsonb,bigint)') is null
     or to_regprocedure('public.append_opening_score_events(uuid,bigint,jsonb)') is null
     or to_regprocedure('public.pull_opening_score_events(uuid,bigint,bigint)') is null
     or to_regprocedure('public.stage_opening_score_replace(uuid,text,jsonb)') is null
     or to_regprocedure('public.replace_workspace_with_score(uuid,text,integer,bigint,jsonb,text,jsonb,bigint)') is null
     or to_regprocedure('public.append_library_sync_events(uuid,bigint,jsonb)') is null
     or to_regprocedure('public.pull_library_sync_events(uuid,bigint,text)') is null then
    raise exception 'Prepared missing RPCs were not created';
  end if;
end $$;
SQL

sql <<SQL
set role authenticated;
select set_config('request.jwt.claim.sub', '$OWNER_A', false);
insert into public.user_documents (user_id, doc_key, payload)
values (auth.uid(), 'fixture', '{}');
insert into public.user_private_backups (user_id, content_sha256, byte_size, file_text)
values (auth.uid(), 'fixture', 3, 'abc');
select public.append_opening_score_events(auth.uid(), 0,
  '[{"rulesVersion":1,"attemptId":"fixture","sequence":0,"episodeId":"e","mode":"play","kind":"wrong","at":1000,"line":null}]');
select public.append_opening_score_events(auth.uid(), 0,
  '[{"rulesVersion":1,"attemptId":"fixture","sequence":0,"episodeId":"e","mode":"play","kind":"wrong","at":1000,"line":null}]');

do \$\$
begin
  if (select count(*) from public.user_documents) <> 1 or
     (select count(*) from public.user_private_backups) <> 1 then
    raise exception 'Owner access failed';
  end if;
  if jsonb_array_length(public.pull_opening_score_events(auth.uid(), 0, 0)->'events') <> 1 then
    raise exception 'Score replay was not idempotent';
  end if;
  begin
    perform public.append_opening_score_events(auth.uid(), 1, '[]');
    raise exception 'Wrong score generation accepted';
  exception when invalid_parameter_value then null;
  end;
  if has_table_privilege(current_user, 'public.opening_score_events', 'INSERT,UPDATE,DELETE') then
    raise exception 'Direct score mutations granted';
  end if;
end \$\$;

insert into public.user_documents (user_id, doc_key, payload)
values (auth.uid(), 'anychess.cloud.workspaceGeneration.v1', '{"generation":1}');
select public.append_library_sync_events(
  auth.uid(), 1,
  '[{"kind":"game","id":"g1","revision":1,"digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":"{\\"moves\\":\\"1. e4\\"}"}]'::jsonb
);
select public.append_library_sync_events(
  auth.uid(), 1,
  '[{"kind":"game","id":"g1","revision":1,"digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","payload":"{\\"moves\\":\\"1. e4\\"}"}]'::jsonb
);

do \$\$
begin
  if jsonb_array_length(public.pull_library_sync_events(auth.uid(), 1, '0')->'events') <> 1 then
    raise exception 'Library sync replay was not idempotent';
  end if;
  begin
    perform public.append_library_sync_events(auth.uid(), 0, '[]'::jsonb);
    raise exception 'Wrong library generation accepted';
  exception when invalid_parameter_value then null;
  end;
end \$\$;

select set_config('request.jwt.claim.sub', '$OWNER_B', false);
do \$\$
begin
  if exists (select from public.user_documents) or exists (select from public.user_private_backups) then
    raise exception 'Owner isolation failed';
  end if;
  if exists (select from public.opening_score_events) then
    raise exception 'Score isolation failed';
  end if;
  if exists (select from public.library_sync_events) then
    raise exception 'Library isolation failed';
  end if;
  begin
    perform public.pull_opening_score_events('$OWNER_A', 0, 0);
    raise exception 'Cross-owner score RPC succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.pull_library_sync_events('$OWNER_A', 1, '0');
    raise exception 'Cross-owner library RPC succeeded';
  exception when insufficient_privilege then null;
  end;
  delete from public.user_private_backups;
  if found then raise exception 'Cross-owner backup delete succeeded'; end if;
  if has_table_privilege(current_user, 'public.community_download_events', 'INSERT') or
     has_table_privilege(current_user, 'public.community_publication_reports', 'INSERT') then
    raise exception 'Direct community writes granted';
  end if;
end \$\$;

reset role;
set role anon;
do \$\$
begin
  if has_table_privilege(current_user, 'public.user_documents', 'SELECT') or
     has_table_privilege(current_user, 'public.user_private_backups', 'SELECT') or
     has_table_privilege(current_user, 'public.opening_score_events', 'SELECT') or
     has_table_privilege(current_user, 'public.library_sync_events', 'SELECT') or
     has_function_privilege(current_user, 'public.record_community_download(uuid,integer)', 'EXECUTE') then
    raise exception 'Unexpected anonymous grants';
  end if;
end \$\$;
SQL

echo "isolated migrations OK db=$DB_NAME production=untouched"
