#!/usr/bin/env bash
# True Preview overlay: two distinct APKs, preserved install, content identifiers.
# Refuses identical APKs. Does not uninstall. Does not compile a new APK.
# CONTENT_IDS_BEFORE / CONTENT_IDS_AFTER must be JSON arrays of document ids.
set -euo pipefail

FROM_APK="${FROM_APK:?}"
TO_APK="${TO_APK:?}"
PACKAGE="com.anychess.preview"
EVIDENCE_DIR="${EVIDENCE_DIR:?}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
CONTENT_IDS_BEFORE="${CONTENT_IDS_BEFORE:-}"
CONTENT_IDS_AFTER="${CONTENT_IDS_AFTER:-}"

mkdir -p "${EVIDENCE_DIR}"

node "${SCRIPT_DIR}/qualify-preview-overlay.mjs" \
  --from "${FROM_APK}" --to "${TO_APK}" \
  --from-vc 31 --to-vc 32 \
  --cert "83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C" \
  | tee "${EVIDENCE_DIR}/overlay-gate.json"

if [[ -z "${CONTENT_IDS_BEFORE}" || -z "${CONTENT_IDS_AFTER}" ]]; then
  echo "CONTENT_IDS_BEFORE and CONTENT_IDS_AFTER are required; counters alone are not integrity." >&2
  exit 1
fi

adb wait-for-device
adb install -r "${FROM_APK}"
adb shell dumpsys package "${PACKAGE}" | awk -F= '/versionCode=/{print $2; exit}' | tr -d '\r' \
  > "${EVIDENCE_DIR}/version-before.txt"
test "$(cat "${EVIDENCE_DIR}/version-before.txt")" = "31"

# Optional private-file snapshot. Release Preview builds are often not debuggable.
adb exec-out run-as "${PACKAGE}" ls files > "${EVIDENCE_DIR}/files-before.txt" || true

adb install -r "${TO_APK}"
adb shell dumpsys package "${PACKAGE}" | awk -F= '/versionCode=/{print $2; exit}' | tr -d '\r' \
  > "${EVIDENCE_DIR}/version-after.txt"
test "$(cat "${EVIDENCE_DIR}/version-after.txt")" = "32"

adb exec-out run-as "${PACKAGE}" ls files > "${EVIDENCE_DIR}/files-after.txt" || true

python3 - "${EVIDENCE_DIR}" <<'PY'
import json, os, pathlib, sys
evidence = pathlib.Path(sys.argv[1])
before = json.loads(os.environ["CONTENT_IDS_BEFORE"])
after = json.loads(os.environ["CONTENT_IDS_AFTER"])
if not isinstance(before, list) or not isinstance(after, list):
    raise SystemExit("content identifiers must be JSON arrays")
summary = {
  "ok": before == after,
  "package": "com.anychess.preview",
  "versionCodeBefore": evidence.joinpath("version-before.txt").read_text().strip(),
  "versionCodeAfter": evidence.joinpath("version-after.txt").read_text().strip(),
  "sameApk": False,
  "uninstall": False,
  "contentIdsBefore": before,
  "contentIdsAfter": after,
  "contentMatch": before == after,
  "note": "Counters alone are not integrity. Identifiers must match.",
}
evidence.joinpath("summary.json").write_text(json.dumps(summary, indent=2) + "\n")
print(json.dumps(summary))
if summary["versionCodeBefore"] != "31" or summary["versionCodeAfter"] != "32":
    raise SystemExit("overlay did not transition vc31 to vc32")
if not summary["contentMatch"]:
    raise SystemExit("document identifiers changed across overlay")
PY
