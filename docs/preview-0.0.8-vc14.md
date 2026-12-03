# AnyChess Preview 0.0.8 — versionCode 14

Statistiques d’ouvertures unifiées (PR #166).

Branche : `major-update/0.0.8`  
SHA build : `164c7a34c5775457633d53cad0b22f14c3fc899c`  
SHA merge #166 : `fe3ed3bd82c8742f9e94704ca98493b452bed038`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-164c7a3/AnyChess-Preview-0.0.8-vc14-164c7a3.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-164c7a3 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/13f0f50c-43f5-4105-86a3-d1de56222d96 |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **14** (succède vc13 `30ef096`) |
| Taille | 199M (208 649 767+ octets) |
| SHA-256 APK | `6dba308c7c597e081fe35bcc092ec43f6011ec406c924f6c626db223460df7b4` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu

- PR #166 — Stats unifiées : une maîtrise, taux globaux, board/blind, filtres mode retirés.
- JS + Stockfish + Vosk FR/EN embarqués ; autonome hors Metro.

## Checklist Pixel (priorité)

Voir aussi `artifacts/mobile/docs/openings-unified-stats-pixel-checklist.md`.

1. Install in-place depuis vc13 — compte / PGN / prefs conservés  
2. Stats : plus de filtre Jouer/Récite/Réviser ; « Vue d’ensemble » non tronquée  
3. Maîtrise actuelle + performances période + « Avec ou sans échiquier »  
4. Progression : 3 courbes uniques / état compact si peu de données  
5. Réviser : activité oui, pas d’inflation artificielle des taux  
6. Mode avion : Jouer / Récite / Réviser / Stats / Arbre (Stockfish + Vosk)
