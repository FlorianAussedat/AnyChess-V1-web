# Preview SQLite upgrade — GitHub emulator campaign

Internal CI only. Reuses the validated Rehearsal Android emulator pattern (`reactivecircus/android-emulator-runner`, KVM, x86_64).

## Upgrade kind classification

| Kind | Package | Certificate | Meaning |
| --- | --- | --- | --- |
| `preview_compatible` | `com.anychess.preview` | Preview release cert (`signing/preview-release-cert.json`) | True in-place upgrade compatible with distributed Preview |
| `simulation_rehearsal` | `com.anychess.storage.rehearsal` | Rehearsal release cert | Valid CI simulation; **not** Preview distribution |
| `unknown_or_untrusted` | other | other | Refuse |

This workflow builds and installs **Rehearsal** only → always classifies as `simulation_rehearsal`.

It reinstalls the **same** APK twice and rejects a `versionCode` change. That is not a Preview vc31 → vc32 overlay. A true Preview overlay uses `ci/preview-overlay/`.

## Explicit non-goals

- No Preview `versionCode` bump
- No APK distribution / GitHub Release publish
- No production Supabase
- No activation of `PREVIEW_LIBRARY_SQLITE_*` flags

## Trigger

Bump `TRIGGER` on `cursor/sqlite-lot1-atomicity-7282` and push (Cursor often cannot `workflow_dispatch`).
