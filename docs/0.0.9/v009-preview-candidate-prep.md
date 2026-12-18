# Candidate Preview 0.0.9 vc31 — préparation (non compilée)

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`

Aucune fusion. Aucune compilation. Aucune activation des flags. Production Supabase inchangée.

## Identité candidate (sources)

| Champ | Candidate | Dernière Preview distribuée |
| --- | --- | --- |
| Package | `com.anychess.preview` | identique |
| Certificat | `83:CB:68:63:…:31:2C` (EAS `iojq1fDJAw`) | identique |
| versionName | **0.0.9** | 0.0.8 |
| versionCode | **31** | 30 |
| Flags SQLite | OFF | n/a |

Stable / Dev restent en 0.0.8. Overlay vc30 exige vc31 + même certificat.

## Chemin de compilation autorisé (non déclenché)

Workflow : `.github/workflows/preview-apk.yml`

- `mode=build`
- `expected_version_code=31`
- `publish_release=false`
- `git_ref` = SHA candidat **déjà** ancêtre de `main` ou `major-update/0.0.8`

HEAD de cette PR n’est sur aucune ref trusted. Compile = GO distinct.

## Migration réelle

Le chemin Preview migre une install sans `fixture.02c` et sans runtime Rehearsal, uniquement si `PREVIEW_LIBRARY_SQLITE_MIGRATE` est activé. Preuves Node : `previewRealMigrationVc30.test.ts`.

Après publication, les écrans, l’export PGN, les commentaires et le rechargement post-restore lisent le store publié (`getActiveGameLibraryStore`), pas le singleton KV historique.
