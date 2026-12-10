# AnyChess Preview — compilation GitHub Actions

Infrastructure durable pour produire les APK Preview (`com.anychess.preview`) **sans** quota EAS Cloud Free, et **sans** Gradle dans Cursor/Codex.

Workflow : [`.github/workflows/preview-apk.yml`](../.github/workflows/preview-apk.yml)

## Architecture

| Choix | Détail |
| --- | --- |
| Moteur | `eas build --platform android --profile preview --local` |
| Toolchain | **SDK/NDK/CMake/build-tools installés sur le runner hôte** (JDK 17, platform 36, build-tools 36.0.0, NDK 27.1.12297006, CMake 3.22.1) |
| Limitation Expo | En `--local`, les champs `image` / `ndk` / `node` d’`eas.json` sont **ignorés** ([doc Expo](https://docs.expo.dev/build-reference/local-builds/)) |
| Signature | `credentialsSource: remote` → keystore historique EAS `iojq1fDJAw` |
| Déclenchement | manuel ; modes `build` et `publish-existing` |
| Permissions | build = `contents: read` ; publish = `contents: write` |
| Refs | commits déjà sur `main` ou `major-update/0.0.8` |
| Provenance | manifeste JSON à côté de l’APK (`appSha`, `workflowSha`, `versionCode`, digests, `githubRunId`) |

Le champ `android.image` dans `eas.json` reste utile pour un retour **EAS Cloud** ; il ne configure pas le build local.

## Créer `EXPO_TOKEN` depuis un téléphone

1. expo.dev → compte **anychess** → **Access tokens** → Create → copier une fois.
2. GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**.
3. Name `EXPO_TOKEN` → coller → Add → vider le presse-papiers.
4. Ne jamais coller le token dans un chat/issue.

## Déclencher une Preview (téléphone)

Prérequis : workflow sur **`main`** (#208) + secret.

1. Actions → **Preview APK** → Run workflow  
2. `mode` = **build**  
3. `git_ref` = `daa0c97cfacd62d0aa819051a493508f6021ffb2` (**obligatoire** — ne jamais laisser vide / ne pas prendre le tip `main`)  
4. `expected_version_code` = `28`  
5. `run_tests` = true  
6. `publish_release` = false (premier essai)  
7. Attendre ~60–120 min.

Toolchain hôte : `android-actions/setup-android` avec `accept-android-sdk-licenses` (pas `acceptLicense`) et **sans** le package obsolète `tools`.

### Publier sans recompiler

1. Noter run id + SHA-256 APK + artefact `AnyChess-Preview-0.0.8-vc28-<sha7>` (contient APK + `.provenance.json`).
2. Relancer : `mode=publish-existing`, `artifact_run_id`, `expected_apk_sha256`, `expected_version_code=28`.
3. Le job vérifie : succès du run source, workflow `preview-apk.yml`, manifeste, digests, `appSha` sur branche de confiance.
4. Release créée avec `--target <appSha>` (jamais le head du workflow).

## Récupérer l’APK

- Artefact Actions (rétention **7 jours**) : dossier avec APK + provenance.
- Release :  
  `…/releases/download/v0.0.8-preview-<sha7>/AnyChess-Preview-0.0.8-vc<VC>-<sha7>.apk`

## Secrets & environnement

| Élément | Règle |
| --- | --- |
| `EXPO_TOKEN` | seul secret ; jamais loggé |
| Keystore | EAS remote uniquement |
| `.env` | `EXPO_PUBLIC_*` tirés d’EAS `preview`, exportés dans le shell de build, puis scrubbés |
| `EAS_BUILD_GIT_COMMIT_HASH` | forcé au **SHA applicatif** compilé (`extra.gitSha`) |
| Cache | store pnpm uniquement |
| Disque | ne supprime **pas** `/usr/local/lib/android` |

Chemins vérifiés dans l’APK : `lib/arm64-v8a/libstockfish.so`, `lib/arm64-v8a/libvosk.so`, `assets/vosk/fr.model.zip`, `assets/vosk/en.model.zip`, bundle JS, SHA applicatif embarqué.

Certificat historique : `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C`

## Coût

Repo public → compute Linux standard **gratuit**. Artefacts 7 jours. Pas d’EAS Cloud ni larger runners sans accord.

## Diagnostic

- Secret / 401 Expo → recréer `EXPO_TOKEN`
- Toolchain → vérifier logs `Host Android toolchain verified`
- `git_ref` refusé → SHA hors `main` / `major-update/0.0.8`
- Provenance / `appSha` → ne pas publier
- Un seul build à la fois

## Retour EAS Cloud (temporaire)

```bash
cd artifacts/mobile
eas build --platform android --profile preview --non-interactive
```

(Là, l’image `eas.json` s’applique de nouveau.)

## PRs

- [#207](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/207) → `major-update/0.0.8`
- [#208](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/208) → `main`
