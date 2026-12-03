# AnyChess Preview 0.0.8 — versionCode 13

Livraison recette Pixel (arbre interactif + tableau de bord stats).

Branche : `major-update/0.0.8`  
SHA APK : `30ef09644eff6dc314a89d64eb78fd221bbfbbef`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-30ef096/AnyChess-Preview-0.0.8-vc13-30ef096.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-30ef096 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/c1836407-995d-41e7-9f1a-bc04010d6e82 |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **13** (succède au vc12 `be866fe`) |
| Taille | 199M (208 649 767 octets) |
| SHA-256 APK | `2336f72b47b62ee349ca6ebd81eadc19c22f8e51fb7a234654d2d403b6ffb8b7` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Modifications

- PR #164 — Arbre interactif (Codex) : sync, dépliage auto, zoom/cadrage, graphique/liste, plein écran, filtres, maîtrise facultative.
- PR #165 — Stats dashboard : filtres stables/repliables, sections séparées, refresh sans obsolescence.

## Embarqué

- Bundle JS (`assets/index.android.bundle`)
- Stockfish (`lib/arm64-v8a/libstockfish.so`)
- Vosk FR + EN (`assets/vosk/fr.model.zip`, `en.model.zip`)

Pas de Metro. Pas de téléchargement obligatoire des modèles.
Mise à jour in-place depuis vc12 sans perte de compte ni de données.
