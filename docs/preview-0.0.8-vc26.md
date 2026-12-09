# Preview vc26 — Lot 13C bis finalisation

| | |
|---|---|
| versionCode | **26** |
| versionName | 0.0.8 |
| package | `com.anychess.preview` |
| SHA integrated | `b150d68` (`major-update/0.0.8` after PR #202) |
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-b150d68/AnyChess-Preview-0.0.8-vc26-b150d68.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-b150d68 |
| APK SHA-256 | `f5b6833dc150194807acdb985aecb7f7b9a8e21176243d7f7c8738c0d5e16668` |
| Size | 210 450 618 bytes (~201 MiB) |
| Cert SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| Schemes | **v2 + v3** (same Preview keystore as vc25 / vc24) |
| EAS | **Local** build (cloud Free Android quota exhausted). Profile/`credentialsSource: remote` + keystore `iojq1fDJAw`. Image pin unchanged: `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57`. |
| ABI | `arm64-v8a` only (Stockfish + Vosk FR/EN + SQLite native embedded; no Dev Client / Metro) |

## Compatibility

- In-place over **vc25** (versionCode 26 > 25, identical cert).
- ADB upgrade proof on this agent host: **not run** — host is x86_64; Preview APK is arm64-only. Pixel native recipe **not** declared without device trial.

## Lot 13C bis (included)

Mono vs multi-line session stats isolation; `fileId:pathId` identity for stats/SRS; FinalLineCommentCard inline; import → À classer; analyze from course; tree soft-caps 450/120 + native world window ≤2048. Android tree crash **not** declared fixed without Pixel logcat.
