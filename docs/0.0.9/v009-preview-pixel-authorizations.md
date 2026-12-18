# Autorisations requises — compiler et tester la candidate Preview V0.0.9 sur Pixel

**Date :** 2026-12-18  
**Référence installée :** Preview distribuée vc30 ([identité](./v009-preview-vc30-reference.json))  
**Pixel :** appareil de Florian, package `com.anychess.preview` déjà en place.  
Aucune de ces actions n’est autorisée par le GO de qualification du 2026-12-18.

## Ce qui n’est pas requis

- Rejouer les qualifications Rehearsal A–J / Pixel H–J déjà acquises.
- Désinstaller `com.anychess.preview` (cela détruirait la bibliothèque réelle à conserver).
- Signer avec le certificat Rehearsal ou Storage Lab.
- Compiler Gradle dans Cursor (OOM historique ; chemin durable = GitHub Actions).

## Autorisations distinctes (chacune exige un GO Florian)

| # | Autorisation | Pourquoi | État actuel |
| --- | --- | --- | --- |
| 1 | Bump Preview `versionCode` **30 → 31** | Android refuse une mise à jour in-place si le code n’augmente pas. Les sources sont encore à 30. | Non fait (GO manquant) |
| 2 | `versionName` **0.0.8 → 0.0.9** | Identité produit V0.0.9. `app.json` et `verify-preview-apk.mjs` sont encore à 0.0.8. | Non fait |
| 3 | Mettre à jour les tests / gates qui pinent vc30 et 0.0.8 | `androidVariants`, `verify-preview-apk.mjs` (défaut 30), workflow `expected_version_code`. | Non fait |
| 4 | Rendre le SHA candidat **trusted** pour `preview-apk.yml` | Le workflow n’accepte que `main` ou `major-update/0.0.8`. HEAD `cursor/sqlite-lot1-atomicity-7282` n’est sur aucune des deux. | Bloquant compile |
| 5 | Secret GitHub `EXPO_TOKEN` (compte Expo `anychess`) déjà présent et valide | `eas build --local` + credentials remote. Ne jamais coller le token dans un chat. | À confirmer par Florian au moment du dispatch |
| 6 | Keystore EAS remote `iojq1fDJAw` | Seule clé dont le certificat SHA-256 est `83:CB:68:63:…:31:2C`. Obligatoire pour overlay vc30. | Historique, non exporté ici |
| 7 | `workflow_dispatch` **Preview APK** `mode=build`, `publish_release=false` | Compile + verify, sans GitHub Release. | Non déclenché |
| 8 | Télécharger l’artefact Actions (rétention 7 j) et vérifier package / vc31 / cert / SHA APK | Preuve `preview_compatible` avant Pixel. | Pas d’APK candidate |
| 9 | Installer **par-dessus** vc30 sur le Pixel (`adb install -r` ou installateur Android, sans uninstall) | Conservation des données. Même package + même cert + vc31. | Interdit sans GO distribution/test Pixel |
| 10 | Recette Pixel lecture seule d’abord | Ouvrir l’app, bibliothèque, prefs, ouvertures, score local, sync documents. Flags SQLite encore OFF. | Après 9 |
| 11 | GO **activation** `PREVIEW_LIBRARY_SQLITE_MIGRATE` | Aujourd’hui `false`. Même à `true`, le coordinateur exige encore `fixture.02c`. | Bloquant migration réelle |
| 12 | Lever / remplacer le sceau `fixture.02c` pour une bibliothèque Preview réelle | Sans cela, migrate → `synthetic_only`. Tamponner `fixture.02c` ferait `StartupBlocked('interrupted')` hors Rehearsal. | Code produit à changer **avant** migrate Pixel |
| 13 | GO `PREVIEW_LIBRARY_SQLITE_SYNC` | Paginated sync. Inutile tant que la bibliothèque n’est pas `sqlite_v1`. | OFF |
| 14 | GO application RPC production | Voir [library-sync-production-runbook.md](./library-sync-production-runbook.md). | Non appliqué |
| 15 | GO `publish_release=true` / distribution | Hors qualification interne Pixel. | Interdit |

## Compile — commande cible (après GO 1–7)

Workflow : `.github/workflows/preview-apk.yml` sur une révision de workflow déjà sur `main`.

- `mode` = `build`
- `git_ref` = SHA candidat **déjà** ancêtre de `main` ou `major-update/0.0.8`
- `expected_version_code` = `31` (après bump)
- `publish_release` = `false`
- `run_tests` = `true`

Le bot Cursor n’a en général pas le droit `workflow_dispatch`. Florian déclenche depuis GitHub (téléphone possible).

## Test Pixel — ordre minimal (après GO 9–10)

1. Noter versionCode installé **30**, package, et un export / backup personnel **avant** overlay.
2. Installer la candidate **sans** désinstaller.
3. Vérifier identité : `com.anychess.preview`, vc **31**, cert historique, SHA applicatif.
4. Vérifier conservation : mêmes parties, dossiers, préférences, ouvertures.
5. Ne basculer aucun flag SQLite pendant cette première recette.
6. Migration SQLite réelle : seulement après GO 11 **et** correctif 12, avec backup préalable et digests avant/après.

## Verdict

Les autorisations sont identifiées.  
**Aucune n’est accordée** par la présente passe. Compile et essai Pixel restent **NO GO**.
