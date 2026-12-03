# AnyChess Preview 0.0.8 — versionCode 16

Intégration finale ouvertures 0.0.8 (#171, #173, #174, #175, #177).

Branche : `major-update/0.0.8`  
SHA build : `01974efdc3b6970714180542c7dadcbda1a65310`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-01974ef/AnyChess-Preview-0.0.8-vc16-01974ef.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-01974ef |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/620640c4-a70c-4e0d-a729-fa85d7182787 |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **16** (succède vc15 `d18f833`) |
| Taille | 199M (208 783 019 octets) |
| SHA-256 APK | `ec8f101feaa02eff816771c465aba27ee39751149d8747774d499cd9cf9d5d2f` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu

| PR | Sujet |
|----|-------|
| #171 | Indicateurs de maîtrise toujours visibles dans l’arbre |
| #173 | Audit et fiabilisation des statistiques |
| #174 | Dossiers + import PGN / soft-shards |
| #175 | Maîtrise pédagogique + refonte stats |
| #177 | Historique visuel, calendrier, finalisation UX |

JS + Stockfish + Vosk FR/EN embarqués ; autonome hors Metro.  
Installable par-dessus Preview vc15 (même certificat EAS).

## Validations locales (SHA `01974ef`)

- `npx tsc --noEmit` ✅
- `npm test` **2551** pass / 0 fail
- `check-preview-build.mjs --local` ✅
- aapt / apksigner / assets (bundle, vosk FR/EN, stockfish) ✅

## Checklist Pixel

Voir `docs/openings-0.0.8-preview-vc16-pixel-checklist.md`.
