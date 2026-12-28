#!/usr/bin/env bash
# Apply the validated 05C–05D.2A bis SQL, then staging backup resources.
# Refuses every project except ovpjzkkqoecqrrvxpygf. Never prints secrets.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
expected_ref='ovpjzkkqoecqrrvxpygf'
forbidden='zqfxnzwtptepulmgpxhb ennjmfxmjqkxqmjazqqy'

if [[ "${ANYCHESS_STAGING_PROJECT_REF:-}" != "$expected_ref" ]]; then
  echo "lot05d2b: refuse to apply; ANYCHESS_STAGING_PROJECT_REF must be $expected_ref" >&2
  exit 2
fi
for bad in $forbidden; do
  if [[ "${ANYCHESS_STAGING_PROJECT_REF}" == "$bad" || "${PGHOST:-}" == *"$bad"* || "${DATABASE_URL:-}" == *"$bad"* ]]; then
    echo "lot05d2b: forbidden project" >&2
    exit 2
  fi
done
if [[ -z "${DATABASE_URL:-}" && -z "${PGHOST:-}" ]]; then
  echo "lot05d2b: DATABASE_URL or PGHOST is required; do not paste secrets into Git" >&2
  exit 2
fi

sql() {
  if [[ -n "${DATABASE_URL:-}" ]]; then
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 "$@"
  else
    psql -v ON_ERROR_STOP=1 "$@"
  fi
}

echo "lot05d2b: inventory before apply"
sql -f "$root/scripts/lot05d2b/inventory.sql"

if sql -Atc "select 1 from pg_namespace where nspname = 'anychess_sync'" | grep -q 1; then
  echo "lot05d2b: anychess_sync already exists; stop and analyse before any change" >&2
  exit 3
fi
if sql -Atc "select count(*) from information_schema.tables where table_schema = 'public' and table_name not in ('sqlite_cloud_backups')" | grep -vq '^0$'; then
  echo "lot05d2b: unexpected public tables on a project described as empty" >&2
  exit 3
fi

sql -f "$root/docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql"
sql -f "$root/docs/0.1.0/lot05d1-supabase/anychess_sync_payload_v2.sql"
sql -f "$root/docs/0.1.0/lot05d2a-supabase/anychess_sync_hardening.sql"
sql -f "$root/docs/0.1.0/lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql"
sql -f "$root/docs/0.1.0/lot05d2b-supabase/sqlite_cloud_backups_staging.sql"
sql -c "notify pgrst, 'reload schema'"

echo "lot05d2b: verify after apply"
sql -f "$root/scripts/lot05d2b/verify.sql"
