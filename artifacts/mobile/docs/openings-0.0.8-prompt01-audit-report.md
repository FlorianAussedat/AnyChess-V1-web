# Prompt 01 — Audit, stabilité et performances (ouvertures 0.0.8)

**Branche :** `cursor/openings-audit-perf-01-c3c4`  
**Base distante :** `major-update/0.0.8` @ `0c14c617537dc4031e185efd3f89ee69bbc85a6d`  
**Référence Preview :** vc21 — PR #185 fusionnée (`51c703b`), docs `preview-0.0.8-vc21.md`  
**PR post-vc21 ouverte :** #186 `cursor/openings-vc21-recipe-fixes-4ccb` (brouillon) — **réintégrée ici par cherry-pick** `379a36c` → `dc8bc79`, puis écarts restants corrigés.

Ne pas fusionner, ne pas lancer EAS, ne pas modifier `versionCode` avant validation produit.

---

## 1. Inventaire des fonctions présentes (preuve)

| Fonction | État | Preuve | Lacune | Test |
|----------|------|--------|--------|------|
| Hub ouvertures (shell immédiat) | Présent | `app/openings/index.tsx`, `openingsHubLoadPerf` | — | `openingsHubLoadPerf` |
| Bibliothèque / SQLite répertoire | Présent | `RepertoireService`, `openingsSqlite` | — | corpus SQLite |
| Import / export PGN | Présent | `import.tsx`, manage | — | `openingsPgnImport` |
| Jouer (play) + assistance | Présent | `OpeningGameScreen`, `openingsAssistance` | — | `assistanceAndNav` |
| Réciter (continue/recite) | Présent | `continue.tsx` | — | `reciteLineUi` |
| Révision (4 stratégies + libre) | Présent | `review.tsx`, `familyBalance` | — | `balancedTraining` |
| Cours / study + seek ply | Présent | `study.tsx`, `seekOpeningStudyState` | — | `seekStudyPosition`, `parkedResume` |
| Reprise parked / pas de double tentative | Présent | `parkedOpeningExercise`, play/continue resume | — | `parkedResume` |
| Stats dashboard pédagogique | Présent | `stats.tsx`, `buildOpeningStatsDashboard` | — | pedagogy / vc20 suites |
| Arbre pédagogique | Présent | `tree.tsx` | Lot 07 | tree PR08/09 |
| Records play/recite séparés | Présent | #185 / Codex UX | — | contracts #185 |
| Continue vs Stockfish | Présent | `continueVsEngine` | — | `vc21RecipeFixes` |
| Thème Éclipse + FR/EN | Présent | `_layout` contentStyle, `messages.ts` | — | i18n + layout contract |
| Hors-ligne | Présent | SQLite + assets embarqués | — | docs vc21 |

### PR post-vc21

| PR | État | Contenu | Action Prompt 01 |
|----|------|---------|------------------|
| #185 | Fusionnée | Pédagogie + UX + ancrage/reprise + vc21 | Référence |
| #186 | Ouverte (draft) | Retours Pixel vc21 (terminologie, chrono, commentaire, safe areas, coups cliquables, FEN théorie, cache) | Cherry-pick, ne pas recréer |
| #172 | Ouverte | Reprise après Stockfish | Hors scope (ne pas fusionner ici) |
| #178 / #177 / #175 | Ouvertes | Quota / stats historiques / pédagogie proposals | Déjà largement intégré ou parallèle — non rejouées |

---

## 2. Retours vc21 — statut après audit

| # | Sujet | Statut | Cause / correctif | Fichiers |
|---|--------|--------|-------------------|---------|
| 1 | Terminologie répertoire | OK (#186) | i18n module / révision / progression | `messages.ts` |
| 2 | Chronomètre humain seul (Partie classique) | OK (#186) | UI SF masquée ; pause pendant réflexion SF | `ClassicGameScreen`, `GameContext`, `clockEngine` |
| 3 | Commentaire Lire / Réduire | OK (#186) | `maxHeight` + overflow mesurés | `ExpectedMoveAssistBlock` |
| 4 | Coups révélés cliquables | OK (#186) | `GameReaderMoveList` + `expectedPly` | `ExpectedMoveAssistBlock`, `GameReaderMoveList` |
| 5 | Safe areas Android | OK (#186) | StatusBar / nav floor | `useAppSafeInsets` |
| 6 | Position théorique avant erreur (flèche + commentaire) | OK (#186) | `assistBoardFen` + undo déviation | `OpeningGameContext` |
| 7 | Déviation conservée pour Stockfish | OK (#186) | `continueVsEngine` clear assist FEN | `OpeningGameContext` |
| 8 | Fonds Éclipse / pas de flash blanc stack | OK (#185/#186) | `contentStyle: colors.background` | `openings/_layout.tsx` |
| 9 | Navigation cours ↔ exercice sans double tentative | OK (#185) | parked `attemptId` | `parkedResume` |

---

## 3. Écarts constatés et corrigés dans cette PR (au-delà de #186)

`trainingPathsCache` existait (PR #186) mais **plusieurs chemins chauds** reparseaient encore via `buildRepertoire` :

| Chemin | Avant | Après |
|--------|-------|-------|
| Pool de révision `listReviewPoolEntries` | `buildRepertoire` à chaque entrée révision | `cachedTrainingPathsForPgn` |
| Learn / pédagogie `usePedagogicalMastery` | `buildRepertoire` par fichier | cache |
| `stats-line` / `stats-attempt` resolvePath | `buildRepertoire` | cache |
| `tree` resolvePath | `buildRepertoire` | cache |
| `resolveNextReviewPick` / Live | 2–3 rebuilds pool par pick | 1 `listReviewPoolEntries` |
| `folderLineKeyIndex` (stats focus) | O(folders × files) | O(lines) roll-up ancêtres |
| Import / delete / discard compte | invalidation manquante | `invalidateTrainingPathsCache` |
| Tree Modals fullscreen / détails | pas `transparent` → flash blanc | `transparent` + fond Éclipse |
| `OpeningTreeNodeSheet` insets | `useSafeAreaInsets` brut | `useAppSafeInsets` |
| `openings.pgnEvent` / contrats i18n | « Ouvertures » / anciens libellés | terminologie répertoire alignée |
| `play.tsx` shells | `contentTop` seul | + `contentBottom` |

`buildRepertoire` conservé pour import, identité chess, export combiné (besoin du DAG complet, pas seulement `trainingPaths`).

---

## 4. Mesures perf (Node, à froid / à chaud)

**Matériel :** Linux x64, Node v22.23.5, CPU `Intel(R) Xeon(R) Processor` (VM cloud).  
**Source :** `docs/openings-0.0.8-prompt01-perf-bench.json` (généré par `trainingPathsPerfBench`).

| Jeux synthétiques (= lignes distinctes) | Cold parse (ms) | Warm cache (ms) | Rebuild `buildRepertoire` (ms) | Speedup warm vs rebuild |
|------------------------------------------|-----------------|-----------------|--------------------------------|-------------------------|
| 200 | 60.2 | 0.001 | 54.1 | ~3.8×10⁴ |
| 1000 | 261.4 | 0.001 | 250.9 | ~2.4×10⁵ |
| 5000 | 1285.3 | 0.001 | 1291.6 | ~1.3×10⁶ |

Interprétation produit :

- **Hub premier affichage** : déjà découplé du parse complet (`openingsHubLoadPerf`) — cible < 1 s réaliste sur device chaud si snapshot mémoire présent.
- **Navigation chaude hub → révision / stats / learn** : le gain est le warm cache (plus de reparse PGN systématique) — cible < 300 ms dépend du device ; non mesurée sur Pixel ici.
- **Ligne suivante** : hors parse PGN (sélection en mémoire) — non régressée ; cible < 500 ms à valider sur Pixel.
- **Stats premier paint** : yields `await Promise.resolve()` dans `buildOpeningStatsDashboard` (shell avant agrégation).

**Limite :** ces chiffres sont un **bench unitaire Node**, pas des timings UI Pixel. La recette native **n’est pas déclarée réussie** sans appareil.

---

## 5. Fonds clairs involontaires

| Zone | Constat |
|------|---------|
| Stack openings `contentStyle` | `colors.background` (Éclipse) |
| Écrans openings (hub, review, stats, study, play, continue, tree, manage, import) | `colors.background` / `colors.card` |
| Modales openings | `transparent` + carte `colors.card` |
| `#FFFFFF` dans stats calendrier / history strip | **couleur de texte / icône / bordure** sur pastilles, pas fond d’écran |

Aucun fond blanc involontaire supplémentaire corrigé dans ce lot (déjà traité vc21 / #185).

---

## 6. Conservation des données

- Pas de migration schema SQLite / AsyncStorage dans ce lot.
- Cache trainingPaths : mémoire process uniquement ; invalidé à mutation PGN.
- Stats ledger, mastery, enrichment : inchangés.
- Identifiants `fileId` / `pathId` / routes : inchangés.

---

## 7. Validation exécutée

- `npm run typecheck` (mobile) — OK  
- Suites ciblées — OK (112 pass sur clock / cache / bench / vc21 / hub / parked / assistance / balanced / review ; + theory / i18n / seek)  
- Comparaison base : échecs absents sur ce périmètre (0 fail)

---

## 8. Checklist Pixel 8 Pro (à faire après intégration — non exécutée ici)

Voir aussi `docs/openings-0.0.8-preview-vc21-pixel-checklist.md`.

- [ ] Installer APK future (versionCode **après** validation, pas dans ce lot)
- [ ] Terminologie Répertoire (hub / révision / stats) FR + EN
- [ ] Partie classique : une seule horloge humaine ; freeze pendant SF
- [ ] Commentaire PGN long : Lire la suite / Réduire change la hauteur
- [ ] Safe areas encoche / barre de navigation
- [ ] Révéler coup : flèche + commentaire sur position **avant** erreur
- [ ] Continuer vs Stockfish depuis la **déviation**
- [ ] Ligne révélée : coups cliquables, seek display-only
- [ ] Voir le cours → retour exercice = même tentative
- [ ] Hub / révision / stats avec répertoire lourd (ressenti < 1 s / 300 ms)
- [ ] Thème clair système : pas de flash blanc openings

---

## 9. Hors scope (explicite)

- Merge vers `major-update/0.0.8`
- EAS / APK / bump `versionCode`
- Lots 02–13
- IA, indices personnels, suggestions auto de variantes manquantes
- Refonte graphique globale
