# Audit et fiabilisation des statistiques d’ouverture — 0.0.8

**Branche :** `cursor/openings-stats-data-audit-4ccb`  
**Base :** `major-update/0.0.8` @ `23dcc4e` (Preview vc15 référence `d18f833`)  
**Périmètre :** étape 1 — audit + corrections de collecte / agrégation / classification.  
**Hors périmètre :** refonte graphique, simplification pédagogique UI, changement de formule SRS.

Légende des verdicts :

| Tag | Signification |
|-----|----------------|
| **BUG** | Anomalie confirmée, corrigée ou documentée avec correctif dans cette PR |
| **NORMAL** | Comportement conforme à l’algorithme actuel, souvent mal expliqué |
| **PRODUIT** | Décision produit requise avant changement de règle |

---

## 1. Définitions exactes des indicateurs

| Indicateur | Définition actuelle (code) | Source |
|------------|----------------------------|--------|
| **Ligne travaillée** | Ligne apparaissant dans au moins une session d’activité (`play` / `recite-line` / `review`) **dans la période filtrée** | `overview.linesWorked` |
| **Ligne évaluée** | Ligne dont l’état de maîtrise adaptatif a un `scorePercent != null` (état courant, **hors filtre période**) | `overview.linesEvaluated` *(ajout audit)* |
| **Ligne jamais évaluée** | Ligne sans score de maîtrise (`scorePercent == null`) | `overview.linesNeverEvaluated` *(corrigé)* |
| **Ligne découverte** | Pas d’indicateur dédié ; proche de « travaillée » / sortie de `new` | — |
| **Ligne maîtrisée** | Statut adaptatif `mastered` : ≥3 réussites parfaites indépendantes, `intervalIndex ≥ 2`, score ≥ 70, et pas due/fragile | `deriveMasteryStatus` |
| **Session commencée** | Toute session persistée (completed / abandoned / interrupted) | ledger |
| **Session terminée** | `status === 'completed'` | `overview.completedSessions` |
| **Session interrompue** | `abandoned` ou `interrupted` (compteurs séparés) | overview |
| **Présentation d’un coup** | Événement ply non technique évalué (ou `revealed`) | `isEvaluatedMoveOutcome` |
| **Erreur** | Outcome `wrong-legal` (Play : sticky par ply ; Récite : tentatives sur le ply) | fromPlay / fromRecite |
| **Réussite au 1er essai** | `firstTrySuccess === true` sur un coup évalué | rates |
| **Réussite autonome** | `autonomousSuccess === true` : 1er essai **ou** `correct-after-error` (Récite). Pas de reveal / aide | rates / fromRecite |
| **Score de maîtrise** | Score adaptatif 0–100 (voir §2) — **pas** un taux de réussite | `computeMasteryScorePercent` |
| **Fragilité** | `(wrong + revealed + 0.5×hints) / (asked + 2)` | weakPlies / fragility |
| **Évolution en points** | Écart en **points de pourcentage** du taux 1er essai entre le 1er et le dernier bucket non vide de la période | `periodFirstTryDeltaPoints` |

### Pourquoi 4 travaillées / 2 évaluées / 2 sessions terminées est légitime (**NORMAL**)

- **Sessions terminées** comptent les sessions `completed`, pas les lignes.
- **Lignes travaillées** incluent aussi les sessions `interrupted` / `abandoned` qui touchent une ligne.
- **Lignes évaluées** exigent un score de maîtrise (au moins un outcome non vide / non `insufficient-data`).
- Exemple Pixel : 2 sessions completed sur 2 lignes + 2 abandons/interruptions sur 2 autres lignes → 4 travaillées, 2 évaluées, 2 terminées.

---

## 2. Formule actuelle de maîtrise (détaillée)

Fichiers : `lib/openingRevision/score.ts`, `applyOutcome.ts`, `qualify.ts`, `config.ts`.

### 2.1 Qualification de session → outcome

| Situation | Outcome |
|-----------|---------|
| Abandon / interruption sans coup | `empty` (état inchangé) |
| Abandon / interruption avec travail | `incomplete` |
| `revealedCount > 0` | `revealed` |
| Indices / `assistedCorrect > 0` | `assisted` |
| `wrongLegal > 0` | `autonomous-with-errors` |
| Completed, tous les coups résolus, zéro erreur/aide/révélation | `perfect` |
| Play sans détail ply alors que requis | `insufficient-data` |

**Important :** le taux de réussite au 1er essai **n’entre pas** dans le score. Une session à 96 % avec une seule erreur est `autonomous-with-errors`, comme une session à 50 %.

### 2.2 Score

```
base =
  12 × independentSuccessCount
+ 10 × consecutiveIndependentPerfect
+  8 × min(intervalIndex + 1, 7)

pénalités (5 derniers outcomes) :
  revealed −18 | assisted −10 | autonomous-with-errors −8 | incomplete −14
  (perfect : 0)

fraîcheur : si now > nextDueAtIso → −min(25, joursDeRetard × 3)

clamp arrondi → [0, 100]
jamais évalué (historique vide ∧ indep = 0) → null (pas 0 %)
```

Échelle SRS : `[1, 3, 7, 14, 30, 60, 90]` jours. Gap indépendant : **18 h**.

### 2.3 Statuts

Ordre : `new` → si échéance atteinte `due` → si révélation récente ou ≥2 AWE/assisted sur 3 derniers `fragile` → si consec≥3 ∧ idx≥2 ∧ score≥70 `mastered` → sinon `learning`.

### 2.4 Score global

Moyenne des `scorePercent` **non nuls** (une valeur par ligne après collapse multi-modes).  
Les lignes jamais évaluées (`null`) **ne sont pas** mises à 0 dans le dénominateur → **NORMAL**.

---

## 3. Exemples numériques reproductibles

Horloge ancrée à `2024-01-01T12:00:00.000Z` sauf mention. Avant = `null` / `new`.

| # | Scénario | Score | Statut | Échéance / idx | Justification |
|---|----------|-------|--------|----------------|---------------|
| 1 | 1re session 100 % perfect | **30** | learning | +1 j / idx 0 | `12+10+8` |
| 2 | 1re session ~96 % (1 erreur) | **0** | learning | +1 j / idx −1 | AWE −8 → clamp 0 |
| 3 | 1re session ~91 % | **0** | learning | idem | même outcome AWE |
| 4 | 1re session 50 % | **0** | learning | idem | idem |
| 5 | Session perdue avec travail | **0** | learning | +1 j | `incomplete` −14 |
| 6 | Session interrompue avec travail | **0** | learning | +1 j | idem |
| 7 | 3 perfects le même jour | **30** | learning | inchangé / idx 0 | early : pas de montée |
| 8 | 3 perfects espacés (≥18 h, due) | 30→60→**90** | →**mastered** | idx 0→1→2 | ladder |
| 9 | Erreur sur ligne maîtrisée (AWE) | 90→**52** | learning | idx 2 gardé | consec=0, −8 |
| 10 | Maîtrisée en retard (5 j) | 90→**75** | **due** | — | fraîcheur −15 |

Perfect puis incomplete (après apply) : consec remis à 0 → score **6** (`12+8−14`), pas 16. Un **16 %** Pixel peut venir d’autres pénalités + fraîcheur (ex. base 30 − overdue).

---

## 4. Causes des anomalies Pixel

| Anomalie observée | Verdict | Cause |
|-------------------|---------|--------|
| Maîtrise globale **8 %** | **NORMAL** | Moyenne de 2 lignes scorées (ex. 0 % et 16 %) → 8 % ; 69 lignes `null` exclues |
| Ligne **16 %** malgré 96 % 1er essai | **NORMAL** | Maîtrise ≠ taux 1er essai ; outcomes discrets + pénalités |
| Ligne **0 %** malgré 91 % 1er essai | **NORMAL** | Première session avec ≥1 erreur → AWE → score 0 |
| 2 en apprentissage / 69 jamais évaluées / 4 travaillées | **NORMAL** (+ **BUG** libellé avant correctif) | 2 scorées = learning ; 69 sans score ; 4 touchées dont interruptions. Avant correctif, « jamais évaluées » = non travaillées *dans la période* |
| 2 sessions terminées | **NORMAL** | Compte les sessions, pas les lignes |
| 91 % 1er essai / autonome | **NORMAL** | Sur événements play+recite+review ; Play approxime autonome≈1er essai |
| Évolution **+11 pt** | **NORMAL** (explication faible) | Δ points de % 1er essai entre 1er et dernier bucket non vide ; pas un Δ de maîtrise |
| Avec/sans échiquier **0 coup** | **BUG** | Sessions Réviser taguées `exerciseMode: 'review'` → hors `play`/`recite-line` |
| Erreurs isolées dans « Erreurs » | **NORMAL** | `minAsked` défaut = 1 ; pas encore de seuil « 3 présentations » |
| Coups sans erreur dans Erreurs | **NORMAL** / données | Fragilité peut monter via reveals/hints ; ou tri large |

---

## 5. Corrections réalisées

1. **Classification modalité (**BUG**)**  
   - Review→Jouer persiste `play` (plus `review`).  
   - Review→Récite persiste `recite-line`.  
   - Planification Réviser : `ensurePlan('play' | 'recite-line')`.  
   - Helper `boardPresenceForExerciseMode` / `exerciseModeForTrainingLaunch`.

2. **Compteurs avec/sans échiquier (**BUG**)**  
   - Volumes classés toujours affichés (le seuil 20 ne remet plus conceptuellement à zéro).  
   - États explicites : `empty` / `review-unclassified-only` / `one-sided` / `insufficient` / `comparable`.  
   - Volume historique `review` exposé comme non classé (sans invention).

3. **« Jamais évaluées » (**BUG**)**  
   - Basé sur l’absence de score de maîtrise (état courant), plus sur « non travaillé dans la période ».  
   - Ajout `linesEvaluated`.

4. **Exploration Stockfish (**BUG** collecte)**  
   - `markError` uniquement lors de la sortie de théorie (`theoryMsg && …`), pas à chaque coup hors livre pendant l’engine.

**Non modifié :** coefficients SRS, échelle d’intervalles, règle des 18 h, formule de score (hors bugs de collecte/agrégation).

---

## 6. Limites des données historiques

- Anciennes sessions `exerciseMode: 'review'` restent dans le ledger ; **non classables** avec/sans échiquier sans inventer la modalité.
- Play : pas de `correct-after-error`, `responseTimeMs` souvent null, tentatives multiples sticky → 1 erreur/ply.
- Play sans `pathSans` : agrégats session seulement → pas d’événements ply.
- `fenBefore` souvent null (reconstruction possible si path connu).
- Deux systèmes de maîtrise : adaptatif (stats) vs binaire Learning (`OpeningMasteryStore`, fenêtre 4/5) — **PRODUIT** de les unifier plus tard.

---

## 7. Recommandations de simplification pédagogique

1. Ne plus présenter le score de maîtrise à côté d’un « % de réussite » sans légende « ce n’est pas le même indicateur ».
2. Afficher clairement : *jamais évaluée* vs *évaluée à 0 %* vs *échantillon insuffisant*.
3. Pour l’évolution : titrer « Évolution du 1er essai (points)» + période de référence.
4. Dans Erreurs : distinguer *oubli récurrent* (≥3 présentations) vs *incident isolé*.
5. Proposition de niveaux (étape 2, **PRODUIT**) — voir §8.

---

## 8. Proposition de niveaux (hors implémentation)

| Niveau | Intention |
|--------|-----------|
| **Nouvelle** | Jamais évaluée (`scorePercent == null`) |
| **Découverte** | Au moins une session non vide, score bas / idx &lt; 0 |
| **En apprentissage** | Score &gt; 0, pas encore mastered, pas fragile critique |
| **À consolider** | Fragile ou due avec historique d’erreurs/révélations |
| **Acquise** | `mastered` et non due |

---

## 9. Critères mesurables proposés (à valider produit)

| Niveau | Critère mesurable proposé |
|--------|---------------------------|
| Nouvelle | `outcomeHistory.length === 0` ∧ indep = 0 |
| Découverte | ≥1 outcome ∈ {incomplete, AWE, assisted, revealed, perfect} ∧ `intervalIndex < 0` |
| En apprentissage | `intervalIndex ≥ 0` ∧ statut ∉ {mastered, fragile} ∧ non due prioritaire |
| À consolider | statut `fragile` **ou** (`due` ∧ récente révélation/AWE) |
| Acquise | statut `mastered` ∧ `now < nextDueAtIso` |

**PRODUIT :** ne pas implémenter avant validation ; ne pas casser l’échelle SRS actuelle.

---

## 10. Faisabilité des erreurs fréquentes (préparation PR suivante)

Données ledger disponibles par événement :

- `fileId` / `pathId` stables  
- `plyIndex`, `expectedSan`, parfois `fenBefore`  
- `wrongCountOnPly`, `attemptsOnPly`, `revealed`, timestamps  
- sessions distinctes via `sessionId`

**Règle cible :** ≥3 **présentations distinctes** (sessions) avec erreur sur le même ply de la même ligne.

| Faisable ? | Détail |
|------------|--------|
| Oui (données récentes) | Compter les `sessionId` distincts où le ply a `wrong-legal` / reveal |
| Limitation | Ancien Play : une erreur sticky/ply/session ; multi-tentatives ≠ multi-oublis (**déjà aligné** avec la règle) |
| Limitation | Historique `review` mélangé modalité |
| Ne pas faire maintenant | Filtrer l’UI « Erreurs » ; garder les isolées en données |

---

## 11. Données disponibles pour futurs graphiques

`OpeningProgressionPoint` (`progression.ts`) fournit déjà par bucket :

- `bucketStartIso`, `label`, `kind` (day/week/month)  
- `firstTryRate` / `autonomousRate` (**null** si vide, jamais 0 % inventé)  
- `evaluatedMoves`, `completedSessions`, `activeDurationMs`  
- `masteryAverage`, `masteryWithScore`, `empty`

Préparer (étape 3) : volumes d’observation explicites dans la légende ; séparer courbe maîtrise vs 1er essai.

---

## 12. Résultats des tests

- Typecheck mobile : `pnpm run typecheck`  
- Tests ciblés audit : `openingsStatsDataAudit.test.ts` + suites dashboard / i18n  
- Suite mobile complète : exécutée sur la PR (voir description PR)

Couvertures ajoutées : classification modalité, volumes board/blind, 71 lignes / 8 %, scénarios SRS, 70 %/90 %, garde Stockfish.

---

## Synthèse bug / normal / produit

| Sujet | Tag |
|-------|-----|
| 0 coup avec/sans échiquier après Réviser | **BUG** (corrigé à l’écriture + UI) |
| Jamais évaluées = non travaillées période | **BUG** (corrigé) |
| markError pendant Stockfish | **BUG** (corrigé) |
| 0 % / 16 % vs 91–96 % 1er essai | **NORMAL** |
| Score global 8 % | **NORMAL** |
| +11 pt évolution | **NORMAL** (mal expliqué → hint i18n) |
| Erreurs isolées listées | **NORMAL** → **PRODUIT** seuil 3 |
| Niveaux Nouvelle…Acquise | **PRODUIT** |
| Unifier maîtrise Learning vs adaptative | **PRODUIT** |
| Changer coefficients SRS | **PRODUIT** (interdit dans cette PR) |
