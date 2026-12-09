# Preview vc25 — Lot 13C close-out

| | |
|---|---|
| versionCode | **25** |
| versionName | 0.0.8 |
| package | `com.anychess.preview` |
| SHA integrated | `eab7455` (`major-update/0.0.8` after PR #201) |
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-eab7455/AnyChess-Preview-0.0.8-vc25-eab7455.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-eab7455 |
| APK SHA-256 | `72267decb7d81b004e3d4b3d70e81f6fab780c8b826223cbda41737cb1c0f35b` |
| Size | 210 623 707 bytes (~201 MiB) |
| Cert SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| Schemes | **v2 + v3** (same Preview keystore as vc24 / vc22) |
| EAS | **Local** build (cloud Free Android quota exhausted for the month). Profile/`credentialsSource: remote` + keystore `iojq1fDJAw`. Image pin unchanged: `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57`. |
| ABI | `arm64-v8a` only (Stockfish + Vosk + SQLite native embedded; no Dev Client / Metro) |

## Compatibility

- In-place over **vc24** (versionCode 25 > 24, identical cert).
- ADB upgrade proof on this agent host: **not run** — host is x86_64; Preview APK is arm64-only. Pixel native recipe **not** declared without device trial.

## Lot 13C (included)

Tree soft-cap 6000 + LOD parent continuity + async layout; Lichess empty-200 Accept retry; Chess.com partial/server distinction; PersonalGameImport race/cancel/unmount guards.
