#!/usr/bin/env bash
# Internal emulator recipe for Storage Rehearsal (x86_64). Not a Florian delivery.
set -euo pipefail

PACKAGE="${REHEARSAL_PACKAGE:?}"
APK_PATH="${APK_PATH:?}"
GIT_SHA="${GIT_SHA:?}"
SCENARIOS="${SCENARIOS:-A,B}"
EVIDENCE_DIR="${EVIDENCE_DIR:?}"
# From artifacts/mobile/ci/android-rehearsal → repo root is ../../../..
FLOWS_DIR="$(cd "$(dirname "$0")/maestro" && pwd)"

mkdir -p "${EVIDENCE_DIR}/screenshots" "${EVIDENCE_DIR}/maestro" "${EVIDENCE_DIR}/logcat"
STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

write_timeline() {
  local step="$1"
  local status="$2"
  local detail="${3:-}"
  printf '{"atIso":"%s","step":"%s","status":"%s","detail":%s}\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    "${step}" \
    "${status}" \
    "$(python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "${detail}")" \
    >> "${EVIDENCE_DIR}/boot-timeline.ndjson"
}

cat > "${EVIDENCE_DIR}/run-meta.json" <<EOF
{
  "kind": "anychess.product-rehearsal.android-ci.v1",
  "gitSha": "${GIT_SHA}",
  "package": "${PACKAGE}",
  "abi": "x86_64",
  "apkPath": "${APK_PATH}",
  "apkSha256": "$(sha256sum "${APK_PATH}" | awk '{print $1}')",
  "scenarios": "${SCENARIOS}",
  "startedAtIso": "${STARTED_AT}",
  "nativeNote": "x86_64 emulator. Stockfish jniLib is arm64-only — engine analyzer steps limited.",
  "notPixelDelivery": true
}
EOF

wait_for_device() {
  adb wait-for-device
  # After pm clear / install, adb can briefly report offline — poll boot_completed.
  local i=0
  while [ "${i}" -lt 60 ]; do
    if [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; then
      return 0
    fi
    sleep 2
    i=$((i + 1))
  done
  echo "device not ready" >&2
  return 1
}

# Maestro launchApp races adb "device offline" between scenarios — settle hard.
settle_adb() {
  local i=0
  adb wait-for-device || true
  while [ "${i}" -lt 30 ]; do
    local state
    state="$(adb get-state 2>/dev/null | tr -d '\r' || true)"
    if [ "${state}" = "device" ] \
      && [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ] \
      && adb shell echo ok >/dev/null 2>&1; then
      sleep 2
      return 0
    fi
    sleep 2
    i=$((i + 1))
    adb wait-for-device || true
  done
  echo "adb settle failed" >&2
  return 1
}

write_timeline "install" "running" "adb install"
adb install -r "${APK_PATH}"
wait_for_device
write_timeline "install" "done" "ok"

dump_evidence() {
  local tag="$1"
  adb shell screencap -p "/sdcard/anychess-${tag}.png" || true
  adb pull "/sdcard/anychess-${tag}.png" "${EVIDENCE_DIR}/screenshots/${tag}.png" || true
  adb logcat -d > "${EVIDENCE_DIR}/logcat/${tag}.txt" || true
  # Anonymize obvious tokens / emails if any leak into logcat (best-effort).
  if [ -f "${EVIDENCE_DIR}/logcat/${tag}.txt" ]; then
    sed -E \
      -e 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/[redacted-email]/g' \
      -e 's/(eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/[redacted-jwt]/g' \
      -i "${EVIDENCE_DIR}/logcat/${tag}.txt" || true
  fi
}

run_maestro_file() {
  local id="$1"
  local file="$2"
  local out_id="${3:-${id}}"
  local attempt=1
  local max_attempts=3
  local code=1
  while [ "${attempt}" -le "${max_attempts}" ]; do
    settle_adb || true
    set +e
    maestro test "${FLOWS_DIR}/${file}" \
      --format junit \
      --output "${EVIDENCE_DIR}/maestro/${out_id}.xml" \
      --test-output-dir "${EVIDENCE_DIR}/maestro/${out_id}-attempt${attempt}"
    code=$?
    set -e
    dump_evidence "scenario-${out_id}-a${attempt}"
    if [ "${code}" -eq 0 ]; then
      return 0
    fi
    # Retry on transient adb/Maestro transport failures (device offline).
    if [ "${attempt}" -lt "${max_attempts}" ]; then
      write_timeline "scenario_${id}_retry" "running" "maestro_exit=${code};attempt=${attempt}"
      echo "RETRY scenario ${id} after maestro exit=${code} (attempt ${attempt}/${max_attempts})" | tee -a "${EVIDENCE_DIR}/results.txt"
      adb shell am force-stop com.google.android.apps.nexuslauncher >/dev/null 2>&1 || true
      adb shell am force-stop com.android.launcher3 >/dev/null 2>&1 || true
      # Harder recovery than force-stop alone — "device offline" often needs reconnect.
      adb reconnect >/dev/null 2>&1 || true
      adb wait-for-device || true
      settle_adb || true
      sleep 12
    fi
    attempt=$((attempt + 1))
  done
  return "${code}"
}

# Scenario D: mutate → adb am force-stop → verify persistence (not Maestro killApp).
run_scenario_d() {
  write_timeline "scenario_D" "running" "mutate+force-stop+verify"
  if [ ! -f "${FLOWS_DIR}/scenario-d-mutate.yaml" ] || [ ! -f "${FLOWS_DIR}/scenario-d-verify.yaml" ]; then
    write_timeline "scenario_D" "skipped" "D flows missing"
    echo "SKIP scenario D: mutate/verify flows missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  if ! run_maestro_file "D" "scenario-d-mutate.yaml" "D-mutate"; then
    write_timeline "scenario_D" "failed" "mutate"
    echo "FAIL scenario D (mutate)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi

  local pid_before
  pid_before="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "pid_before=${pid_before}" | tee -a "${EVIDENCE_DIR}/force-stop-d.txt"
  write_timeline "scenario_D_force_stop" "running" "pid=${pid_before}"
  adb shell am force-stop "${PACKAGE}"
  sleep 3
  local pid_after
  pid_after="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "pid_after=${pid_after}" | tee -a "${EVIDENCE_DIR}/force-stop-d.txt"
  if [ -n "${pid_after}" ]; then
    write_timeline "scenario_D" "failed" "process_still_alive=${pid_after}"
    echo "FAIL scenario D: process still alive after force-stop (${pid_after})" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-D-force-stop-failed"
    return 1
  fi
  write_timeline "scenario_D_force_stop" "done" "process_gone"
  dump_evidence "scenario-D-force-stopped"

  adb wait-for-device
  sleep 2
  if ! run_maestro_file "D" "scenario-d-verify.yaml" "D-verify"; then
    write_timeline "scenario_D" "failed" "verify"
    echo "FAIL scenario D (verify after force-stop)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  write_timeline "scenario_D" "passed" "ok"
  echo "PASS scenario D" | tee -a "${EVIDENCE_DIR}/results.txt"
}

# Scenario F: simulated rehearsal exception. The process must still be alive.
run_scenario_f() {
  write_timeline "scenario_F" "running" "simulated_exception_process_alive"
  if [ ! -f "${FLOWS_DIR}/scenario-f-simulated-exception.yaml" ]; then
    write_timeline "scenario_F" "skipped" "F flow missing"
    echo "SKIP scenario F: simulated-exception flow missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  if ! run_maestro_file "F" "scenario-f-simulated-exception.yaml" "F"; then
    write_timeline "scenario_F" "failed" "maestro"
    echo "FAIL scenario F" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  local pid
  pid="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "kind=simulated_exception" "pid_after_exception=${pid}" | tee -a "${EVIDENCE_DIR}/force-stop-f.txt"
  if [ -z "${pid}" ]; then
    write_timeline "scenario_F" "failed" "process_gone_after_simulated_exception"
    echo "FAIL scenario F: process died after the simulated exception" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-F-process-gone"
    return 1
  fi
  write_timeline "scenario_F" "passed" "pid=${pid}"
  echo "PASS scenario F (simulated exception, pid ${pid} still alive)" | tee -a "${EVIDENCE_DIR}/results.txt"
}

# Scenario G: same frontier, then a real force-stop. The exception is not the close.
run_scenario_g() {
  write_timeline "scenario_G" "running" "hit+force-stop+verify"
  if [ ! -f "${FLOWS_DIR}/scenario-g-hit.yaml" ] || [ ! -f "${FLOWS_DIR}/scenario-g-verify.yaml" ]; then
    write_timeline "scenario_G" "skipped" "G flows missing"
    echo "SKIP scenario G: hit/verify flows missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  if ! run_maestro_file "G" "scenario-g-hit.yaml" "G-hit"; then
    write_timeline "scenario_G" "failed" "hit"
    echo "FAIL scenario G (frontier hit)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  local pid_before
  pid_before="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "kind=real_force_stop" "pid_before=${pid_before}" | tee -a "${EVIDENCE_DIR}/force-stop-g.txt"
  if [ -z "${pid_before}" ]; then
    write_timeline "scenario_G" "failed" "process_already_gone_before_force_stop"
    echo "FAIL scenario G: process was already gone before force-stop" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-G-process-missing"
    return 1
  fi
  write_timeline "scenario_G_force_stop" "running" "pid=${pid_before}"
  adb shell am force-stop "${PACKAGE}"
  sleep 3
  local pid_after
  pid_after="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "pid_after=${pid_after}" | tee -a "${EVIDENCE_DIR}/force-stop-g.txt"
  if [ -n "${pid_after}" ]; then
    write_timeline "scenario_G" "failed" "process_still_alive=${pid_after}"
    echo "FAIL scenario G: process still alive after force-stop (${pid_after})" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-G-force-stop-failed"
    return 1
  fi
  write_timeline "scenario_G_force_stop" "done" "process_gone"
  dump_evidence "scenario-G-force-stopped"
  adb wait-for-device
  sleep 2
  if ! run_maestro_file "G" "scenario-g-verify.yaml" "G-verify"; then
    write_timeline "scenario_G" "failed" "verify"
    echo "FAIL scenario G (verify after force-stop)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  write_timeline "scenario_G" "passed" "ok"
  echo "PASS scenario G" | tee -a "${EVIDENCE_DIR}/results.txt"
}

# Scenario H: import journal cut. Simulated exception, process stays alive.
run_scenario_h() {
  write_timeline "scenario_H" "running" "import_journal_simulated_exception"
  if [ ! -f "${FLOWS_DIR}/scenario-h-import-journal.yaml" ]; then
    write_timeline "scenario_H" "skipped" "H flow missing"
    echo "SKIP scenario H: import journal flow missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  if ! run_maestro_file "H" "scenario-h-import-journal.yaml" "H"; then
    write_timeline "scenario_H" "failed" "maestro"
    echo "FAIL scenario H" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  local pid
  pid="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "kind=import_journal_simulated_exception" "pid_after_exception=${pid}" | tee -a "${EVIDENCE_DIR}/force-stop-h.txt"
  if [ -z "${pid}" ]; then
    write_timeline "scenario_H" "failed" "process_gone_after_import_journal_cut"
    echo "FAIL scenario H: process died after the import journal cut" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-H-process-gone"
    return 1
  fi
  write_timeline "scenario_H" "passed" "pid=${pid}"
  echo "PASS scenario H (import journal cut, pid ${pid} still alive)" | tee -a "${EVIDENCE_DIR}/results.txt"
}

# Scenario I: import journal cut, then a real force-stop.
run_scenario_i() {
  write_timeline "scenario_I" "running" "import_journal+force-stop+verify"
  if [ ! -f "${FLOWS_DIR}/scenario-i-hit.yaml" ] || [ ! -f "${FLOWS_DIR}/scenario-i-verify.yaml" ]; then
    write_timeline "scenario_I" "skipped" "I flows missing"
    echo "SKIP scenario I: hit/verify flows missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  if ! run_maestro_file "I" "scenario-i-hit.yaml" "I-hit"; then
    write_timeline "scenario_I" "failed" "hit"
    echo "FAIL scenario I (import journal hit)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  local pid_before
  pid_before="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "kind=import_journal_force_stop" "pid_before=${pid_before}" | tee -a "${EVIDENCE_DIR}/force-stop-i.txt"
  if [ -z "${pid_before}" ]; then
    write_timeline "scenario_I" "failed" "process_already_gone_before_force_stop"
    echo "FAIL scenario I: process was already gone before force-stop" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-I-process-missing"
    return 1
  fi
  write_timeline "scenario_I_force_stop" "running" "pid=${pid_before}"
  adb shell am force-stop "${PACKAGE}"
  sleep 3
  local pid_after
  pid_after="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "pid_after=${pid_after}" | tee -a "${EVIDENCE_DIR}/force-stop-i.txt"
  if [ -n "${pid_after}" ]; then
    write_timeline "scenario_I" "failed" "process_still_alive=${pid_after}"
    echo "FAIL scenario I: process still alive after force-stop (${pid_after})" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-I-force-stop-failed"
    return 1
  fi
  write_timeline "scenario_I_force_stop" "done" "process_gone"
  dump_evidence "scenario-I-force-stopped"
  adb wait-for-device
  sleep 2
  if ! run_maestro_file "I" "scenario-i-verify.yaml" "I-verify"; then
    write_timeline "scenario_I" "failed" "verify"
    echo "FAIL scenario I (verify after force-stop)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  write_timeline "scenario_I" "passed" "ok"
  echo "PASS scenario I" | tee -a "${EVIDENCE_DIR}/results.txt"
}

# Scenario J: import journal cut, real force-stop, abandon. The eight games stay.
run_scenario_j() {
  write_timeline "scenario_J" "running" "import_journal+force-stop+abandon"
  if [ ! -f "${FLOWS_DIR}/scenario-j-hit.yaml" ] || [ ! -f "${FLOWS_DIR}/scenario-j-verify.yaml" ]; then
    write_timeline "scenario_J" "skipped" "J flows missing"
    echo "SKIP scenario J: hit/verify flows missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  if ! run_maestro_file "J" "scenario-j-hit.yaml" "J-hit"; then
    write_timeline "scenario_J" "failed" "hit"
    echo "FAIL scenario J (import journal hit)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  local pid_before
  pid_before="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "kind=import_journal_abandon_force_stop" "pid_before=${pid_before}" | tee -a "${EVIDENCE_DIR}/force-stop-j.txt"
  if [ -z "${pid_before}" ]; then
    write_timeline "scenario_J" "failed" "process_already_gone_before_force_stop"
    echo "FAIL scenario J: process was already gone before force-stop" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-J-process-missing"
    return 1
  fi
  write_timeline "scenario_J_force_stop" "running" "pid=${pid_before}"
  adb shell am force-stop "${PACKAGE}"
  sleep 3
  local pid_after
  pid_after="$(adb shell pidof "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
  printf '%s\n' "pid_after=${pid_after}" | tee -a "${EVIDENCE_DIR}/force-stop-j.txt"
  if [ -n "${pid_after}" ]; then
    write_timeline "scenario_J" "failed" "process_still_alive=${pid_after}"
    echo "FAIL scenario J: process still alive after force-stop (${pid_after})" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "scenario-J-force-stop-failed"
    return 1
  fi
  write_timeline "scenario_J_force_stop" "done" "process_gone"
  dump_evidence "scenario-J-force-stopped"
  adb wait-for-device
  sleep 2
  if ! run_maestro_file "J" "scenario-j-verify.yaml" "J-verify"; then
    write_timeline "scenario_J" "failed" "verify"
    echo "FAIL scenario J (abandon after force-stop)" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  write_timeline "scenario_J" "passed" "ok"
  echo "PASS scenario J" | tee -a "${EVIDENCE_DIR}/results.txt"
}

run_flow() {
  local id="$1"
  local file="$2"
  write_timeline "scenario_${id}" "running" "${file}"
  if [ ! -f "${FLOWS_DIR}/${file}" ]; then
    write_timeline "scenario_${id}" "skipped" "flow missing"
    echo "SKIP scenario ${id}: ${file} missing" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 0
  fi
  # Maestro marks unimplemented flows with assert that fails intentionally? We use tags.
  if grep -q 'NOT_IMPLEMENTED' "${FLOWS_DIR}/${file}"; then
    write_timeline "scenario_${id}" "skipped" "NOT_IMPLEMENTED"
    echo "SKIP scenario ${id}: NOT_IMPLEMENTED" | tee -a "${EVIDENCE_DIR}/results.txt"
    dump_evidence "skip-${id}"
    return 0
  fi
  if [ "${id}" = "D" ]; then
    run_scenario_d
    return $?
  fi
  if [ "${id}" = "F" ]; then
    run_scenario_f
    return $?
  fi
  if [ "${id}" = "G" ]; then
    run_scenario_g
    return $?
  fi
  if [ "${id}" = "H" ]; then
    run_scenario_h
    return $?
  fi
  if [ "${id}" = "I" ]; then
    run_scenario_i
    return $?
  fi
  if [ "${id}" = "J" ]; then
    run_scenario_j
    return $?
  fi
  if ! run_maestro_file "${id}" "${file}"; then
    write_timeline "scenario_${id}" "failed" "maestro"
    echo "FAIL scenario ${id}" | tee -a "${EVIDENCE_DIR}/results.txt"
    return 1
  fi
  # Scenario E: prove create wrote a real .anychess artifact (create ≠ transfer ≠ restore).
  # Reject run-as stderr false-positives (package name contains "anychess").
  if [ "${id}" = "E" ]; then
    local artifact_probe="${EVIDENCE_DIR}/anychess-last-create.anychess"
    local artifact_err="${EVIDENCE_DIR}/anychess-last-create.run-as.err"
    : > "${artifact_probe}"
    : > "${artifact_err}"
    adb exec-out run-as "${PACKAGE}" cat files/anychess-last-create.anychess \
      > "${artifact_probe}" 2>"${artifact_err}" || true
    if [ ! -s "${artifact_probe}" ] || grep -q 'run-as:' "${artifact_probe}" 2>/dev/null; then
      adb exec-out run-as "${PACKAGE}" sh -c \
        'find . -name anychess-last-create.anychess 2>/dev/null | head -1 | xargs -r cat' \
        > "${artifact_probe}" 2>>"${artifact_err}" || true
    fi
    local bytes
    bytes="$(wc -c < "${artifact_probe}" | tr -d ' ')"
    if [ ! -s "${artifact_probe}" ] || grep -q 'run-as:' "${artifact_probe}" 2>/dev/null; then
      write_timeline "scenario_${id}" "failed" "create_artifact_unreadable"
      echo "FAIL scenario ${id}: cannot read anychess-last-create.anychess (run-as/debuggable?)" \
        | tee -a "${EVIDENCE_DIR}/results.txt"
      cat "${artifact_err}" >> "${EVIDENCE_DIR}/results.txt" || true
      return 1
    fi
    # Wire format is ANYCHESS1 + gzip/base64. The envelope magic is inside the payload.
    if ! python3 - "${artifact_probe}" <<'PY'
import base64, gzip, pathlib, sys
raw = pathlib.Path(sys.argv[1]).read_text(encoding='utf-8', errors='replace')
if not raw.startswith('ANYCHESS1\n'):
    raise SystemExit(2)
body = raw[len('ANYCHESS1\n'):]
if body.startswith('json:'):
    text = body[len('json:'):]
elif body.startswith('gzip:'):
    text = gzip.decompress(base64.b64decode(body[len('gzip:'):])).decode('utf-8')
else:
    raise SystemExit(3)
raise SystemExit(0 if 'anychess.personal-backup' in text else 4)
PY
    then
      write_timeline "scenario_${id}" "failed" "create_artifact_invalid_magic"
      echo "FAIL scenario ${id}: create artifact missing anychess.personal-backup magic (${bytes} bytes)" \
        | tee -a "${EVIDENCE_DIR}/results.txt"
      return 1
    fi
    if [ "${bytes}" -lt 200 ]; then
      write_timeline "scenario_${id}" "failed" "create_artifact_too_small"
      echo "FAIL scenario ${id}: create artifact too small (${bytes} bytes)" \
        | tee -a "${EVIDENCE_DIR}/results.txt"
      return 1
    fi
    write_timeline "scenario_${id}" "create_artifact" "bytes=${bytes}"
    echo "PASS scenario ${id} create-artifact (${bytes} bytes, magic ok)" \
      | tee -a "${EVIDENCE_DIR}/results.txt"
  fi
  write_timeline "scenario_${id}" "passed" "ok"
  echo "PASS scenario ${id}" | tee -a "${EVIDENCE_DIR}/results.txt"
}

# Do NOT adb pm clear here — it races Maestro (device offline). Scenario A uses
# launchApp.clearState instead, then B reuses the same install without wipe.

IFS=',' read -ra LIST <<< "${SCENARIOS}"
FAIL=0
LAST_OK=""
FIRST_FAIL=""
for raw in "${LIST[@]}"; do
  id="$(echo "${raw}" | tr -d '[:space:]' | tr '[:lower:]' '[:upper:]')"
  case "${id}" in
    A) flow="scenario-a-virgin-boot.yaml" ;;
    B) flow="scenario-b-vc4-resume.yaml" ;;
    C) flow="scenario-c-product-paths.yaml" ;;
    D) flow="scenario-d-persistence.yaml" ;;
    E) flow="scenario-e-backup-restore.yaml" ;;
    F) flow="scenario-f-simulated-exception.yaml" ;;
    G) flow="scenario-g-verify.yaml" ;;
    H) flow="scenario-h-import-journal.yaml" ;;
    I) flow="scenario-i-verify.yaml" ;;
    J) flow="scenario-j-verify.yaml" ;;
    *)
      echo "Unknown scenario ${id}" | tee -a "${EVIDENCE_DIR}/results.txt"
      FAIL=1
      FIRST_FAIL="${FIRST_FAIL:-${id}}"
      continue
      ;;
  esac
  # Settle adb between Maestro sessions (stop/launch races → "device offline").
  settle_adb || true
  sleep 5
  # Pixel Launcher ANR dialogs block the accessibility tree (home visible underneath
  # but Maestro cannot see home-scroll). Soft-stop launchers; Maestro also taps Wait.
  adb shell am force-stop com.google.android.apps.nexuslauncher >/dev/null 2>&1 || true
  adb shell am force-stop com.android.launcher3 >/dev/null 2>&1 || true
  if ! run_flow "${id}" "${flow}"; then
    FAIL=1
    FIRST_FAIL="${FIRST_FAIL:-${id}}"
    # Recover adb before the next scenario when possible.
    settle_adb || true
    adb shell am force-stop com.google.android.apps.nexuslauncher >/dev/null 2>&1 || true
    sleep 3
  else
    LAST_OK="${id}"
  fi
done

cat > "${EVIDENCE_DIR}/summary.json" <<EOF
{
  "gitSha": "${GIT_SHA}",
  "finishedAtIso": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "lastPassedScenario": "${LAST_OK}",
  "firstFailedScenario": "${FIRST_FAIL}",
  "exitCode": ${FAIL},
  "verdict": $([ "${FAIL}" -eq 0 ] && echo '"emulator_pass_pending_review"' || echo '"emulator_blocked"')
}
EOF

exit "${FAIL}"
