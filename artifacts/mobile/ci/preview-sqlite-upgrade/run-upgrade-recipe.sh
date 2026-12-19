#!/usr/bin/env bash
# Rehearsal same-APK reinstall simulation. NOT a Preview vc31 → vc32 upgrade.
# This recipe reinstalls one identical APK and rejects a versionCode change.
# A true Preview overlay must use ci/preview-overlay/run-preview-overlay-recipe.sh
# with two distinct Preview APKs.
set -euo pipefail

PACKAGE="${REHEARSAL_PACKAGE:?}"
APK_PATH="${APK_PATH:?}"
GIT_SHA="${GIT_SHA:?}"
EVIDENCE_DIR="${EVIDENCE_DIR:?}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

mkdir -p "${EVIDENCE_DIR}/screenshots" "${EVIDENCE_DIR}/logcat"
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

wait_for_device() {
  adb wait-for-device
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

UPGRADE_CLASS_OUT="${EVIDENCE_DIR}/upgrade-class.json" \
  node --experimental-strip-types "${SCRIPT_DIR}/classify-upgrade-kind.mjs" "${APK_PATH}" \
  | tee "${EVIDENCE_DIR}/upgrade-class.stdout.json"

python3 - "${EVIDENCE_DIR}/upgrade-class.json" <<'PY'
import json, pathlib, sys
report = json.loads(pathlib.Path(sys.argv[1]).read_text())
if report.get("upgradeKind") == "preview_compatible":
    raise SystemExit("unexpected preview_compatible class for rehearsal CI APK")
if report.get("upgradeKind") != "simulation_rehearsal":
    raise SystemExit(f"unexpected upgradeKind={report.get('upgradeKind')}")
print("classified as simulation_rehearsal")
PY

cat > "${EVIDENCE_DIR}/run-meta.json" <<EOF
{
  "kind": "anychess.preview-sqlite-upgrade.android-ci.v1",
  "gitSha": "${GIT_SHA}",
  "package": "${PACKAGE}",
  "abi": "x86_64",
  "apkPath": "${APK_PATH}",
  "apkSha256": "$(sha256sum "${APK_PATH}" | awk '{print $1}')",
  "startedAtIso": "${STARTED_AT}",
  "upgradeClass": "simulation_rehearsal",
  "notPixelDelivery": true,
  "notDistributedPreviewUpgrade": true,
  "previewFlagsRemainOff": true
}
EOF

wait_for_device
write_timeline "install_baseline" "running" "adb install"
adb install -r "${APK_PATH}"
settle_adb
write_timeline "install_baseline" "ok" "installed"

# Cold start once so migrations / rehearsal store initialize.
write_timeline "cold_boot" "running" "monkey launch"
adb shell am force-stop "${PACKAGE}" || true
adb shell monkey -p "${PACKAGE}" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 20
settle_adb
PID1="$(adb shell pidof -s "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
write_timeline "cold_boot" "ok" "pid=${PID1}"

# Capture package identity after first boot.
adb shell dumpsys package "${PACKAGE}" | sed -n '1,80p' > "${EVIDENCE_DIR}/package-dumpsys-before.txt"
VERSION_BEFORE="$(adb shell dumpsys package "${PACKAGE}" | awk -F= '/versionCode=/{print $2; exit}' | tr -d '\r')"

# Simulate in-place upgrade: reinstall same package/signature (PackageInstaller -r).
write_timeline "upgrade_reinstall" "running" "adb install -r"
adb install -r "${APK_PATH}"
settle_adb
write_timeline "upgrade_reinstall" "ok" "reinstalled"

adb shell am force-stop "${PACKAGE}" || true
adb shell monkey -p "${PACKAGE}" -c android.intent.category.LAUNCHER 1 >/dev/null
sleep 20
settle_adb
PID2="$(adb shell pidof -s "${PACKAGE}" 2>/dev/null | tr -d '\r' || true)"
adb shell dumpsys package "${PACKAGE}" | sed -n '1,80p' > "${EVIDENCE_DIR}/package-dumpsys-after.txt"
VERSION_AFTER="$(adb shell dumpsys package "${PACKAGE}" | awk -F= '/versionCode=/{print $2; exit}' | tr -d '\r')"

adb logcat -d -t 400 > "${EVIDENCE_DIR}/logcat/upgrade.logcat.txt" || true

python3 - <<PY
import json, pathlib
evidence = pathlib.Path("${EVIDENCE_DIR}")
summary = {
  "ok": True,
  "upgradeKind": "simulation_rehearsal",
  "package": "${PACKAGE}",
  "pidBefore": "${PID1}",
  "pidAfter": "${PID2}",
  "versionCodeBefore": "${VERSION_BEFORE}",
  "versionCodeAfter": "${VERSION_AFTER}",
  "gitSha": "${GIT_SHA}",
  "previewCompatible": False,
  "distributedPreviewUpgrade": False,
  "note": "In-place -r succeeded under Rehearsal certificate. Not a Preview-distributed upgrade.",
}
evidence.joinpath("summary.json").write_text(json.dumps(summary, indent=2) + "\n")
print(json.dumps(summary))
if not summary["pidAfter"]:
    raise SystemExit("app not running after upgrade reinstall")
if summary["versionCodeBefore"] and summary["versionCodeAfter"] and summary["versionCodeBefore"] != summary["versionCodeAfter"]:
    raise SystemExit("versionCode changed unexpectedly during same-APK reinstall simulation")
PY

write_timeline "complete" "ok" "simulation_rehearsal"
echo "preview-sqlite-upgrade-recipe: OK (simulation_rehearsal; not a Preview vc31→vc32 overlay)"
