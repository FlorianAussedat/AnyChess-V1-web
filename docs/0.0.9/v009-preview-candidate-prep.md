# Candidate Preview 0.0.9 vc31 — préparation

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`

Aucune fusion. Aucune activation SQLite. Aucune publication. Production Supabase inchangée.

`f1cecefc` avait une CI verte, mais les flags restaient des constantes compilées à `false`. Une APK flags OFF issue de ce SHA ne pourrait pas migrer ensuite sans nouvelle compilation. La candidate compile donc un SHA qui embarque l’armement post-install, toujours désarmé.

## Identité candidate (sources)

| Champ | Candidate | Dernière Preview distribuée |
| --- | --- | --- |
| Package | `com.anychess.preview` | identique |
| Certificat | `83:CB:68:63:…:31:2C` (EAS `iojq1fDJAw`) | identique |
| versionName | **0.0.9** | 0.0.8 |
| versionCode | **31** | 30 |
| Flags compile-time | OFF | n/a |
| Armement appareil | désarmé | n/a |

Stable / Dev restent en 0.0.8. Overlay vc30 exige vc31 + même certificat.

## Activation après installation (sans nouvelle APK)

Les constantes `PREVIEW_LIBRARY_SQLITE_MIGRATE` / `SYNC` restent `false`.

Après un GO d’activation distinct :

1. Sauvegarde personnelle.
2. Paramètres → **Bibliothèque SQLite (Preview)** → armer la migration.
3. Fermer complètement l’application puis la rouvrir.
4. Au boot, le record local `anychess.preview.sqlite.activation.v1` est lu **avant** inspect / migrate.

Le record est Preview-only, hors sync cloud, exclu des sauvegardes personnelles. Aucune variable `EXPO_PUBLIC_*` ne l’arme. Preuves Node : `previewSqlitePostInstallActivation.test.ts`.

La première recette Pixel reste **flags OFF / désarmée**.

## Chemin de compilation

Workflow : `.github/workflows/preview-apk.yml`

- `mode=build`
- `expected_version_code=31`
- `publish_release=false`
- `git_ref` = SHA candidat

`TRUSTED_BRANCHES` reste `main major-update/0.0.8`.

Le run Preview APK [50396321753](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50396321753) a bien passé le contrôle `TRUSTED_SHAS` pour `aef63e81`, puis a échoué avant compile : EAS CLI 28.2.0 refuse les chaînes vides dans `eas.json` (`build.rehearsal.env.EXPO_PUBLIC_*`). L’isolation Rehearsal reste dans `.env.rehearsal` et `scripts/build-android-apk.mjs`. Les clés vides sont retirées du profil EAS. Le SHA de compile sera celui qui contient ce correctif, après CI verte et inscription dans `TRUSTED_SHAS`.

## Migration réelle

## Migration réelle

Le chemin Preview migre une install sans `fixture.02c` et sans runtime Rehearsal, uniquement si la migration est activée (override de test, ou armement appareil après redémarrage). Preuves Node : `previewRealMigrationVc30.test.ts`, `previewSqlitePostInstallActivation.test.ts`.

Après publication, les écrans, l’export PGN, les commentaires et le rechargement post-restore lisent le store publié (`getActiveGameLibraryStore`).
