# AnyChess Preview — compilation GitHub Actions

Infrastructure durable pour produire les APK Preview (`com.anychess.preview`) **sans** quota EAS Cloud Free, et **sans** Gradle dans Cursor/Codex.

Workflow : [`.github/workflows/preview-apk.yml`](../.github/workflows/preview-apk.yml)

## Architecture

| Choix | Détail |
| --- | --- |
| Moteur | `eas build --platform android --profile preview --local` |
| Isolation | Sur Linux, EAS local Android tourne dans **Docker** avec l’image pinnée `ubuntu-26.04-jdk-17-ndk-r27b-sdk-57` (pas le SDK/NDK de l’hôte GHA) |
| Runner hôte | `ubuntu-latest` (repo public → 4 vCPU / 16 Go, gratuit) — Java/build-tools hôte **uniquement** pour vérifier l’APK |
| Signature | `credentialsSource: remote` → keystore historique EAS `iojq1fDJAw` |
| Déclenchement | manuel (`workflow_dispatch`) ; modes `build` et `publish-existing` |
| Permissions | build = `contents: read` ; publish = `contents: write` (+ `actions: read`) |
| Refs autorisées | commits déjà présents sur `main` ou `major-update/0.0.8` |

## Créer `EXPO_TOKEN` depuis un téléphone (une fois)

1. Ouvrir **expo.dev** dans le navigateur du téléphone → se connecter au compte **anychess**.
2. Menu compte → **Access tokens** (ou [lien direct](https://expo.dev/accounts/anychess/settings/access-tokens)).
3. **Create token** → nom du type `github-actions-preview` → créer.
4. **Copier le token une seule fois** (il ne sera plus réaffiché). Ne pas le coller dans un chat, une issue ou un SMS.
5. Ouvrir **github.com/FlorianAussedat/AnyChess-V1-web** (connecté Florian).
6. **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
7. Name : `EXPO_TOKEN` (exact). Value : coller le token → **Add secret**.
8. Effacer le presse-papiers du téléphone.

Sans ce secret, le workflow s’arrête immédiatement.

## Déclencher une Preview depuis un téléphone

Prérequis : workflow fusionné sur **`main`** (#208) + secret ci-dessus.

1. GitHub → **Actions** → **Preview APK** → **Run workflow**.
2. `mode` = **build**
3. `git_ref` = `daa0c97cfacd62d0aa819051a493508f6021ffb2` (ou `major-update/0.0.8` si tip = vc28)
4. `expected_version_code` = `28`
5. `publish_release` = **false** au premier essai
6. `run_tests` = true (les gates bloquants tournent même si false)
7. Lancer ; attendre **60–120 min** environ.

### Publier sans recompiler

Après un build vert :

1. Noter le **run id** et le **SHA-256** affiché dans les logs / outputs.
2. Relancer le workflow : `mode` = **publish-existing**
3. `artifact_run_id` = id du run de build
4. `expected_apk_sha256` = digest hex du fichier APK
5. `expected_version_code` = `28`
6. Le job republie seulement après re-vérification binaire + provenance ; refuse tag ou `vc28` déjà publiés.

## Récupérer l’APK

- **Artefact** (rétention **7 jours**) : Actions → run → Artifacts.
- **Release** :  
  `https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-<sha7>/AnyChess-Preview-0.0.8-vc<VC>-<sha7>.apk`  
  Lien direct utilisable depuis Chrome Android.

## Secrets & artefacts

| Élément | Règle |
| --- | --- |
| `EXPO_TOKEN` | seul secret requis ; jamais loggé |
| Keystore | reste sur EAS remote ; jamais dans le dépôt ni les artefacts |
| `.env` | tiré d’EAS `preview` pour les clés `EXPO_PUBLIC_*` ; scrubbé après build |
| Cache | store pnpm uniquement |
| Artefact | APK seul ; rétention 7 jours |

Empreinte publique (vc6→vc27) : `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C`  
Fichier : `artifacts/mobile/signing/preview-release-cert.json`.

Chemins natifs vérifiés dans l’APK :

- `lib/arm64-v8a/libstockfish.so`
- `lib/arm64-v8a/libvosk.so`
- `assets/vosk/fr.model.zip`
- `assets/vosk/en.model.zip`
- bundle JS embarqué

## Coût

| Élément | Estimation |
| --- | --- |
| Compute GHA (repo public) | **0 €** sur `ubuntu-latest` |
| Durée | 60–120 min / build |
| Stockage artefacts | rétention courte (7 j) ; purger si besoin |
| EAS Cloud / larger runners | **non utilisés** ; pas de dépense sans accord |

## Diagnostic

1. Secret manquant / 401 Expo → recréer `EXPO_TOKEN`.
2. `git_ref` refusé → le SHA n’est pas sur `main` / `major-update/0.0.8`.
3. `versionCode` source ≠ attendu → mauvais SHA.
4. Vérif certificat → **ne pas publier**.
5. Un seul build à la fois (`concurrency: anychess-preview-apk`).

Validation **statique** ≠ recette **Pixel**.

## Revenir à EAS Cloud (temporaire)

Quand le quota Free est rétabli (ou upgrade Expo **autorisé**) :

```bash
cd artifacts/mobile
# EXPO_TOKEN dans le shell local uniquement
eas build --platform android --profile preview --non-interactive
```

## PRs infra

- [#207](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/207) → `major-update/0.0.8`
- [#208](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/208) → `main` (enregistrement Actions)

Pas de fusion sans validation Florian.
