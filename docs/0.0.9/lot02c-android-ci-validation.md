# ANYCHESS — Validation Android automatisée avant vc5

**Date :** 2026-12-15  
**Branche :** `cursor/library-product-02c-252d` (PR #233, brouillon)  
**HEAD vérifié avant intervention :** `185a21e493a54658af92fe3383a8ac1fe6ffe39a`  
**SHA final vérifié (A/B verts) :** `3cd2165dfb364fd640c03e70a71523e9fa5d0e59`  
**Run Actions :** [49459219733](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/49459219733) — **success**  
**vc5 :** **non autorisée** — aucune publication à Florian.

## 1. Solution Android retenue

**GitHub Actions** sur `ubuntu-latest` avec :

- Activation KVM (`/dev/kvm` via règle udev ReactiveCircus)
- `reactivecircus/android-emulator-runner@v2`
- API **35** / `google_apis` / arch **`x86_64`**
- APK rehearsal **interne** compilée en **`x86_64`** (`ANYCHESS_ANDROID_ABI`)
- **Maestro** pour assertions UI (pas seulement « pas de crash »)

**Hors pod Cursor :** le pod n’a pas de KVM — confirmé.

**Pixel ARM64 :** non remplacé. La livraison Florian reste une APK `arm64-v8a` séparée, uniquement après accord.

### Stockfish / Vosk / Hermes / Expo SQLite

| Composant | Compatibilité CI x86_64 |
| --- | --- |
| Hermes + JS embarqué | Oui (release assemble) |
| Expo SQLite natif | Oui (chemin produit) |
| AsyncStorage natif | Oui |
| Vosk | AAR multi-ABI ; non critique pour A/B |
| Stockfish | **arm64-only** — moteur analyseur **limité** sur émulateur x86_64 |

## 2. Workflow GitHub Actions créé

Fichier : `.github/workflows/rehearsal-android-emulator.yml`  
Support : `artifacts/mobile/ci/android-rehearsal/` (Maestro, `run-emulator-recipe.sh`, `TRIGGER`, README)

### Déclenchement (sans toucher `main`)

| Mode | Statut |
| --- | --- |
| `workflow_dispatch` | Présent ; **403** pour le bot (`gh workflow run`). Invisible dans l’UI tant que le fichier n’est pas sur la branche par défaut. |
| `push` filtré | **Retenu** : branche PR + chemins `TRIGGER` / workflow / `ci/android-rehearsal/**` |
| Modifier `main` | **Interdit** |

Pour lancer : bumper `artifacts/mobile/ci/android-rehearsal/TRIGGER` et pousser.  
Workflows de distribution existants : **non modifiés**.

## 3. Résultats des exécutions réelles

| Exécution | Résultat |
| --- | --- |
| Pod Cursor | Impossible (pas de KVM) |
| `gh workflow run` | **403** |
| `49452154065` (`b8635fb`) | FAIL infra exports multi-ligne |
| `49454418158` (`f8cd077`) | FAIL Maestro ; B home OK |
| `49456620113` (`e97be01`) | A+B home OK ; FAIL console text tap |
| **`49459219733` (`3cd2165`)** | **PASS A + PASS B** (exit 0) |
| `49461727707` (`9d9a705`) | A+B PASS ; **FAIL C** : `parties-game-rehearsal-g0` hors écran (liste 99→0) — correctif ouvrir `g99` |
| `49464347227` (`012d707`) | **A PASS, C PASS** (bibliothèque → g99 → game-workspace) ; **FAIL B** flaky `device offline` après double stopApp |

### Preuve run 49459219733 (`docs/0.0.9/rehearsal-ci-3cd2165-evidence/`)

| Étape | Résultat |
| --- | --- |
| Build APK x86_64 | OK — sha256 `c82ee7ef226e047af9fd22505ac13004b3d6b657a3f5ffdd11997f682f33d6dd` |
| KVM + émulateur API 35 Pixel_6 | OK |
| Scénario A virgin | **PASS** (~55 s) — home + bandeau Recette + console deep link |
| Scénario B 2e démarrage | **PASS** (~42 s) — home + console ; génération affichée |
| Assertions console A | `sqlite_v1`, **100** parties, **2** dossiers, intégrité ok, barrière none |
| Assertions console B | idem + `rehearsal-generation-set` (génération **1**) |
| Stockage protégé / recovery | Absent (assertNotVisible) |
| Chronologie | `boot-timeline.ndjson` : install → A passed → B passed |

Captures : `scenario-a-home.png`, `scenario-a-console.png`, `scenario-b-home.png`, `scenario-b-console.png`.

**Interprétation :** le correctif `openPublishedStore` + boot rehearsal **atteint l’accueil produit** et la console montre le backend / bibliothèque synthétique sur émulateur x86_64. Ce n’est **pas** une validation Pixel ARM64.

**Ne pas assimiler les tests Node/AsyncLike à une validation Android.**

## 4. Défauts supplémentaires découverts

1. **Stockfish arm64-only** — analyseur moteur incomplet sur x86_64 CI.
2. APK release **non débuggable** → D (force-stop + empreintes `run-as`) et E (restore interrupt) **NOT_IMPLEMENTED**.
3. Token agent : lecture OK, **dispatch** Actions refusé.
4. Tap bandeau sous barre système flaky → contournement deep link `anychessstoragerehearsal://rehearsal`.

Aucun nouveau gate Lab/Node au-delà de `openPublishedStore` (corrigé `185a21e`).

## 5. Corrections réalisées (sans APK Florian)

- Autorisation rehearsal dans `openPublishedStore` + diagnostics techniques (préalable `185a21e`)
- `ANYCHESS_ANDROID_ABI` dans `build-android-apk.mjs`
- testIDs home / console / parcours ; `accessibilityLabel` bandeau
- Workflow KVM + Maestro A/B verts ; C défini (à activer) ; D/E `NOT_IMPLEMENTED`
- Tests AsyncLike mutations produit

## 6. Captures des véritables écrans

Artefacts run + copies : `docs/0.0.9/rehearsal-ci-3cd2165-evidence/`  
Store : `/cursor/stores/bc-ee8c893a-95d5-4369-ab66-69304582538d/media/rehearsal-ci-3cd2165/`

- Accueil produit avec bandeau rouge Recette (A et B)
- Console : Backend `sqlite_v1`, Parties 100, Dossiers 2, Génération 1, Status Prêt

## 7. Couverture des parcours produit

| Scénario | CI Maestro | AsyncLike Node | Natif Pixel |
| --- | --- | --- | --- |
| A virgin → home + banner + sqlite_v1 + 100/2 | **PASS** (`3cd2165`) | Partiel | Non |
| B 2e démarrage / génération | **PASS** | Oui | Non |
| C bibliothèque / dossiers / lecteur | **PASS partiel** (`012d707`, g99→workspace) | rename/move/annotate/delete | Non |
| D persistance force-stop | **NOT_IMPLEMENTED** | 2e boot partiel | Non |
| E backup / restore | **NOT_IMPLEMENTED** | Non | Non |
| Score / ouvertures UI | Non (UI) | Prefs only | Non |

## 8. Risques résiduels

- Émulateur **x86_64 ≠ Pixel ARM64** (ABI, perf, Stockfish).
- Scénarios **C partiel / D–E absents** → parcours produit et persistance native non entièrement prouvés automatiquement.
- Recette finale Pixel **toujours nécessaire** avant livraison.

## 9. Coût éventuel

Run vert observé ~**16–18 min** wall-clock pour A+B (build + émulateur).  
Estimatif A–E futurs : **~30–70 min** / run.  
**Aucune dépense supplémentaire** (pas de Firebase Test Lab, pas de runner larger).

## 10. SHA final vérifié

- Départ : `185a21e493a54658af92fe3383a8ac1fe6ffe39a`
- Tip A/B verts : **`3cd2165dfb364fd640c03e70a71523e9fa5d0e59`**

## 11. Verdict

**Encore bloqué avant livraison vc5** — mais la validation Android automatisée **fonctionne** hors pod.

Déjà démontré (émulateur x86_64 uniquement) :

1. Premier démarrage → accueil réel  
2. Bandeau rehearsal + console `sqlite_v1` / 100 / 2  
3. Deuxième démarrage réussi, génération 1  

Encore manquant avant de **demander** vc5 :

1. Scénario C (bibliothèque / lecteur / mutations UI) vert en CI  
2. Au minimum un plan clair pour D (persistance) — ou harnais dédié  
3. Distinction explicite x86_64 vs ARM64 ; recette Pixel Florian  
4. Accord explicite de Florian  

**Ne pas demander vc5 maintenant.**
