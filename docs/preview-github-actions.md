# AnyChess Preview — compilation GitHub Actions

Infrastructure durable pour produire les APK Preview (`com.anychess.preview`) **sans** quota EAS Cloud Free, et **sans** Gradle dans Cursor/Codex.

Workflow : [`.github/workflows/preview-apk.yml`](../.github/workflows/preview-apk.yml)

## Architecture

| Choix | Détail |
| --- | --- |
| Moteur | `eas build --platform android --profile preview --local` |
| Toolchain | **SDK/NDK/CMake/build-tools sur le runner hôte** (JDK 17, platform 36, build-tools 36.0.0, NDK 27.1.12297006, CMake 3.22.1) ; install **seulement si absent** |
| Limitation Expo | En `--local`, les champs `image` / `ndk` / `node` d’`eas.json` sont **ignorés** ([doc Expo](https://docs.expo.dev/build-reference/local-builds/)) |
| Signature | `credentialsSource: remote` → keystore historique EAS `iojq1fDJAw` |
| Déclenchement | manuel ; modes `build` et `publish-existing` |
| Permissions | build = `contents: read` ; publish = `contents: write` |
| Refs | commits déjà sur `main` ou `major-update/0.0.8`, ou SHA exact listé dans `TRUSTED_SHAS` ; `git_ref` **obligatoire** |
| Provenance | manifeste JSON à côté de l’APK (`appSha`, `workflowSha`, `versionCode`, digests, `githubRunId`) |
| Perf CI | cache pnpm + Gradle deps (`modules-2`, `jars-9`, `transforms-3`, wrapper) ; save après compile même si verify échoue ; **pas** de `build-cache-1` (évite `createExpoConfig` périmé) ; `org.gradle.caching=true` ; `workers.max=3` |
| Timings | résumé job : `gradle_cache_hit` + `eas_local_seconds` (comparer run froid vs chaud) |

Le champ `android.image` dans `eas.json` reste utile pour un retour **EAS Cloud** ; il ne configure pas le build local.

## Méthode Cursor (vc25–vc27) vs GHA

| Méthode | Statut | Notes |
| --- | --- | --- |
| **EAS Cloud** (`eas build` distant, profil `preview`) | Conservée comme **repli** | A produit vc25–vc27 avec le keystore remote. Bloquée quand le quota Free Android est saturé. |
| **Gradle / EAS local dans Cursor** | **À éviter** | OOM mémoire récurrent sur les agents Cursor ; non durable. |
| **GitHub Actions `eas --local`** | **Chemin durable** | Même profil `preview` + credentials remote ; verify + provenance + publish-existing. |

Ne pas réintroduire une compilation Gradle interactive dans Cursor pour livrer Preview.

## Créer `EXPO_TOKEN` depuis un téléphone

1. expo.dev → compte **anychess** → **Access tokens** → Create → copier une fois.
2. GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**.
3. Name `EXPO_TOKEN` → coller → Add → vider le presse-papiers.
4. Ne jamais coller le token dans un chat/issue.

## Déclencher une Preview (téléphone)

Prérequis : workflow sur **`main`** + secret.

1. Actions → **Preview APK** → Run workflow  
2. `mode` = **build**  
3. `git_ref` = tip `major-update/0.0.8` après le correctif provenance (plugin `withPreviewGitSha` + vérif `--expected-git-sha`) — **ne jamais laisser vide**  
4. `expected_version_code` = `28`  
5. `run_tests` = true  
6. `publish_release` = false (premier essai)  
7. Attendre ~15–40 min à chaud (cache deps Gradle), plus long à froid.

Toolchain hôte : `accept-android-sdk-licenses` (pas `acceptLicense`) ; **sans** package `tools` ; packages SDK/NDK installés seulement s’ils manquent.

Post-compile : scrub keystores dans une **étape séparée** (évite `find`+`pipefail` quand EAS a déjà supprimé le workdir — échec run `48681994611`).

Provenance : le SHA applicatif est transmis au **worker EAS** via `ci/preview-app-git-sha.txt` (fichier suivi, **non** gitignored — l’ancien `lib/app/ci-git-sha.txt` était exclu de l’archive) **et** `eas.json` `preview.env.ANYCHESS_PREVIEW_APP_GIT_SHA` / `EAS_BUILD_GIT_COMMIT_HASH`. Ne pas dépendre d’une mutation de `GITHUB_SHA` du shell GHA. Preflight archive + `eas-build-post-install` refusent un SHA résolu ≠ attendu avant Gradle. Le plugin écrit `assets/anychess-git-sha.txt` ; le gate lit cet asset. Si la compile réussit mais le gate échoue, un artefact `*-DIAG-UNVERIFIED-*` (rétention 3 j) est uploadé — **ne pas le publier**.

### Publier sans recompiler

1. Noter run id + SHA-256 APK + artefact `AnyChess-Preview-0.0.8-vc28-<sha7>` (contient APK + `.provenance.json`).
2. Relancer : `mode=publish-existing`, `artifact_run_id`, `expected_apk_sha256`, `expected_version_code=28`, `git_ref` = même SHA applicatif.
3. Le job vérifie : succès du run source, workflow `preview-apk.yml`, manifeste, digests, `appSha` sur branche de confiance.
4. Release créée avec `--target <appSha>` (jamais le head du workflow).

**Note** : un run qui échoue **après** « Build successful » mais **avant** upload (ex. `48681994611`) ne laisse **pas** d’artefact récupérable — il faut un nouveau `mode=build` réussi, puis `publish-existing`.

## Récupérer l’APK

- Artefact Actions (rétention **7 jours**) : dossier avec APK + provenance.
- Release :  
  `…/releases/download/v0.0.8-preview-<sha7>/AnyChess-Preview-0.0.8-vc<VC>-<sha7>.apk`

## Secrets & environnement

| Élément | Règle |
| --- | --- |
| `EXPO_TOKEN` | seul secret ; jamais loggé |
| Keystore | EAS remote uniquement ; scrub local best-effort après build |
| `.env` | `EXPO_PUBLIC_*` tirés d’EAS `preview`, exportés dans le shell de build, puis scrubbés |
| `ANYCHESS_PREVIEW_APP_GIT_SHA` / `EAS_BUILD_GIT_COMMIT_HASH` | injectés dans `eas.json` preview.env + fichier `ci/preview-app-git-sha.txt` (archive EAS) ; **pas** via `GITHUB_SHA` |
| Cache | pnpm + Gradle deps/wrapper (pas de build-cache Gradle) ; **jamais** secrets, `.env`, keystores, daemon |
| Disque | ne supprime **pas** `/usr/local/lib/android` |

Chemins vérifiés dans l’APK : `lib/arm64-v8a/libstockfish.so`, `lib/arm64-v8a/libvosk.so`, `assets/vosk/fr.model.zip`, `assets/vosk/en.model.zip`, bundle JS, SHA applicatif embarqué.

Certificat historique : `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C`

## Coût

Repo public → compute Linux standard **gratuit**. Artefacts 7 jours. Pas d’EAS Cloud ni larger runners sans accord.

## Diagnostic

- Secret / 401 Expo → recréer `EXPO_TOKEN`
- Toolchain → vérifier logs `Host Android toolchain verified` / `Present (skip download)`
- `git_ref` refusé → SHA hors `main` / `major-update/0.0.8`
- Post-build `find` / exit 1 après « Build successful » → scrub doit être une étape séparée (corrigé)
- Provenance / `appSha` → ne pas publier
- Un seul build à la fois

## Retour EAS Cloud (temporaire)

```bash
cd artifacts/mobile
eas build --platform android --profile preview --non-interactive
```

(Là, l’image `eas.json` s’applique de nouveau — utile si le quota Free Android est de nouveau disponible.)
