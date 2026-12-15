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
  set +e
  maestro test "${FLOWS_DIR}/${file}" \
    --format junit \
    --output "${EVIDENCE_DIR}/maestro/${id}.xml" \
    --test-output-dir "${EVIDENCE_DIR}/maestro/${id}"
  code=$?
  set -e
  dump_evidence "scenario-${id}"
  if [ "${code}" -ne 0 ]; then
    write_timeline "scenario_${id}" "failed" "exit=${code}"
    echo "FAIL scenario ${id} exit=${code}" | tee -a "${EVIDENCE_DIR}/results.txt"
    return "${code}"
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
    *)
      echo "Unknown scenario ${id}" | tee -a "${EVIDENCE_DIR}/results.txt"
      FAIL=1
      FIRST_FAIL="${FIRST_FAIL:-${id}}"
      continue
      ;;
  esac
  # Settle adb between Maestro sessions (stop/launch races → "device offline").
  adb wait-for-device
  sleep 3
  # Pixel Launcher ANR dialogs block the accessibility tree (home visible underneath
  # but Maestro cannot see home-scroll). Soft-stop launchers; Maestro also taps Wait.
  adb shell am force-stop com.google.android.apps.nexuslauncher >/dev/null 2>&1 || true
  adb shell am force-stop com.android.launcher3 >/dev/null 2>&1 || true
  if ! run_flow "${id}" "${flow}"; then
    FAIL=1
    FIRST_FAIL="${FIRST_FAIL:-${id}}"
    # Recover adb before the next scenario when possible.
    adb wait-for-device || true
    adb shell am force-stop com.google.android.apps.nexuslauncher >/dev/null 2>&1 || true
    sleep 2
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
