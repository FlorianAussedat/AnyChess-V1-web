# AnyChess Preview — compilation GitHub Actions

Infrastructure durable pour produire les APK Preview 0.1.0 (`com.anychess.next.preview`) **sans** quota EAS Cloud Free, et **sans** Gradle dans Cursor/Codex.

Workflow : [`.github/workflows/preview-apk.yml`](../.github/workflows/preview-apk.yml)

Aucune compilation n’est lancée par le seul merge de documentation. Le workflow reste manuel, et une compilation exige une autorisation explicite.

## Architecture

| Choix | Détail |
| --- | --- |
| Identité | `com.anychess.next.preview`, scheme `anychessnextpreview`, slug Expo `anychess`, version `0.1.0`, versionCode initial `1` |
| Moteur | `eas build --platform android --profile preview --local` |
| Toolchain | SDK/NDK/CMake/build-tools sur le runner hôte (JDK 17, platform 36, build-tools 36.0.0, NDK 27.1.12297006, CMake 3.22.1) |
| Signature | `credentialsSource: local`. EAS CLI 28.2.0 lit `credentials.json` et injecte le keystore dédié `anychess-next-preview` dans le worker. Le plugin Gradle vérifie seulement le certificat. Le keystore EAS historique `iojq1fDJAw` n’est pas utilisé et n’est pas modifié. |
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

Uniquement après autorisation explicite de compilation :

1. Choisir le SHA applicatif exact à compiler. Ne pas utiliser le tip d’une branche de fonctionnalité.
2. Si ce SHA n’est pas déjà un ancêtre de `main` ou `major-update/0.0.8`, l’ajouter seul dans `TRUSTED_SHAS` du workflow, sur la révision qui exécute le workflow. Ne pas y mettre un nom de branche.
3. Vérifier que les secrets `EXPO_TOKEN` et `ANYCHESS_NEXT_PREVIEW_*` existent. Ne jamais coller leur valeur.
4. Vérifier la correspondance Expo : Preview doit rester sur le projet `@anychess/anychess`, slug `anychess`, projectId `f42b44f4-73ce-4752-82d9-38d12f094d55`. Un écart bloque la compilation. Aucun projet distant n’est modifié par le workflow. Dev reste sur Metro et n’exige pas de projet Expo.
5. Actions → **Preview APK** → Run workflow.
6. `mode` = `build`.
7. `git_ref` = SHA applicatif exact. Ne jamais laisser vide.
8. `expected_version_code` = `1` pour la première APK 0.1.0.
9. `publish_release` = false pour le premier essai.

Tant que la compilation n’est pas autorisée, le SHA courant n’est pas ajouté à `TRUSTED_SHAS`.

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
