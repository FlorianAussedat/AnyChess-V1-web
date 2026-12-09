# AnyChess Preview 0.0.8 — versionCode 23

Intégration Lot 12D (#199) dans `major-update/0.0.8`, fiabilisation multiligne / sync / compteurs, et garde-fou `sessionSliceForLine` (pas de perfect inventé sur 2/10 plies).

Branche : `major-update/0.0.8`  
SHA build : `42b9ff1fe856e42f66923c2430c63030de20e768`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-42b9ff1/AnyChess-Preview-0.0.8-vc23-42b9ff1.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-42b9ff1 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/88eb4096-cb74-488d-8a5c-015793a05a60 |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **23** (succède vc22 `641df9f`) |
| Taille | 201M |
| SHA-256 APK | `df7063fa62f0c5fc1ab5645b67dd5ce9b9648c86a9bcb82ff3a98a13f9da4347` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu intégré

| Réf. | Sujet |
|------|--------|
| #199 (`20cffe7`) | Lot 12D ouvertures + pédagogie commune + V2 |
| `8f85cf2` | Fiabilisation : reconstruct multiligne, merge sync, compteurs, six suites |
| `aa309e2` | Garde-fou expected multiligne (2/10 ≠ perfect) |
| `42b9ff1` | Bump Preview versionCode 23 |

JS + Stockfish + Vosk FR/EN + `libexpo-sqlite.so` embarqués.  
Installable **par-dessus** Preview vc22 (même package / même certificat).

## Validations

- Typecheck mobile ✅
- `test:openings-lot12d` 13/13 (dont partial 2/10, balanced complete, variant switch, early SRS)
- aapt : `com.anychess.preview` / `0.0.8` / versionCode **23**
- apksigner : certificat identique à vc22
- Migration Supabase prod : **non appliquée**

## Recette Pixel

Checklist cumulative : `docs/openings-0.0.8-cumulative-android-recipe.md` (§ Lot 12D + fiabilisation).  
Recette native à effectuer sur Pixel 8 Pro.
