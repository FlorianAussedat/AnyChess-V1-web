# AnyChess Preview — compilation GitHub Actions

Infrastructure durable pour produire les APK Preview (`com.anychess.preview`) **sans** consommer le quota EAS Cloud Free, et **sans** lancer Gradle dans Cursor/Codex.

Workflow : [`.github/workflows/preview-apk.yml`](../.github/workflows/preview-apk.yml)

## Architecture retenue

| Choix | Détail |
| --- | --- |
| Moteur | `eas build --platform android --profile preview --local` |
| Runner | `ubuntu-latest` (public repo → **4 vCPU / 16 Go RAM, gratuit et illimité**) |
| Signature | `credentialsSource: remote` → keystore historique EAS `iojq1fDJAw` |
| Déclenchement | **manuel uniquement** (`workflow_dispatch`) |
| Pourquoi pas Gradle « nu » | Le profil Preview, les hooks Vosk, le garde de signature et l’injection EAS restent identiques aux APK historiques |
| Pourquoi pas EAS Cloud | Quota Free Android épuisé jusqu’au **2027-01-01** ; pas d’abonnement payant sans accord |

## Prérequis (une seule fois) — Florian

1. Compte Expo `anychess` avec le projet `@anychess/anychess` (`f42b44f4-73ce-4752-82d9-38d12f094d55`).
2. Secret GitHub Actions **`EXPO_TOKEN`** :
   - Expo → [Access tokens](https://expo.dev/accounts/anychess/settings/access-tokens) → créer un token
   - GitHub → repo → **Settings → Secrets and variables → Actions → New repository secret**
   - Nom exact : `EXPO_TOKEN`
   - Ne jamais coller la valeur dans une issue, un chat agent, ou un commit
3. Le workflow doit exister sur la branche par défaut **`main`**.
   - GitHub n’enregistre `workflow_dispatch` (onglet Actions + `gh workflow run`) que depuis `main`.
   - PR produit vers `major-update/0.0.8` : [#207](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/207)
   - PR d’enregistrement Actions vers `main` : [#208](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/208)
   - Après validation Florian : fusionner **#208** (puis #207 selon la ligne 0.0.8).

## Déclencher une Preview depuis un téléphone

1. Ouvrir github.com/FlorianAussedat/AnyChess-V1-web dans le navigateur.
2. **Actions** → workflow **Preview APK** → **Run workflow**.
3. Champs :
   - `git_ref` : laisser vide pour compiler la révision du workflow, ou coller une branche / un SHA (`major-update/0.0.8`, `daa0c97…`)
   - `expected_version_code` : `28` (ne pas dépasser sans changer le code source)
   - `publish_release` : cocher seulement après validation du binaire
   - `run_tests` : laisser coché sauf diagnostic
4. Lancer, attendre la fin (souvent **60–120 min** la première fois ; moins avec caches).

Via CLI (ordinateur) :

```bash
gh workflow run preview-apk.yml --ref <branche-contenant-le-workflow> \
  -f git_ref=daa0c97cfacd62d0aa819051a493508f6021ffb2 \
  -f expected_version_code=28 \
  -f publish_release=false \
  -f run_tests=true
```

## Récupérer l’APK

- **Artefact** du run : Actions → run → Artifacts → `AnyChess-Preview-0.0.8-vc<VC>-<sha>.apk` (rétention 30 jours).
- **Release** (si `publish_release=true`) :  
  `https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-<sha7>`  
  Téléchargement direct :  
  `…/releases/download/v0.0.8-preview-<sha7>/AnyChess-Preview-0.0.8-vc<VC>-<sha7>.apk`

## Secrets

| Secret | Obligatoire | Rôle |
| --- | --- | --- |
| `EXPO_TOKEN` | oui | Auth Expo, lecture env EAS `preview`, téléchargement du keystore distant pendant `--local` |

Le keystore Preview **ne doit pas** être copié dans GitHub Secrets tant que EAS remote fonctionne. Aucune nouvelle clé. Aucune régénération.

Empreinte publique attendue (vc6 → vc27) :

`83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C`

Fichier : `artifacts/mobile/signing/preview-release-cert.json` (empreinte seule).

## Minutes / coût

| Élément | Estimation |
| --- | --- |
| Repo | **public** → runners Linux standard **gratuits et illimités** |
| Durée typique | 60–120 min / build (SDK + Vosk + Stockfish + Gradle) |
| Builds / mois | Limités par le temps Florian, pas par un quota GitHub Actions Linux public |
| Coût EAS Cloud | **0** (build local sur le runner) |
| Larger runners / abonnements | **interdits** sans accord explicite |

Les artefacts comptent dans le stockage Actions (quota compte). Supprimer les vieux artefacts si besoin.

## Diagnostic d’échec

1. Ouvrir le run → job **Build Preview APK** → étape rouge.
2. Cas fréquents :
   - `Missing repository secret EXPO_TOKEN` → ajouter le secret (section Prérequis).
   - Échec `eas whoami` / 401 → token révoqué ou mauvais compte.
   - Échec `verify-preview-apk` certificat → **ne pas publier** ; le binaire n’est pas installable par-dessus les Preview existantes.
   - Échec `versionCode` → le SHA compilé n’a pas le versionCode demandé.
   - OOM Gradle → rare sur 16 Go ; relancer une fois ; ne pas basculer sur Cursor.
3. Concurrence : un seul build Preview à la fois (`concurrency: anychess-preview-apk`).
4. Releases : refus si le tag `v0.0.8-preview-<sha7>` existe déjà.

Validation **statique** (package, versionCode, ABI, Stockfish, Vosk, bundle, certificat) ≠ recette **Pixel**.

## Revenir temporairement à EAS Cloud

Quand le quota Free Android est rétabli (ou après upgrade Expo payant **autorisé**) :

```bash
cd artifacts/mobile
export EXPO_TOKEN=…   # local shell only
eas build --platform android --profile preview --non-interactive
```

Même profil, même keystore distant. Ne pas mélanger une nouvelle clé.

## Interdictions rappel

- Pas de Gradle dans Cursor.
- Pas d’abonnement Expo/GitHub payant sans accord.
- Pas de nouveau keystore Preview.
- Pas de publication si l’empreinte ≠ historique.
- Pas d’incrément versionCode au-delà de la valeur du code source livré.
