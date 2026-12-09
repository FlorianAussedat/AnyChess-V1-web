# Preview vc24 — install hardening

| | |
|---|---|
| versionCode | **24** |
| versionName | 0.0.8 |
| package | `com.anychess.preview` |
| SHA build | `4a0fe44` |
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-4a0fe44/AnyChess-Preview-0.0.8-vc24-4a0fe44.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-4a0fe44 |
| APK SHA-256 | `9e52437d0778d258f6a183e29a34eb84720ce5cb34b397fcfeedd30bf3f2837f` |
| Cert SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| Schemes | v2 + **v3** (same Preview keystore as vc22) |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/0fd7af40-64e3-45a4-baa8-6da79137123f |
| Image | `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57` (pinned) |

## Compatibility

- In-place over **vc22** without uninstall (versionCode 24 > 22, same cert).
- ADB on Android 16 emulator: `install vc22` → `install -r vc24` → **Success**, `versionCode=24`.
- Lot 12D retained. No pedagogy / graphics / Supabase changes.

## Audit of vc23

See `docs/preview-0.0.8-vc23-install-audit.md`. Published vc22/vc23 binaries were
PackageManager-compatible; ADB update succeeded. vc24 hardens signing (v3) and pins the EAS image.
