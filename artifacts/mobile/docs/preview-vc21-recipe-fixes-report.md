# Preview vc21 — rapport de corrections Pixel (recette)

**Branche :** `cursor/openings-vc21-recipe-fixes-4ccb`  
**Base :** `major-update/0.0.8`  
**Périmètre :** retours de recette Preview vc21 (Pixel 8 Pro) — pas de merge / APK avant validation de ce rapport.

## Causes racines & correctifs

| # | Sujet | Cause racine | Correctif |
|---|--------|--------------|-----------|
| 1 | Terminologie répertoire | Libellés « Ouvertures » pour le module entier | i18n FR/EN : module → « Répertoire d’ouvertures » / « Openings repertoire », révision → « Réviser mon répertoire », stats → « Progression du répertoire ». Routes / SQLite / ids inchangés. |
| 2 | Chronomètre classique | Les deux camps étaient chronométrés ; le temps SF pouvait tourner pendant la réflexion moteur | UI : horloge SF masquée. Moteur : `afterHumanMovePause` + `pause` pendant la recherche SF + `resumeHuman` après le coup SF. Blancs/Noirs couverts (début Noir = pause immédiate). |
| 3 | Lire / Réduire commentaire | Sur Pixel, `numberOfLines` + toggle sans `maxHeight` : le libellé changeait sans reclamper la hauteur | `AssistComment` mesure la hauteur pleine, clamp `maxHeight` + `overflow: hidden` à 3 lignes, retire le clamp à l’expansion. |
| 4 | Navigation ligne révélée | Notation restante non interactive | Réutilisation de `GameReaderMoveList` (seek display-only). Coup attendu souligné via `expectedPly` indépendamment du curseur. Aucune mutation répertoire / stats. Récite reste aveugle tant que l’échiquier n’est pas demandé. |
| 5 | Perf module | `buildRepertoire` / `trainingPaths` reparsés à chaque hub / stats / pédagogie | Cache LRU `trainingPathsCache` (64 entrées), invalidation à la mutation PGN, yields `await Promise.resolve()` dans `buildOpeningStatsDashboard` pour laisser peindre le shell. |
| 6 | Safe areas Android | Insets 0 / sous-estimés en edge-to-edge | `useAppSafeInsets` : `top = max(inset, StatusBar.currentHeight)`, `bottom = max(inset, 16)` + extras Android. Scaffold / écrans openings consomment déjà `contentTop` / `contentBottom`. |
| 7 | Position à la révélation | Flèche du coup attendu sur la position *après* l’erreur | `assistBoardFen` = FEN théorique (undo de la déviation). `continueVsEngine` efface l’override pour explorer depuis la déviation réelle. Stats d’erreur conservées. |

Graphisme Codex / thème Éclipse préservés — pas de refonte visuelle.

## Mesures perf (avant / après)

Bench unitaire (`trainingPathsPerfBench`, 200 parties synthétiques) :

| Opération | Ordre de grandeur |
|-----------|-------------------|
| Cold `cachedTrainingPathsForPgn` (1er parse) | ≈ parse `buildRepertoire` |
| Warm cache (moy. 20 lectures) | ≪ rebuild (assert ≥ 5× plus rapide, ou < 2 ms) |
| Rebuild `buildRepertoire` ×3 | référence « avant » (pas de cache) |

Sur un vrai répertoire ≥ 1000 lignes, le gain attendu porte surtout sur **navigation hub → révision / stats / learn** (plus de reparse PGN systématique) et sur le **premier paint** stats (yield avant agrégation lourde). La fraîcheur post-entraînement reste assurée : `reload` stats à focus + invalidation cache à chaque mutation PGN / clear repertoire.

## Tests

- `npm run typecheck` — OK  
- Suites ciblées OK : `humanOnlyClock`, `clockEngine`, `trainingPathsCache`, `trainingPathsPerfBench`, `vc21RecipeFixes`, `openingTrainingTheory`, `assistanceAndNav`, `openingReviewUx`, `balancedTraining`, `openingsHubLoadPerf`, `parkedResume`, `i18nCoverage`

## Hors scope / non livré ici

- Merge vers `major-update/0.0.8`  
- Build APK / claim Pixel matériel  
- Refonte visuelle générale
