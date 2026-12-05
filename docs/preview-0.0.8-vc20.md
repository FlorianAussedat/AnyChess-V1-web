# AnyChess Preview 0.0.8 — versionCode 20

Refonte stats d’ouvertures (#184) + correctif NaN « Coups révélés » sur `major-update/0.0.8`.

Branche : `major-update/0.0.8`  
SHA build : `796bb29cfb15cd0c1b65a902b096e9b7adacd658`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-796bb29/AnyChess-Preview-0.0.8-vc20-796bb29.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-796bb29 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/ff50cdf8-5c97-4200-a50a-89d02d52503d |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **20** (succède vc19 `b83c42c`) |
| Taille | 201M |
| SHA-256 APK | `25725035325b914c65dc1c1a4285ae8acb374e4840b3c635a5fc28b6ce011474` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu intégré

| PR / commit | Sujet |
|-------------|--------|
| #184 (`cab31ee`) | Refonte tableau de bord stats + finalisation Codex |
| `82aff21` | Correctif NaN Coups révélés (0 confirmé / — indisponible) |
| #183 (déjà vc19) | Fiabilisation contrat 1er essai / graphiques |

JS + Stockfish + Vosk FR/EN + `libexpo-sqlite.so` embarqués.  
Installable **par-dessus** Preview vc19 (même certificat).

## Validations

- Typecheck ✅
- Suite mobile **2596** pass / 0 fail (SHA contenu #184 + NaN)
- Captures Chromium détail/ressenti sans NaN
- aapt / apksigner / assets ✅

## Recette Pixel

**Non effectuée ici.** Checklist : `docs/openings-stats-vc20.md` § Recette Pixel 8 Pro.
