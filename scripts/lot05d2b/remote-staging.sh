#!/usr/bin/env bash
# Opt-in remote qualification. Ordinary suites never call this script.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
if [[ "${ANYCHESS_REMOTE_SYNC_STAGING:-}" != 1 ]]; then
  echo "lot05d2b: remote suite is closed; set ANYCHESS_REMOTE_SYNC_STAGING=1" >&2
  exit 2
fi
if [[ "${ANYCHESS_STAGING_PROJECT_REF:-}" != 'ovpjzkkqoecqrrvxpygf' ]]; then
  echo "lot05d2b: unexpected project ref" >&2
  exit 2
fi
if [[ "${ANYCHESS_STAGING_SUPABASE_URL:-}" != 'https://ovpjzkkqoecqrrvxpygf.supabase.co' ]]; then
  echo "lot05d2b: unexpected staging URL" >&2
  exit 2
fi
cd "$root/artifacts/mobile"
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test \
  lib/sqlitePreview/__tests__/remoteStaging/*.it.ts
