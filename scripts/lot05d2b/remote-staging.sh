#!/usr/bin/env bash
# Opt-in remote qualification. Ordinary suites never call this script.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
group="${1:-all}"
report="${ANYCHESS_STAGING_REPORT_DIR:-/tmp/anychess-lot05d2b}"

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
if [[ "${ANYCHESS_STAGING_SUPABASE_URL}" == *zqfxnzwtptepulmgpxhb* || "${ANYCHESS_STAGING_SUPABASE_URL}" == *ennjmfxmjqkxqmjazqqy* ]]; then
  echo "lot05d2b: forbidden project" >&2
  exit 2
fi

mkdir -p "$report"
rm -f "$report/results.jsonl" "$report/summary.json"
export ANYCHESS_STAGING_REPORT_DIR="$report"
export ANYCHESS_REMOTE_STAGING_GROUP="$group"

cd "$root/artifacts/mobile"
# A parent `node --test` must not capture this child run.
unset NODE_TEST_CONTEXT NODE_CHANNEL_FD
set +e
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test \
  lib/sqlitePreview/__tests__/remoteStaging/*.it.ts
suite=$?
set -e
node "$root/scripts/lot05d2b/summarize-report.mjs"
summary=$?
if [[ "$suite" -ne 0 || "$summary" -ne 0 ]]; then
  echo "lot05d2b: remote qualification incomplete; see $report/summary.json" >&2
  exit 3
fi
