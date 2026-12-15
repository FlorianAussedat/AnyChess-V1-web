# ANYCHESS — Validation Android automatisée avant vc5

**Date :** 2026-12-15  
**Branche :** `cursor/library-product-02c-252d` (PR #233, brouillon)  
**HEAD vérifié avant intervention :** `185a21e493a54658af92fe3383a8ac1fe6ffe39a`  
**SHA final de ce chantier :** voir tip après push (ce document + workflow).  
**vc5 :** **non autorisée** — aucune publication à Florian.

## 1. Solution Android retenue

**GitHub Actions** sur `ubuntu-latest` avec :

- Activation KVM (`/dev/kvm` via règle udev ReactiveCircus)
- `reactivecircus/android-emulator-runner@v2`
- API **35** / `google_apis` / arch **`x86_64`**
- APK rehearsal **interne** compilée en **`x86_64`** (`ANYCHESS_ANDROID_ABI`)
- **Maestro** pour assertions UI (pas seulement « pas de crash »)

**Hors pod Cursor :** le pod n’a pas de KVM ni d’image x86_64 accélérée — confirmé dans l’audit pré-vc5.

**Pixel ARM64 :** non remplacé. La livraison Florian reste une APK `arm64-v8a` séparée, uniquement après accord.

### Stockfish / Vosk / Hermes / Expo SQLite

| Composant | Compatibilité CI x86_64 |
| --- | --- |
| Hermes + JS embarqué | Oui (release assemble) |
| Expo SQLite natif | Oui (chemin produit) |
| AsyncStorage natif | Oui |
| Vosk | AAR multi-ABI attendu ; non critique pour A/B bibliothèque |
| Stockfish | **arm64-only** (`stockfish-android-manifest.json`) — moteur analyseur **limité** sur émulateur x86_64 |

## 2. Workflow GitHub Actions créé

Fichier : `.github/workflows/rehearsal-android-emulator.yml`  
Support : `artifacts/mobile/ci/android-rehearsal/` (Maestro, `run-emulator-recipe.sh`, `TRIGGER`, README)

### Déclenchement (sans toucher `main`)

| Mode | Statut |
| --- | --- |
| `workflow_dispatch` | Présent dans le YAML ; **non utilisable depuis ce bot** (`gh workflow run` → **HTTP 403** Resource not accessible by integration). Invisible dans l’UI Actions tant que le fichier n’est pas sur la branche par défaut. |
| `push` filtré | **Retenu** : branches `cursor/library-product-02c-252d` / `cursor/android-rehearsal-ci-*` + chemins `TRIGGER` / workflow / `ci/android-rehearsal/**` |
| Modifier `main` | **Interdit** (Florian) |

Pour lancer : bumper `artifacts/mobile/ci/android-rehearsal/TRIGGER` et pousser.

Workflows de distribution existants (`preview-apk.yml`, etc.) : **non modifiés**.

## 3. Résultats des exécutions réelles

| Exécution | Résultat |
| --- | --- |
| Pod Cursor (émulateur local) | Impossible (pas de KVM) — déjà documenté |
| `gh workflow run` depuis l’agent | **403** — pas d’accès dispatch |
| Run `49452154065` (`b8635fb`) | **Échec** infra : exports multi-ligne perdus (corrigé `f8cd077`) |
| Run `49454418158` (`f8cd077`) | **Échec Maestro** mais **preuve produit majeure** |
| Run `49456620113` (`e97be01`) | **A+B : home-scroll + bandeau OK** (captures home produit) ; FAIL uniquement à l’ouverture console (texte non trouvé) |
| Correctif console | `openLink anychessstoragerehearsal://rehearsal` + `accessibilityLabel` sur le bandeau |

### Preuve run 49454418158 (captures dans `docs/0.0.9/rehearsal-ci-f8cd077-evidence/`)

| Étape | Résultat |
| --- | --- |
| APK x86_64 build | OK (~10 min) |
| KVM + émulateur API 35 | OK |
| Scénario A | FAIL rapide : `launchApp clearState` → `device offline` (après `pm clear` adb) — capture = lanceur Android |
| Scénario B | **home-scroll OK**, **rehearsal-banner OK**, **pas Stockage protégé** — capture = **accueil produit réel** avec bandeau rouge Recette |
| Console après tap `rehearsal-banner` | FAIL — `rehearsal-console` non visible (tap id flaky sous barre système) |

**Interprétation :** le correctif `openPublishedStore` + boot rehearsal **atteint l’accueil produit sur émulateur x86_64**. Ce n’est plus un splash infini ni `unknown`. Il reste à stabiliser Maestro (virgin clear + navigation console) et à prouver 100 parties / sqlite_v1 dans l’UI.

**Ne pas assimiler les tests Node/AsyncLike à une validation Android.**

## 4. Défauts supplémentaires découverts

1. **Stockfish arm64-only** bloque une recette analyseur native complète sur émulateur x86_64 (pas un nouveau bug produit Pixel).
2. APK release **non débuggable** → scénarios D (force-stop + empreintes via `run-as`) et E (frontières restore) non instrumentables sans harnais dédié.
3. Token agent Cursor : **lecture** des runs OK, **dispatch** Actions **refusé**.

Aucun nouveau gate Lab/Node trouvé sur rename/move/delete/annotate au-delà de `openPublishedStore` (déjà corrigé en `185a21e`).

## 5. Corrections réalisées (sans APK Florian)

- `ANYCHESS_ANDROID_ABI` dans `build-android-apk.mjs` (défaut `arm64-v8a`)
- testIDs : `home-root`, console rehearsal (backend / games / folders / generation), boutons parcours
- Workflow + Maestro A/B (+ C partiel) ; D/E marqués `NOT_IMPLEMENTED`
- Tests AsyncLike mutations : rename, move, annotate, delete, prefs (`rehearsalProductPathMutations.test.ts`)

## 6. Captures des véritables écrans

Produites **uniquement** si le job GitHub Actions s’exécute (artefact `rehearsal-android-evidence-*`).  
Dans ce pod : **aucune** capture native.

## 7. Couverture des parcours produit

| Scénario | CI Maestro | AsyncLike Node | Natif Pixel |
| --- | --- | --- | --- |
| A virgin boot → home + banner + sqlite_v1 + 100/2 | Défini | Partiel (bootstrap) | Non (vc5 non autorisée) |
| B 2e démarrage / génération | Défini | Oui | Non |
| C bibliothèque / dossiers / ouverture partie | Partiel | rename/move/annotate/delete | Non |
| D persistance force-stop | NOT_IMPLEMENTED | 2e boot partiel | Non |
| E backup / restore | NOT_IMPLEMENTED | Non | Non |
| Score / ouvertures UI | Non | Prefs only | Non |

## 8. Risques résiduels

- Premier run GHA peut échouer (temps boot 100 parties, Maestro timeouts, Gradle/Vosk fetch).
- Émulateur x86_64 ≠ Pixel ARM64 (ABI translation / perf / Stockfish).
- Pushes du bot Cursor peuvent ne pas déclencher Actions selon la politique du dépôt.
- Scénarios D/E absents → persistance native et restore non prouvés automatiquement.

## 9. Coût éventuel

Estimatif **par run** (ordre de grandeur, minutes GitHub Actions standard) :

| Étape | Minutes (approx.) |
| --- | --- |
| Setup + deps | 3–8 |
| Prebuild + assembleRelease x86_64 | 15–40 |
| Emulator boot + Maestro A/B | 10–25 |
| **Total** | **~30–70 min** / run |

Pas de runner larger payant requis pour démarrer (`ubuntu-latest` + KVM).  
**Aucune dépense supplémentaire engagée** (pas de Firebase Test Lab, pas de compte facturé).

## 10. SHA final vérifié

- Départ : `185a21e493a54658af92fe3383a8ac1fe6ffe39a`
- Tip après ce chantier : consigner le SHA du commit « Android CI scaffold » sur la PR.

## 11. Verdict

**Encore bloqué avant livraison vc5.**

Raisons :

1. Validation Android automatisée **mise en place** (workflow + recettes) mais **exécution native réelle non encore démontrée** depuis cet environnement (403 dispatch ; run post-push à confirmer).
2. Scénarios D/E et analyseur Stockfish non couverts sur x86_64.
3. Recette Pixel ARM64 toujours obligatoire avant d’annoncer vc5 « fonctionnelle ».

**Ne pas demander vc5** tant qu’un run Actions n’a pas produit : home visible, bibliothèque 100 parties, 2e démarrage, artefact evidence, et qu’un humain a lu les captures/logcat.
