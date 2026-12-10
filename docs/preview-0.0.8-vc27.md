# Preview vc27 — Lot 13C bis import follow-up

| | |
|---|---|
| versionCode | **27** |
| versionName | 0.0.8 |
| package | `com.anychess.preview` |
| SHA integrated | `79100f4` (`major-update/0.0.8` after PR #204) |
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-79100f4/AnyChess-Preview-0.0.8-vc27-79100f4.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-79100f4 |
| APK SHA-256 | `f41a779cbf51cc8c113120ef8e0f9927c91fa4e77da17439a86178a968f203d2` |
| Size | 210 643 403 bytes (~201 MiB) |
| Cert SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| Schemes | **v2 + v3** (same Preview keystore as vc26 / vc25) |
| EAS | **Local** build (cloud Free Android quota exhausted). Profile/`credentialsSource: remote` + keystore `iojq1fDJAw`. Image pin unchanged: `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57`. |
| ABI | `arm64-v8a` only (Stockfish + Vosk FR/EN + SQLite native embedded; no Dev Client / Metro) |

## Compatibility

- In-place over **vc26** (versionCode 27 > 26, identical cert) — preserves local data.
- ADB upgrade proof on this agent host: **not run** — host is x86_64; Preview APK is arm64-only.
- **Importations Android non validées** sans recette Pixel réelle de Florian.

## Contenu (import)

Persist PGN vérifié (relecture froide) ; relecture partielle = échec `reread` ; diagnostic Preview copiable avec vrai `storageBackend` et étapes persist / reread / navigate. Ne touche pas aux 9 fonctionnalités déjà validées. Pas de 13C ter / score / Supabase.
