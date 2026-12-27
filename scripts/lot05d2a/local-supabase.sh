#!/usr/bin/env bash
# Disposable local Supabase stack for lots 05D.2A and 05D.2A bis.
# Never links to, reads or writes a hosted Supabase project.
#
#   local-supabase.sh doctor  # check prerequisites without starting anything
#   local-supabase.sh test [node --test args]
#   local-supabase.sh bench [sizes...]
#   local-supabase.sh up      # keep a stack running and print its env file
#   local-supabase.sh down
#
# Every Docker resource it creates carries the project name or the label
# anychess.stack=anychess-lot05d2a. Nothing else is removed.
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
project=anychess-lot05d2a
network="$project-loopback"
label="anychess.stack=$project"
state="${ANYCHESS_LOCAL_SUPABASE_DIR:-${TMPDIR:-/tmp}/$project}"
workdir="$state/workdir"
envfile="$state/stack.json"
lockfile="${TMPDIR:-/tmp}/$project.lock"
cli_version=3.8.0
images="$root/scripts/lot05d2a/images.lock"
registries=(public.ecr.aws/supabase ghcr.io/supabase docker.io/supabase)

fail() { echo "local-supabase: $*" >&2; exit 2; }

command -v docker >/dev/null || fail "docker is required"
command -v node >/dev/null || fail "node 22 or later is required"
command -v supabase >/dev/null || fail "supabase CLI $cli_version is required (npm install -g supabase@$cli_version)"
case "${DOCKER_HOST:-unix://}" in unix://*) ;; *) fail "only a local docker daemon is accepted" ;; esac
context="$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null || true)"
case "$context" in unix://*|"") ;; *) fail "docker context $context is not local" ;; esac
docker info >/dev/null 2>&1 || fail "docker daemon is not reachable"
if [[ "$(supabase --version)" != "$cli_version" && "${ANYCHESS_ALLOW_OTHER_SUPABASE_CLI:-}" != 1 ]]; then
  fail "expected supabase CLI $cli_version, found $(supabase --version)"
fi

# The CLI runs without any credential or hosted-project setting from the caller.
cli() {
  env -i PATH="$PATH" HOME="$state/home" ${DOCKER_HOST:+DOCKER_HOST="$DOCKER_HOST"} \
    supabase "$@" --workdir "$workdir"
}

sql() { docker exec -i "supabase_db_$project" psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1; }

owned_containers() { docker ps -a --format '{{.Names}}' | grep -E "^supabase_[a-z_]+_${project}$|^${project}-probe$" || true; }
owned_volumes() { docker volume ls --format '{{.Name}}' | grep -E "^supabase_[a-z_]+_${project}$" || true; }

down() {
  if [[ -d "$workdir/supabase" ]]; then cli stop --no-backup >/dev/null 2>&1 || true; fi
  local c v
  for c in $(owned_containers); do docker rm -f "$c" >/dev/null 2>&1 || true; done
  for v in $(owned_volumes); do docker volume rm "$v" >/dev/null 2>&1 || true; done
  if [[ "$(docker network inspect -f '{{index .Labels "anychess.stack"}}' "$network" 2>/dev/null || true)" == "$project" ]]; then
    docker network rm "$network" >/dev/null 2>&1 || true
  fi
  rm -rf "$workdir" "$state/home"
  rm -f "$envfile" "$state/status.json" "$state/start.log"
  rmdir "$state" 2>/dev/null || true
}

find_image() {
  local name=$1 tag=$2 r
  for r in "${registries[@]}"; do
    if docker image inspect "$r/$name:$tag" >/dev/null 2>&1; then echo "$r/$name:$tag"; return 0; fi
  done
  return 1
}

check_digest() {
  local ref=$1 digest=$2
  local found
  found="$(docker image inspect -f '{{join .RepoDigests " "}}' "$ref")"
  if [[ " $found " != *"@$digest "* ]]; then
    [[ "${ANYCHESS_ALLOW_UNPINNED_IMAGES:-}" == 1 ]] && { echo "local-supabase: warning, $ref is not the pinned image" >&2; return 0; }
    fail "$ref does not match the pinned digest $digest (found: ${found:-none})"
  fi
}

doctor() {
  local driver rootdir free_kb need_gb=2 name tag digest missing=0
  driver="$(docker info -f '{{.Driver}}')"
  rootdir="$(docker info -f '{{.DockerRootDir}}')"
  while read -r name tag digest; do
    [[ -z "$name" || "$name" == \#* ]] && continue
    find_image "$name" "$tag" >/dev/null || missing=1
  done <"$images"
  (( missing )) && need_gb=8
  [[ "$driver" == vfs ]] && need_gb=$((need_gb * 3))
  [[ -d "$rootdir" ]] || rootdir=/
  free_kb="$(df -Pk "$rootdir" | awk 'NR==2 {print $4}')"
  echo "local-supabase: docker $(docker info -f '{{.ServerVersion}}'), driver $driver, $((free_kb / 1048576)) GiB free, need $need_gb GiB" >&2
  (( free_kb >= need_gb * 1048576 )) || fail "not enough disk space under $rootdir"
  [[ -d "$root/artifacts/mobile/node_modules" ]] || fail "JavaScript dependencies are missing (pnpm install)"
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)' || fail "node 22 or later is required"
}

ensure_images() {
  local name tag digest ref r
  while read -r name tag digest; do
    [[ -z "$name" || "$name" == \#* ]] && continue
    if ! ref="$(find_image "$name" "$tag")"; then
      ref=""
      for r in "${registries[@]}"; do
        if docker pull -q "$r/$name@$digest" >/dev/null 2>&1; then
          docker tag "$r/$name@$digest" "public.ecr.aws/supabase/$name:$tag"
          ref="public.ecr.aws/supabase/$name:$tag"
          break
        fi
      done
      [[ -n "$ref" ]] || fail "cannot pull $name:$tag from ${registries[*]}"
    fi
    check_digest "$ref" "$digest"
  done <"$images"
}

# Confirms that containers on the dedicated bridge can reach each other.
probe_network() {
  local db="supabase_db_$project" rest="supabase_rest_$project"
  if ! docker exec "$db" sh -c "pg_isready -h 127.0.0.1 -q" >/dev/null 2>&1; then fail "database is not ready"; fi
  local ip
  ip="$(docker inspect -f "{{(index .NetworkSettings.Networks \"$network\").IPAddress}}" "$db")"
  [[ -n "$ip" ]] || fail "database is not on $network"
  local image
  image="$(docker inspect -f '{{.Config.Image}}' "$db")"
  if ! docker run --rm --name "$project-probe" --label "$label" --network "$network" --entrypoint pg_isready "$image" -h "$ip" -t 5 -q >/dev/null 2>&1; then
    fail "containers on $network cannot reach each other. Check the host firewall for this bridge; the launcher does not change it."
  fi
  [[ "$(docker inspect -f '{{.State.Running}}' "$rest")" == true ]] || fail "PostgREST is not running"
}

up() {
  doctor
  down
  mkdir -p "$workdir/supabase" "$state/home"
  chmod 700 "$state"
  ensure_images
  cp "$root/scripts/lot05d2a/supabase-local.config.jsonc" "$workdir/supabase/config.jsonc"
  docker network create --label "$label" -o com.docker.network.bridge.name=br-anychess -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$network" >/dev/null
  local debug=()
  [[ "${ANYCHESS_LOCAL_SUPABASE_DEBUG:-}" == 1 ]] && debug=(--debug)
  if ! cli start --network-id "$network" "${debug[@]}" >"$state/start.log" 2>&1; then
    tail -40 "$state/start.log" >&2
    echo "local-supabase: stack start failed; containers on the bridge may be blocked by the host firewall" >&2
    exit 1
  fi
  [[ ! -e "$workdir/supabase/.temp/project-ref" ]] || fail "unexpected linked project"
  probe_network
  local name tag digest c ref
  while read -r name tag digest; do
    [[ -z "$name" || "$name" == \#* ]] && continue
    for c in $(owned_containers); do
      ref="$(docker inspect -f '{{.Config.Image}}' "$c")"
      [[ "$ref" == */"$name":* ]] && check_digest "$ref" "$digest"
    done
  done <"$images"
  if docker ps --filter "label=com.supabase.cli.project=$project" --format '{{.Ports}}' | grep -Eq '0\.0\.0\.0:|\[::\]:'; then
    fail "a port is published beyond the loopback interface"
  fi

  local nonce
  nonce="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')"
  sql <"$root/docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql"
  sql <"$root/docs/0.1.0/lot05d1-supabase/anychess_sync_payload_v2.sql"
  sql <"$root/docs/0.1.0/lot05d2a-supabase/anychess_sync_hardening.sql"
  sql <"$root/docs/0.1.0/lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql"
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

# One launcher at a time: the project name and ports are fixed.
exec 9>"$lockfile"
if command -v flock >/dev/null; then flock -n 9 || fail "another local-supabase run holds $lockfile"; fi

action="${1:-test}"
shift || true
case "$action" in
  doctor) doctor ;;
  up)
    trap 'status=$?; (( status == 0 )) || down' EXIT
    up; echo "$envfile" ;;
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
  *) echo "usage: $0 doctor|test|bench|up|down" >&2; exit 2 ;;
esac
