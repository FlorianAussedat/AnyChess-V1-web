# Preview overlay vc31 → vc32

This gate qualifies a **true** Preview overlay. It is not the Rehearsal same-APK recipe in `ci/preview-sqlite-upgrade/`.

## Required artifacts

- Two distinct APKs
- Package `com.anychess.preview`
- Historical Preview certificate
- `versionCode` 31 then 32
- Installation preserved (`adb install -r`, no uninstall)
- Document identifier comparison, not counters alone

`qualify-preview-overlay.mjs` fails if the two APK binaries or versionCodes are identical.

## Emulator execution

This agent VM has no `/dev/kvm`, no emulator image, and no ADB device. The overlay recipe therefore cannot be executed here. Identity of the historical vc31 and vc32 Preview APKs **can** be checked offline with `qualify-preview-overlay.mjs`.

Do not treat a green Rehearsal reinstall as a Preview vc31 → vc32 qualification.

## Non-goals

- No vc33 compile
- No SQLite activation
- No quota increase
- No automatic purge
