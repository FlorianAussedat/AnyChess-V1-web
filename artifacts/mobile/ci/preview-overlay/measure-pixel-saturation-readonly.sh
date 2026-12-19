#!/usr/bin/env bash
# Read-only Pixel saturation measurement. Run BEFORE any uninstall or reset.
# Does not write to the device, compact, vacuum, change journals, or delete data.
set -euo pipefail

PACKAGE="com.anychess.preview"
EVIDENCE_DIR="${EVIDENCE_DIR:?}"
mkdir -p "${EVIDENCE_DIR}"

if ! command -v adb >/dev/null; then
  echo "adb unavailable" | tee "${EVIDENCE_DIR}/blocked.txt"
  exit 2
fi
adb wait-for-device
adb shell dumpsys package "${PACKAGE}" | sed -n '1,80p' > "${EVIDENCE_DIR}/package.txt"
adb shell dumpsys package "${PACKAGE}" | awk -F= '/versionCode=/{print $2; exit}' | tr -d '\r' \
  > "${EVIDENCE_DIR}/versionCode.txt"

# Release Preview builds are often not debuggable. Record the outcome; do not escalate.
if adb exec-out run-as "${PACKAGE}" ls databases > "${EVIDENCE_DIR}/databases.txt" 2>"${EVIDENCE_DIR}/run-as.err"; then
  for name in RKStorage RKStorage-wal RKStorage-shm RKStorage-journal anychess_openings_v1.db anychess_openings_v1.db-wal; do
    adb exec-out run-as "${PACKAGE}" cat "databases/${name}" > "${EVIDENCE_DIR}/${name}" 2>/dev/null || true
  done
  adb exec-out run-as "${PACKAGE}" ls files > "${EVIDENCE_DIR}/files.txt" || true
else
  echo "run-as failed; private database copy unavailable without a debuggable build" \
    | tee "${EVIDENCE_DIR}/run-as-blocked.txt"
fi

python3 - "${EVIDENCE_DIR}" <<'PY'
import json, os, sqlite3, sys, pathlib
evidence = pathlib.Path(sys.argv[1])
report = {
  "readOnly": True,
  "cleanup": False,
  "package": "com.anychess.preview",
  "versionCode": evidence.joinpath("versionCode.txt").read_text().strip() if evidence.joinpath("versionCode.txt").exists() else None,
  "runAs": evidence.joinpath("databases.txt").exists(),
  "files": {},
}
for name in ["RKStorage", "RKStorage-wal", "RKStorage-shm", "RKStorage-journal", "anychess_openings_v1.db", "anychess_openings_v1.db-wal"]:
    path = evidence / name
    report["files"][name] = path.stat().st_size if path.exists() and path.stat().st_size > 0 else None
rk = evidence / "RKStorage"
if rk.exists() and rk.stat().st_size > 0:
    con = sqlite3.connect(f"file:{rk}?mode=ro", uri=True)
    cur = con.cursor()
    pragmas = {}
    for pragma in ["page_size", "page_count", "freelist_count", "max_page_count", "journal_mode"]:
        pragmas[pragma] = cur.execute(f"PRAGMA {pragma}").fetchone()[0]
    pragmas["quick_check"] = cur.execute("PRAGMA quick_check").fetchone()[0]
    row = cur.execute(
        "SELECT COUNT(*), SUM(length(CAST(key AS BLOB))), SUM(length(CAST(value AS BLOB))), MAX(length(CAST(value AS BLOB))) FROM catalystLocalStorage"
    ).fetchone()
    families = {}
    for key, size in cur.execute("SELECT key, length(CAST(value AS BLOB)) FROM catalystLocalStorage"):
        if key.startswith("anychess.storage.pool.v1.chunks."):
            family = "sharedBlocks"
        elif key.startswith("anychess.cloud.backup."):
            family = "internalBackups"
        elif key.startswith("anychess.cloud.workspace."):
            family = "workspaces"
        elif ".chunks." in key:
            family = "legacyChunks"
        else:
            family = "other"
        item = families.setdefault(family, {"count": 0, "bytes": 0})
        item["count"] += 1
        item["bytes"] += size or 0
    report["rkstorage"] = {
        "pragmas": pragmas,
        "rows": row[0],
        "keyBytes": row[1],
        "valueBytes": row[2],
        "largestValue": row[3],
        "families": families,
    }
    con.close()
evidence.joinpath("saturation-report.json").write_text(json.dumps(report, indent=2) + "\n")
print(json.dumps(report, indent=2))
PY
