# AnyChess Preview 0.0.8 — versionCode 17

SQLite native openings storage (#179) sur `major-update/0.0.8`.

Branche : `major-update/0.0.8`  
SHA build : `5c2ddc682db8fd112120b5e7231b1d9dec251e17`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-5c2ddc6/AnyChess-Preview-0.0.8-vc17-5c2ddc6.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-5c2ddc6 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/6aaffabe-10a8-488d-8bc2-31b3224663e9 |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **17** (succède vc16 `01974ef`) |
| Taille | 201M (209764408 octets) |
| SHA-256 APK | `086f58cf4a980b6d5d65511b3516606b79d054ded1d84582102403a355c022a6` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu

| PR | Sujet |
|----|-------|
| #179 | SQLite native corpus ouvertures + reset local v1→v2 |
| #178 (intégré) | Diagnostic cause `local_quota` + UX import |

JS + Stockfish + Vosk FR/EN + `libexpo-sqlite.so` embarqués ; autonome hors Metro.  
Installable par-dessus Preview vc16 (même certificat EAS).

## Validations locales (SHA `5c2ddc6`)

- `npm run typecheck` ✅
- `npm test` **2564** pass / 0 fail
- `check-preview-build.mjs --local` ✅
- aapt / apksigner / assets (bundle, vosk FR/EN, stockfish, expo-sqlite) ✅

## Attention recette Pixel

**SQLite natif reste à valider sur appareil** (Pixel 8 Pro).  
Au premier lancement après install par-dessus vc16 : reset local ouvertures/stats/mastery (accepté) ; données distantes intactes ; prefs / compte / Stockfish / Vosk conservés.
