# AnyChess Preview 0.0.8 — versionCode 21

Finalisation PR #185 (pédagogie ouvertures + UX Codex + ancrage cours / reprise).

Branche : `major-update/0.0.8`  
SHA build : `51c703b81708235f663ef8dd138df2b5fe8704e3`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-51c703b/AnyChess-Preview-0.0.8-vc21-51c703b.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-51c703b |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/527f0e89-e08b-4743-8fc0-4aeac67e511a |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **21** (succède vc20 `796bb29`) |
| Taille | 201M |
| SHA-256 APK | `78fc9bb03f007b70bf505401bbb20d5a506fea8fa90634af0b40e10a2b01254d` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu intégré

| PR / commit | Sujet |
|-------------|--------|
| #185 (`51c703b`) | Assistance, sessions libres, sélection family-balanced, UX Codex, ancrage PGN, reprise after cours |
| `d67157b` | Seek ply + parked resume + fonds Éclipse stack |
| `d710640` | Bump Preview versionCode 21 |

JS + Stockfish + Vosk FR/EN + `libexpo-sqlite.so` embarqués.  
Installable **par-dessus** Preview vc20 (même certificat).

## Validations

- Typecheck mobile ✅
- Tests ciblés (ancrage / reprise / assistance / PR05 / SQLite) ✅
- Suite mobile élargie : **2617** pass / **3** fail au premier passage ; 2 contrats de source alignés ensuite (`balancedTraining`, `openingMastery`) ; 1 échec intermittent préexistant (`openingFolderTree` — égalité RNG)
- aapt : `com.anychess.preview` / `0.0.8` / versionCode `21`
- apksigner : certificat identique à vc20
- assets : `index.android.bundle`, Stockfish, Vosk FR/EN, SQLite

## Recette Pixel

**Non effectuée ici.** Checklist : `docs/openings-0.0.8-preview-vc21-pixel-checklist.md`.
