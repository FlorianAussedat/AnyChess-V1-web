#!/usr/bin/env bash
# Disposable loopback recipe using real GoTrue and PostgREST, without Kong.
set -euo pipefail
cd "$(dirname "$0")/.."
scope="anychess-13d-${RANDOM}-$$"
database="$scope-db"
auth="$scope-auth"
rest="$scope-rest"
auth_port=${LOT13D_AUTH_PORT:-56431}
rest_port=${LOT13D_REST_PORT:-56432}
secret=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
docker network create "$scope" >/dev/null
cleanup() {
  docker rm -fv "$auth" "$rest" "$database" >/dev/null 2>&1 || true
  docker network rm "$scope" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker run -d --name "$database" --network "$scope" \
  -e POSTGRES_HOST_AUTH_METHOD=trust "${LOT13D_POSTGRES_IMAGE:-postgres:15-alpine}" >/dev/null
sql() { docker exec -i "$database" psql -X -U postgres -v ON_ERROR_STOP=1; }
for ((i=0;i<30;i++)); do
  docker exec "$database" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break
  sleep 1
done
sql <<'SQL'
create schema auth;
create extension pgcrypto;
create role anon;
create role authenticated;
create role service_role;
alter role postgres in database postgres set search_path to auth,public;
SQL
auth_url="http://127.0.0.1:$auth_port"
rest_url="http://127.0.0.1:$rest_port"
docker run -d --name "$auth" --network "$scope" -p "127.0.0.1:$auth_port:9999" \
  -e GOTRUE_API_HOST=0.0.0.0 -e GOTRUE_API_PORT=9999 -e "API_EXTERNAL_URL=$auth_url" \
  -e "GOTRUE_SITE_URL=$auth_url" -e GOTRUE_DB_DRIVER=postgres \
  -e "GOTRUE_DB_DATABASE_URL=postgres://postgres@$database:5432/postgres?sslmode=disable" \
  -e GOTRUE_DB_NAMESPACE=auth -e GOTRUE_EXTERNAL_EMAIL_ENABLED=true -e GOTRUE_MAILER_AUTOCONFIRM=true \
  -e "GOTRUE_JWT_SECRET=$secret" -e GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated \
  -e GOTRUE_JWT_AUD=authenticated supabase/gotrue:v2.187.0 >/dev/null
for ((i=0;i<30;i++)); do curl -sf "$auth_url/health" >/dev/null && break; sleep 1; done
curl -sf "$auth_url/health" >/dev/null
sql <<'SQL'
create or replace function auth.uid() returns uuid language sql stable as
$$select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid$$;
grant usage on schema auth to authenticated, anon;
SQL
sql <scripts/fixtures/lot13d-hosted-default-privileges.sql
sql <supabase/user_documents.sql
sql <scripts/lot13d-user-documents-acl.sql
for prepared in 0.0.7-user-documents-revision 0.0.8-user-private-backups \
  0.0.8-publish-workspace-generation 0.0.8-replace-user-workspace-atomic 0.0.8-community-repertoires \
  20261211215014_opening_score_events 20261211222759_opening_score_workspace_replace; do
  sql <"supabase/migrations-prepared/$prepared.sql"
done
docker run -d --name "$rest" --network "$scope" -p "127.0.0.1:$rest_port:3000" \
  -e "PGRST_DB_URI=postgres://postgres@$database:5432/postgres" \
  -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=anon -e "PGRST_JWT_SECRET=$secret" \
  postgrest/postgrest:v14.5 >/dev/null
for ((i=0;i<30;i++)); do curl -sf "$rest_url/" >/dev/null && break; sleep 1; done
LOT13D_SUPABASE_AUTH_URL="$auth_url" LOT13D_SUPABASE_REST_URL="$rest_url" \
  LOT13D_SUPABASE_ANON_KEY=local-direct-components node --experimental-strip-types --import ./artifacts/mobile/scripts/register-tsx-loader.mjs scripts/lot13d-supabase-smoke.mjs
