#!/usr/bin/env bash
# Isolated PostgreSQL contract check. auth.uid is a fixture, not Supabase Auth.
set -euo pipefail
cd "$(dirname "$0")/.."
container=$(docker run --detach --rm --network none \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:15-alpine)
trap 'docker stop "$container" >/dev/null' EXIT
for ((attempt=0; attempt<30; attempt++)); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
sql() { docker exec -i "$container" psql -X -U postgres -v ON_ERROR_STOP=1; }
sql <<'SQL'
create role anon;
create role authenticated;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable
as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$;
grant usage on schema auth to authenticated, anon;
insert into auth.users values
  ('aaaaaaaa-0000-0000-0000-000000000001'),
  ('bbbbbbbb-0000-0000-0000-000000000002');
SQL
sql < supabase/user_documents.sql
for migration in 0.0.7-user-documents-revision 0.0.8-user-private-backups \
  0.0.8-publish-workspace-generation 0.0.8-replace-user-workspace-atomic 0.0.8-community-repertoires; do
  sql < "supabase/migrations-prepared/$migration.sql"
done
sql < supabase/migrations-prepared/20261211215014_opening_score_events.sql
sql < supabase/migrations-prepared/20261211222759_opening_score_workspace_replace.sql
sql <<'SQL'
set role authenticated;
select set_config('request.jwt.claim.sub', 'aaaaaaaa-0000-0000-0000-000000000001', false);
insert into public.user_documents (user_id, doc_key, payload) values (auth.uid(), 'fixture', '{}');
select public.append_opening_score_events(auth.uid(), 0,
  '[{"rulesVersion":1,"attemptId":"fixture","sequence":0,"episodeId":"e","mode":"play","kind":"wrong","at":1000,"line":null},{"sequence":0,"attemptId":"fixture","rulesVersion":1,"line":null,"at":1000,"kind":"wrong","mode":"play","episodeId":"e"}]');
insert into public.user_private_backups (user_id, content_sha256, byte_size, file_text)
values (auth.uid(), 'fixture', 3, 'abc');
do $$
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
