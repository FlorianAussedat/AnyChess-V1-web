#!/usr/bin/env bash
# Disposable local Supabase stack for lot 05D.2A.
# Never links to, reads or writes a hosted Supabase project.
#
#   local-supabase.sh test [node --test args]
#   local-supabase.sh bench [sizes...]
#   local-supabase.sh up      # keep a stack running and print its env file
#   local-supabase.sh down
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
project=anychess-lot05d2a
network="$project-loopback"
state="${ANYCHESS_LOCAL_SUPABASE_DIR:-${TMPDIR:-/tmp}/$project}"
workdir="$state/workdir"
envfile="$state/stack.json"
cli_version=3.8.0

command -v docker >/dev/null || { echo "docker is required" >&2; exit 2; }
command -v supabase >/dev/null || { echo "supabase CLI $cli_version is required" >&2; exit 2; }
docker info >/dev/null 2>&1 || { echo "docker daemon is not reachable" >&2; exit 2; }
case "${DOCKER_HOST:-unix://}" in unix://*) ;; *) echo "only a local docker daemon is accepted" >&2; exit 2; esac
if [[ "$(supabase --version)" != "$cli_version" && "${ANYCHESS_ALLOW_OTHER_SUPABASE_CLI:-}" != 1 ]]; then
  echo "expected supabase CLI $cli_version, found $(supabase --version)" >&2; exit 2
fi

# The CLI runs without any credential or hosted-project setting from the caller.
cli() {
  env -i PATH="$PATH" HOME="$state/home" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} \
    supabase "$@" --workdir "$workdir"
}

sql() { docker exec -i "supabase_db_$project" psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1; }

down() {
  if [[ -d "$workdir/supabase" ]]; then cli stop --no-backup >/dev/null 2>&1 || true; fi
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -rf "$workdir" "$state/home"
  rm -f "$envfile" "$state/status.json" "$state/start.log"
  rmdir "$state" 2>/dev/null || true
}

up() {
  down
  mkdir -p "$workdir/supabase" "$state/home"
  chmod 700 "$state"
  cp "$root/scripts/lot05d2a/supabase-local.config.jsonc" "$workdir/supabase/config.jsonc"
  docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$network" >/dev/null
  if ! cli start --network-id "$network" >"$state/start.log" 2>&1; then
    tail -40 "$state/start.log" >&2
    exit 1
  fi
  [[ ! -e "$workdir/supabase/.temp/project-ref" ]] || { echo "unexpected linked project" >&2; exit 2; }

  local nonce
  nonce="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')"
  sql <"$root/docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql"
  sql <"$root/docs/0.1.0/lot05d1-supabase/anychess_sync_payload_v2.sql"
  for extra in "$root"/docs/0.1.0/lot05d2a-supabase/*.sql; do
    [[ -e "$extra" ]] && sql <"$extra"
  done
  sql <<SQL
create schema anychess_local_stack;
create table anychess_local_stack.marker (nonce text primary key);
insert into anychess_local_stack.marker values ('$nonce');
notify pgrst, 'reload schema';
SQL

  cli status -o json >"$state/status.json" 2>/dev/null
  (umask 077; node -e '
    const fs = require("node:fs");
    const [src, dst, project, nonce] = process.argv.slice(1);
    const s = JSON.parse(fs.readFileSync(src, "utf8"));
    if (s.API_URL !== "http://127.0.0.1:56521") throw new Error("unexpected API URL " + s.API_URL);
    fs.writeFileSync(dst, JSON.stringify({ project, nonce, apiUrl: s.API_URL, anonKey: s.ANON_KEY,
      serviceKey: s.SERVICE_ROLE_KEY, jwtSecret: s.JWT_SECRET, dbContainer: "supabase_db_" + project }));
  ' "$state/status.json" "$envfile" "$project" "$nonce")
  rm -f "$state/status.json" "$state/start.log"
  docker ps --filter "name=_$project" --format '{{.Image}}' | sort >&2
}

suite="$root/artifacts/mobile/lib/sqlitePreview/__tests__/localSupabase"
node_test=(node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs)

run_in_mobile() {
  cd "$root/artifacts/mobile"
  unset EXPO_PUBLIC_SUPABASE_URL EXPO_PUBLIC_SUPABASE_ANON_KEY ANYCHESS_SUPABASE_URL ANYCHESS_SUPABASE_ANON_KEY SUPABASE_ACCESS_TOKEN
  ANYCHESS_LOCAL_SUPABASE_ENV="$envfile" "$@"
}

action="${1:-test}"
shift || true
case "$action" in
  up) up; echo "$envfile" ;;
  down) down ;;
  test)
    trap down EXIT
    up
    run_in_mobile "${node_test[@]}" --test --test-concurrency=1 "$@" "$suite"/*.it.ts
    ;;
  bench)
    trap down EXIT
    up
    run_in_mobile node --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs "$suite/localSupabaseVolume.bench.ts" "$@"
    ;;
  *) echo "usage: $0 test|bench|up|down" >&2; exit 2 ;;
esac
