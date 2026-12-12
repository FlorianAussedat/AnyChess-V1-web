#!/usr/bin/env bash
# Isolated PostgreSQL contract check. auth.uid is a fixture, not Supabase Auth.
set -euo pipefail
cd "$(dirname "$0")/.."
container=$(docker run --detach --rm --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust "${LOT13D_POSTGRES_IMAGE:-postgres:15-alpine}")
trap 'docker stop "$container" >/dev/null' EXIT
for ((attempt=0; attempt<30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
sql() { docker exec -i "$container" psql -X -U postgres -v ON_ERROR_STOP=1; }
sql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
grant usage on schema auth to authenticated, anon;
insert into auth.users values
  ('aaaaaaaa-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002');
SQL
sql <scripts/fixtures/lot13d-hosted-default-privileges.sql
sql < supabase/user_documents.sql
sql <scripts/lot13d-user-documents-acl.sql
sql <<'SQL'
create schema fixture_before;
insert into public.user_documents (user_id, doc_key, payload, revision)
  select id, 'existing', '{"fixture":true}', 17 from auth.users
  where id = 'aaaaaaaa-0000-0000-0000-000000000001';
create table fixture_before.documents as select * from public.user_documents;
SQL
docker exec "$container" pg_dump -U postgres -Fc -n public -n auth -n fixture_before -f /tmp/fixture.dump
docker exec "$container" sh -ec 'cd /tmp && sha256sum fixture.dump > fixture.sha256 && sha256sum -c fixture.sha256'
docker exec "$container" createdb -U postgres fixture_restore
docker exec "$container" psql -X -U postgres -v ON_ERROR_STOP=1 -d fixture_restore -c "DROP SCHEMA public"
docker exec "$container" pg_restore -U postgres --exit-on-error --single-transaction -d fixture_restore /tmp/fixture.dump
docker exec -i "$container" psql -X -U postgres -v ON_ERROR_STOP=1 -d fixture_restore <<'SQL'
do $$
begin
  if not exists (select from public.user_documents where doc_key = 'existing' and revision = 17)
     or exists (
       (table public.user_documents except table fixture_before.documents)
       union all
       (table fixture_before.documents except table public.user_documents)
     ) then raise exception 'Restore could not recover the synthetic document and revision'; end if;
end $$;
SQL
for migration in 0.0.7-user-documents-revision 0.0.8-user-private-backups \
  0.0.8-publish-workspace-generation 0.0.8-replace-user-workspace-atomic 0.0.8-community-repertoires; do
  sql < "supabase/migrations-prepared/$migration.sql"
done
sql < supabase/migrations-prepared/20261211215014_opening_score_events.sql
sql < supabase/migrations-prepared/20261211222759_opening_score_workspace_replace.sql
sql <scripts/lot13d-production-preflight.sql >/dev/null
sql <<'SQL'
show server_version;
do $$
begin
  if exists (
    (table public.user_documents except table fixture_before.documents)
    union all
    (table fixture_before.documents except table public.user_documents)
  ) then raise exception 'Migrations changed pre-existing documents or revisions'; end if;
  if exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind='r' and
      (not c.relrowsecurity or has_table_privilege('authenticated', c.oid, 'TRUNCATE')
       or has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
  ) then raise exception 'Unexpected public-table ACL or missing RLS'; end if;
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and has_function_privilege('anon', p.oid, 'EXECUTE')
  ) then raise exception 'Unexpected anonymous RPC'; end if;
  if has_function_privilege('authenticated', 'public.validate_community_content(jsonb,integer)', 'EXECUTE') or
     has_sequence_privilege('authenticated', 'public.opening_score_events_position_seq', 'USAGE') then
    raise exception 'Internal helper or sequence exposed';
  end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
insert into public.user_documents (user_id, doc_key, payload) values (auth.uid(), 'fixture', '{}');
select public.append_opening_score_events(auth.uid(), 0,
  '[{"rulesVersion":1,"attemptId":"fixture","sequence":0,"episodeId":"e","mode":"play","kind":"wrong","at":1000,"line":null},{"sequence":0,"attemptId":"fixture","rulesVersion":1,"line":null,"at":1000,"kind":"wrong","mode":"play","episodeId":"e"}]');
insert into public.user_private_backups (user_id, content_sha256, byte_size, file_text)
values (auth.uid(), 'fixture', 3, 'abc');
do $$
begin
  if (select count(*) from public.user_documents) <> 2 or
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
end $$;
select set_config('request.jwt.claim.sub', 'bbbbbbbb-0000-0000-0000-000000000002', false);
do $$
begin
  if exists (select from public.user_documents) or exists (select from public.user_private_backups) then
    raise exception 'Owner isolation failed';
  end if;
  if exists (select from public.opening_score_events) then raise exception 'Score isolation failed'; end if;
  begin
    perform public.pull_opening_score_events('aaaaaaaa-0000-0000-0000-000000000001', 0, 0);
    raise exception 'Cross-owner RPC succeeded';
  exception when insufficient_privilege then null;
  end;
  if has_table_privilege(current_user, 'public.opening_score_events', 'INSERT,UPDATE,DELETE') then
    raise exception 'Direct score mutations granted';
  end if;
  delete from public.user_private_backups;
  if found then raise exception 'Cross-owner delete succeeded'; end if;
  if has_table_privilege(current_user, 'public.community_download_events', 'INSERT') or
     has_table_privilege(current_user, 'public.community_publication_reports', 'INSERT') then
    raise exception 'Direct community writes granted';
  end if;
end $$;
reset role;
set role anon;
do $$
begin
  if has_table_privilege(current_user, 'public.user_documents', 'SELECT') or
     has_table_privilege(current_user, 'public.user_private_backups', 'SELECT') or
     has_function_privilege(current_user, 'public.record_community_download(uuid,integer)', 'EXECUTE') then
    raise exception 'Unexpected anonymous grants';
  end if;
end $$;
SQL
sql <<'SQL'
insert into public.community_publications
  (id, author_id, title, public_author_name, side, language, content_sha256, byte_size, content, rights_attested_at)
values ('cccccccc-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001',
  'Fixture', 'Synthetic', 'white', 'fr', repeat('0',64), 2, '{}', now());
insert into public.community_download_events (publication_id, user_id, publication_version)
values ('cccccccc-0000-0000-0000-000000000003','bbbbbbbb-0000-0000-0000-000000000002',1);
insert into public.community_publication_reports (publication_id, reporter_id, reason)
values ('cccccccc-0000-0000-0000-000000000003','bbbbbbbb-0000-0000-0000-000000000002','Synthetic');
insert into public.opening_score_replace_stage (owner_id, token, event, attempt_id, sequence)
values ('aaaaaaaa-0000-0000-0000-000000000001','fixture','{}','fixture',0);
delete from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000001';
do $$
begin
  if exists (select from public.user_documents) or exists (select from public.opening_score_events) or
     exists (select from public.user_private_backups) or exists (select from public.opening_score_replace_stage)
     or exists (select from public.community_publications) or exists (select from public.community_download_events)
     or exists (select from public.community_publication_reports) or (select count(*) from auth.users) <> 1
  then raise exception 'Account deletion cascade failed'; end if;
end $$;
SQL
