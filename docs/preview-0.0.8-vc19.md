# AnyChess Preview 0.0.8 — versionCode 19

Fiabilisation finale + tableau de bord pédagogique des statistiques d’ouvertures (#183) sur `major-update/0.0.8`.

Branche : `major-update/0.0.8`  
SHA build : `b83c42cade42513d1cd13c3b441a9cf1639c9083`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-b83c42c/AnyChess-Preview-0.0.8-vc19-b83c42c.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-b83c42c |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/80ab1ad8-1e89-4284-8ae7-86e4c5bf743b |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **19** (succède vc18 `7df3707`) |
| Taille | 201M |
| SHA-256 APK | `aa792baef93198216fce595d5249833b3a71e96b349fdab8212d665ce4ad4092` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu intégré

| PR | Sujet |
|----|--------|
| #183 | Contrat 1er essai unifié, graphiques lisibles, interruptions grises, UX dashboard |
| #180 (déjà vc18) | Fiabilisation collecte / taux unifiés |
| #181 (déjà vc18) | Compagnon pédagogique : 4 résultats, historique, détail, ressenti |
| #179 (déjà vc17) | SQLite natif + diagnostics import |

JS + Stockfish + Vosk FR/EN + `libexpo-sqlite.so` embarqués ; autonome hors Metro.  
Installable **par-dessus** Preview vc18 (même certificat EAS).

## Validations (SHA `b83c42c`)

- Merge #183 : `93184e0` (CLEAN, sans conflit)
- `npm run typecheck` ✅ (sur contenu #183)
- `npm test` **2587** pass / 0 fail (avant bump vc19)
- `previewVariant` vc19 ✅
- `check-preview-build.mjs --local --require-eas` ✅
- aapt : `com.anychess.preview` / `0.0.8` / versionCode **19**
- apksigner : certificat Preview attendu ✅
- assets : `index.android.bundle`, `vosk/fr.model.zip`, `vosk/en.model.zip`, Stockfish, expo-sqlite ✅
- Téléchargement release GitHub ✅

## CI GitHub

Aucun workflow Actions exécutable dans le dépôt. Suites Cursor/Netlify/Expo restées « queued » sans check runs. Vérification = suite locale + contrôles APK.

## Recette Pixel

**Non effectuée dans cette livraison.** Checklist : `docs/openings-stats-visual-dashboard-pixel-checklist-0.0.8.md`
