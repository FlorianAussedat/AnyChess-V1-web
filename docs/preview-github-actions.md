# AnyChess Preview — compilation GitHub Actions

Infrastructure durable pour produire les APK Preview 0.1.0 (`com.anychess.next.preview`) **sans** quota EAS Cloud Free, et **sans** Gradle dans Cursor/Codex.

Workflow : [`.github/workflows/preview-apk.yml`](../.github/workflows/preview-apk.yml)

Aucune compilation n’est lancée par le seul merge de documentation. Le workflow reste manuel, et une compilation exige une autorisation explicite.

## Architecture

| Choix | Détail |
| --- | --- |
| Identité | `com.anychess.next.preview`, scheme `anychessnextpreview`, version `0.1.0`, versionCode initial `1` |
| Moteur | `eas build --platform android --profile preview --local` |
| Toolchain | SDK/NDK/CMake/build-tools sur le runner hôte (JDK 17, platform 36, build-tools 36.0.0, NDK 27.1.12297006, CMake 3.22.1) |
| Signature | `credentialsSource: local` → keystore dédié `anychess-next-preview`. Le keystore EAS historique `iojq1fDJAw` n’est pas utilisé et n’est pas modifié. |
| Environnement | hors ligne : pas d’URL Supabase, pas de clé anon, pas d’URL de confirmation |
| Déclenchement | manuel ; modes `build` et `publish-existing` |
| Permissions | build = `contents: read` ; publish = `contents: write` |
| Refs | commits déjà sur une branche de confiance, ou SHA exact listé dans `TRUSTED_SHAS` ; `git_ref` obligatoire |
| Provenance | manifeste JSON (`appSha`, `workflowSha`, `versionCode`, digests, `githubRunId`) |
| Contrôles | package, version, certificat dédié, SHA Git embarqué, SHA-256 de l’APK |

Le certificat public attendu est `artifacts/mobile/signing/next-preview-release-cert.json`. Le certificat historique `83:CB:68:63:…:31:2C` est refusé.

## Secrets Preview 0.1.0

| Secret | Rôle |
| --- | --- |
| `EXPO_TOKEN` | jeton Expo, jamais loggé |
| `ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64` | keystore dédié, jamais commité |
| `ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD` | mot de passe du store |
| `ANYCHESS_NEXT_PREVIEW_KEY_ALIAS` | `anychess-next-preview` |
| `ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD` | mot de passe de la clé |

Les mots de passe et le keystore restent hors Git. Le dépôt ne contient que l’empreinte publique.

## Déclencher une Preview

Uniquement après autorisation :

1. Vérifier que le SHA applicatif est de confiance, ou l’ajouter à `TRUSTED_SHAS`.
2. Actions → **Preview APK** → Run workflow.
3. `mode` = `build`.
4. `git_ref` = SHA applicatif exact. Ne jamais laisser vide.
5. `expected_version_code` = `1` pour la première APK 0.1.0.
6. `publish_release` = false pour le premier essai.

Provenance : le SHA applicatif est transmis au worker EAS via `ci/preview-app-git-sha.txt` et `eas.json`. Le plugin écrit `assets/anychess-git-sha.txt`. Si la compile réussit mais le gate échoue, un artefact `*-DIAG-UNVERIFIED-*` est uploadé et ne doit pas être publié.

## Publier sans recompiler

1. Noter run id + SHA-256 APK + artefact `AnyChess-Preview-0.1.0-vc<VC>-<sha7>`.
2. Relancer `mode=publish-existing` avec `artifact_run_id`, `expected_apk_sha256`, `expected_version_code`, et le même `git_ref`.

## Protections conservées

- `git_ref` obligatoire et refus hors refs de confiance
- overlay des vérificateurs depuis la révision du workflow
- contrôle du certificat, du SHA Git et du SHA-256
- refus d’un tag ou d’un versionCode déjà publié
- publication ciblée sur `appSha`, jamais sur le head du workflow
- aucun secret journalisé
