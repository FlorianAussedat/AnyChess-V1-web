#!/usr/bin/env bash
# Opt-in remote qualification. Ordinary suites never call this script.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
group="${1:-all}"
base="${ANYCHESS_STAGING_REPORT_DIR:-/tmp/anychess-lot05d2b}"
campaign="${ANYCHESS_REMOTE_CAMPAIGN_ID:-c03-$(date -u +%Y%m%dT%H%M%SZ)-$$}"
report="$base/$campaign"
state="${ANYCHESS_STAGING_STATE_DIR:-/tmp/anychess-lot05d2b-state}"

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

mkdir -p "$report" "$state"
export ANYCHESS_STAGING_REPORT_DIR="$report"
export ANYCHESS_REMOTE_STAGING_GROUP="$group"
export ANYCHESS_REMOTE_CAMPAIGN_ID="$campaign"
export ANYCHESS_STAGING_STATE_DIR="$state"
sha="$(git -C "$root" rev-parse HEAD)"
node -e '
  const fs = require("fs");
  const path = require("path");
  const root = process.argv[1];
  const report = process.argv[2];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "artifacts/mobile/package.json"), "utf8"));
  const lock = fs.existsSync(path.join(root, "pnpm-lock.yaml")) ? "pnpm-lock.yaml" : null;
  fs.writeFileSync(path.join(report, "campaign.json"), JSON.stringify({
    campaignId: process.env.ANYCHESS_REMOTE_CAMPAIGN_ID,
    sha: process.argv[3],
    group: process.argv[4],
    startedAt: new Date().toISOString(),
    node: process.version,
    platform: process.platform,
    dependencies: { mobile: pkg.version, lock },
  }, null, 2) + "\n");
' "$root" "$report" "$sha" "$group"
node "$root/scripts/lot05d2b/write-inventory.mjs" "$report/inventory-before.json"
printf '%s start %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$campaign" "$group" >> "$base/attempts.log"

cd "$root/artifacts/mobile"
unset NODE_TEST_CONTEXT NODE_CHANNEL_FD
set +e
if [[ "$group" == all ]]; then
  status=0
  for name in environment auth transport first-sync differential convergence isolation concurrency incidents conflicts storage restore perf cleanup; do
    ANYCHESS_REMOTE_STAGING_GROUP="$name" node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-concurrency=1 \
      lib/sqlitePreview/__tests__/remoteStaging/*.it.ts || status=1
  done
  suite=$status
else
  node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-concurrency=1 \
    lib/sqlitePreview/__tests__/remoteStaging/*.it.ts
  suite=$?
fi
set -e
node "$root/scripts/lot05d2b/write-inventory.mjs" "$report/inventory-after.json"
ANYCHESS_REMOTE_REQUIRED_GROUPS="$group" node "$root/scripts/lot05d2b/summarize-report.mjs"
summary=$?
printf '%s end %s suite=%s summary=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$campaign" "$suite" "$summary" >> "$base/attempts.log"
if [[ "$suite" -ne 0 || "$summary" -ne 0 ]]; then
  echo "lot05d2b: remote qualification incomplete; see $report/summary.json" >&2
  exit 3
fi
