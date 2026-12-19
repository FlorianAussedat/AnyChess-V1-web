# Candidate Preview 0.0.9 vc32 — préparation

**Date :** 2026-12-19  
**PR sources :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236) + [#237](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/237)  
**Branche :** `cursor/preview-vc32-candidate-7282`

Aucune fusion. Aucune activation SQLite. Aucune publication. Production Supabase inchangée.

La vc31 installée (`0fe70aad`) a révélé trois défauts, corrigés dans #237. vc32 est la seule APK suivante : overlay de vc31, même certificat, flags SQLite toujours OFF / désarmés.

## Identité candidate (sources)

| Champ | Candidate vc32 | Preview installée |
| --- | --- | --- |
| Package | `com.anychess.preview` | identique |
| Certificat | `83:CB:68:63:…:31:2C` (EAS `iojq1fDJAw`) | identique |
| versionName | **0.0.9** | 0.0.9 |
| versionCode | **32** | 31 |
| Flags compile-time SQLite | OFF | OFF |
| Armement appareil | désarmé | désarmé |

Stable / Dev restent en 0.0.8. Overlay vc31 exige vc32 + même certificat. Ne pas désinstaller.

## Chemin de compilation

Workflow : `.github/workflows/preview-apk.yml`

CI 3/3 verte sur le SHA candidat `fc27c5164753a7a400afc77c6fd062385726efd5` :

- [Preview SQLite Upgrade Emulator 50418012345](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50418012345)
- [Rehearsal Android Emulator 50418012423](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50418012423)
- [Library Sync Isolated Supabase 50418012368](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50418012368)

`TRUSTED_BRANCHES` reste `main major-update/0.0.8`. SHA candidat listé dans `TRUSTED_SHAS` : `fc27c5164753a7a400afc77c6fd062385726efd5`.

Dispatch : workflow **Preview APK** depuis la révision qui contient ce `TRUSTED_SHAS` (pas `main`). Une seule APK.

- `mode` = `build`
- `git_ref` = `fc27c5164753a7a400afc77c6fd062385726efd5`
- `expected_version_code` = `32`
- `publish_release` = `false`
- `run_tests` = `true`

`git_ref` doit rester le SHA candidat CI-vert, pas le commit ultérieur qui n’ajoute que `TRUSTED_SHAS`. Overlay vc31 : même package, même certificat, versionCode 32. Ne pas désinstaller.

Cette VM ne compile pas Gradle (OOM historique). Le chemin durable reste GitHub Actions. `gh` en lecture seule : le dispatch appartient à Florian.

## Migrations Supabase manquantes

Sonde production lecture seule 2026-12-19 : [v009-production-rpc-readonly.json](./v009-production-rpc-readonly.json).  
Validation isolée locale : `bash scripts/preview-vc32-isolated-migrations.sh` — [v009-isolated-migrations-validation.json](./v009-isolated-migrations-validation.json).  
Procédure : [v009-supabase-missing-migrations-runbook.md](./v009-supabase-missing-migrations-runbook.md)

**NO GO** application production sans GO distinct.

## Activation après installation (sans nouvelle APK)

Les constantes `PREVIEW_LIBRARY_SQLITE_MIGRATE` / `SYNC` restent `false`. L’armement appareil `anychess.preview.sqlite.activation.v1` reste désarmé. La première recette Pixel vc32 reste **flags OFF / désarmée**. Aucune variable `EXPO_PUBLIC_*` ne l’arme.

## État compilation

CI verte sur `fc27c516`. `TRUSTED_SHAS` liste ce SHA. Aucune APK vc32 n’est compilée tant que le workflow Preview APK n’est pas dispatché. `publish_release` reste `false`.
