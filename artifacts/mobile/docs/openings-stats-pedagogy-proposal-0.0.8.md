# Proposition pédagogique & technique — Statistiques d’ouverture 0.0.8

**Branche :** `cursor/openings-stats-pedagogy-proposal-4ccb`  
**Base cible :** `major-update/0.0.8`  
**Dépendance :** PR [#173](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/173) (`7fb1475`) + rapport `openings-stats-data-audit-0.0.8.md`  
**Indépendant de :** PR [#174](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/174) (import / stockage)  
**Statut :** **proposition uniquement** — aucune règle de calcul ni nouvel écran implémentés tant que les QCM produit ne sont pas validés.

---

## 0. Objectif

Transformer les statistiques en outil de progression clair :

| Besoin utilisateur | Couche | Source |
|--------------------|--------|--------|
| Ce que je connais | **Maîtrise pédagogique** (4 états) | Projection du ledger (sessions qualifiées) |
| Comment je réussis | **Performances** | Taux d’événements (période + filtres) |
| Ce que je dois réviser | **SRS / calendrier** | Ladder + `nextDueAtIso` inchangés |

**Impératif :** ne pas modifier `OPENING_SRS_INTERVAL_DAYS`, `OPENING_SRS_INDEPENDENT_GAP_MS` (18 h), ni les coefficients de `computeMasteryScorePercent`. Le score SRS interne reste pour la planification ; il **n’est plus** présenté comme « % de maîtrise » pédagogique.

---

## 1. Sources de vérité (état du code post-#173)

| Donnée | Clé / module | Rôle |
|--------|--------------|------|
| Ledger sessions + plies | `anychess.openingStats.batch.*` | SoT performances + reconstruction |
| Maîtrise adaptative SRS | `reconstructAdaptiveMastery` (dérivé) | Planification Review |
| Maîtrise Learning binaire | `anychess.openingLineMastery.v1` | Chips Apprendre (4/5) — **parallèle** |
| Enrichment | `anychess.openingEnrichments.v1` | favoris, tags, `contentRevision` |

**Recommandation d’architecture :** les 4 états pédagogiques = **projection pure** (comme `reconstructAdaptiveMastery` / `buildFrequentErrorCandidates`), sans nouvelle écriture massive ni duplication du ledger.

---

## 2. Définitions de présentation (avant les états)

### 2.1 Présentation pédagogique d’une ligne

Une **présentation** = une session d’entraînement (`play` ou `recite-line`, et historiques `review` legacy) qui touche la ligne, avec statut `completed` **ou** `interrupted`/`abandoned` **ayant** au moins un coup utilisateur évalué.

### 2.2 Réussite complète autonome (RCA)

Session sur la ligne où :

- `status === 'completed'` ;
- tous les coups utilisateur attendus sont résolus ;
- `revealedCount === 0` et pas d’aide (`assistedCorrect === 0`, pas de hint) ;
- `wrongLegal === 0` ;
- qualification actuelle = outcome `perfect` (`qualify.ts`).

### 2.3 Présentations indépendantes (pour compter vers « Acquise »)

Deux RCA comptent comme **indépendantes** si **toutes** les conditions suivantes sont vraies (option produit Q1) :

| Critère | Proposition recommandée |
|---------|-------------------------|
| Sessions distinctes | `sessionId` différents |
| Écart temporel | ≥ **18 h** (réutiliser `OPENING_SRS_INDEPENDENT_GAP_MS` — **sans** changer la constante) |
| Pas « grind immédiat » | Une RCA dans les 18 h suivant une révélation / correction assistée sur la **même** ligne **ne compte pas** comme RCA confirmée (peut compter comme « entraînement » seulement) |
| Révision due | Une RCA alors que la ligne est `due`/`overdue` **compte** (reconsolidation) |

**Exemple fictif :**  
Lundi 10:00 RCA → Mardi 12:00 RCA (≥18 h) → Jeudi 09:00 RCA → **3 indépendantes**.  
Lundi 10:00 RCA → Lundi 11:00 RCA → Lundi 20:00 RCA → **1 seule** indépendante (les suivantes &lt; 18 h).

---

## 3. Machine d’états pédagogiques (4 états exclusifs)

### 3.1 États

| État | Intention utilisateur |
|------|----------------------|
| **Non travaillée** | Aucune présentation pédagogique exploitable |
| **En apprentissage** | Déjà travaillée, pas encore acquise |
| **Acquise** | Suffisamment de RCA indépendantes ; pas de difficulté répétée active |
| **À consolider** | Acquise (ou quasi) mais difficultés répétées / perte de restitution |

### 3.2 Transitions (proposition technique à valider — Q2/Q3)

```
Non travaillée
  --(≥1 présentation exploitable, non RCA confirmée ou RCA < seuil)--> En apprentissage
  --(≥ N RCA indépendantes d’emblée — rare)--> Acquise

En apprentissage
  --(≥ N RCA indépendantes)--> Acquise
  --(difficulté répétée Q3)--> À consolider   [optionnel depuis apprentissage]
  --(plus aucune donnée après reset contentRevision)--> Non travaillée

Acquise
  --(1 erreur isolée / 1 AWE)--> Acquise (reste)     [pas de chute brutale]
  --(difficulté répétée Q3)--> À consolider
  --(retard SRS seul)--> Acquise + badge « à réviser »   [SRS ≠ perte d’acquisition]
  --(contentRevision bump)--> Non travaillée / En apprentissage selon historique nouveau

À consolider
  --(≥1 RCA indépendante de reconsolidation, Q4)--> Acquise
  --(présentations sans progrès prolongé)--> reste À consolider
```

**N (seuil Acquise) — recommandation :** **N = 3** RCA indépendantes (aligné sur le brief produit et sur le `mastered` SRS actuel `consec≥3`, mais **sans** exiger `intervalIndex≥2` ni score≥70 pour l’état pédagogique).

### 3.3 Difficulté répétée → « À consolider » (Q3)

**Recommandation :**

- ≥ **2** présentations distinctes parmi les **5** dernières, avec outcome ∈ {`autonomous-with-errors`, `assisted`, `revealed`, `incomplete` avec travail}, **ou**
- ≥ **1** révélation récente (dernière présentation) **et** historique d’au moins une autre présentation non-parfaite dans les 5 dernières,

**et** la ligne avait déjà ≥1 RCA indépendante (sinon elle reste « En apprentissage »).

Une **seule** AWE sur une ligne Acquise **ne** suffit **pas**.

### 3.4 Retard SRS

`now > nextDueAtIso` ⇒ afficher **« À réviser »** (calendrier) **sans** forcer la sortie de **Acquise**.  
« À consolider » reste réservé aux difficultés de restitution, pas au calendrier.

### 3.5 Anciennes données insuffisantes

| Situation | Affichage |
|-----------|-----------|
| Aucune session ledger | **Non travaillée** |
| Sessions `insufficient-data` (Play sans plies) seulement | **En apprentissage — données limitées** (sous-libellé), pas Acquise |
| Legacy `exerciseMode: 'review'` | Compte pour états / performances globales ; **exclu** des colonnes avec/sans échiquier (comme #173) |
| Learning binaire 4/5 sans ledger | Ne **pas** inventer des RCA ; option Q5 |

---

## 4. Formules d’indicateurs (avec dénominateurs)

### 4.1 Vue d’ensemble — « Mon répertoire » (filtre dossier + camp, **hors** période)

Soit \(T\) = lignes du périmètre (ids stables `fileId:pathId` à la révision courante).

| Indicateur | Formule | Dénominateur |
|------------|--------|--------------|
| Non travaillées | \(\lvert\{L : état=NT\}\rvert\) | — |
| En apprentissage | idem | — |
| Acquises | \(A\) | — |
| À consolider | idem | — |
| **% acquises** | \(100 \times A / T\) | **T = toutes les lignes du périmètre** (y compris non travaillées) |

Barre empilée : effectifs + légende + texte « **38 % de lignes acquises** (38/100) ».

**Exemple :** T=100, A=38, Apprentissage=22, Consolider=10, NT=30 → barre 38/22/10/30 ; « 38 % acquises — 38/100 ».

### 4.2 « À travailler aujourd’hui » (périmètre + calendrier « maintenant »)

| Carte | Définition | CTA (si nav existante) |
|-------|------------|------------------------|
| À réviser (SRS) | Lignes avec `nextDueAtIso ≤ now` (état pédagogique quelconque) | Lancer Review intelligent |
| À consolider | état = À consolider | Idem / filtre |
| Non travaillées | état = NT (échantillon / compteur) | Apprendre / nouvelle ligne |
| Erreurs fréquentes | candidats §6 (top N) | Ouvrir ligne (+ ply si possible) |

### 4.3 Performances (période + dossier + camp + modalités)

Tous les taux : **null** si dénominateur = 0 → UI « Pas encore de données » (**jamais** 0 % inventé).

| Indicateur | Numérateur | Dénominateur | Exemple |
|------------|------------|--------------|---------|
| Lignes travaillées | Distinct `lineKey` dans sessions période | — | 20 |
| Lignes réussies intégralement sans aide ni erreur | Sessions RCA sur lignes distinctes **ou** count de sessions RCA (Q6) | Lignes travaillées **ou** sessions completed | « 65 % — 13/20 lignes » |
| Coups corrects au 1er essai | `firstTrySuccess` | coups évalués | « 92 % — 184/200 » |
| Temps d’entraînement | Σ `activeDurationMs` sessions | — | si fiable ; sinon masquer |

**Renommer** « Réussite autonome » → **« Coups réussis sans aide »** (définition événement : `autonomousSuccess`, qui inclut correct-after-error en Récite) **ou** le retirer si redondant avec 1er essai (Q7).

### 4.4 Avec / sans échiquier

| Modalité | `exerciseMode` |
|----------|----------------|
| Avec échiquier | `play` |
| Sans échiquier | `recite-line` |
| Non classé | legacy `review` → volume séparé, pas de taux 0 % |

Mêmes indicateurs que §4.3 lorsque le volume le permet ; sinon « Pas encore de données ».

### 4.5 Par dossier / ouverture

Agrégation **descendants sans double comptage** (union des `lineKey`).

Afficher : T, A, A/T %, barre 4 états, nombre `due` SRS.

**Exemple :** « Dragon accéléré — 138/240 acquises — 58 % » + barre.

### 4.6 Score SRS interne

Conservé pour planning. **UI :** ne plus l’afficher comme grand % de maîtrise ; éventuel détail « calendrier / force de révision » derrière « Comment sont calculées… ».

---

## 5. Erreurs fréquentes

Utiliser / brancher `buildFrequentErrorCandidates` (#173) :

- Clé : `fileId + pathId + plyIndex` (+ `fenBefore` si présent pour afficher la position).
- Compter les **`sessionId` distincts** avec miss (`wrong-legal` / reveal / correct-after-reveal).
- Seuil UI : **≥ 3** présentations en erreur.
- Multi-erreurs dans **une** session = **1** occurrence.
- Tri : `presentationsWithError` desc, puis récence `lastErrorAtIso`.
- Distinguer **toujours présentes** (erreur dans une des 2 dernières présentations du ply) vs **anciennes corrigées** (plus d’erreur sur les 2 dernières présentations du ply, mais historique ≥3).

**Exemple :** Dragon — Maroczy · 12…Db6 · manqué **4/7** présentations · dernière erreur 02/12 · [Ouvrir].

Isolées (1–2) : **retirées de l’UI** ; ledger brut conservé.

---

## 6. Graphiques calculables (sans inventer le passé)

| Graphique | Données | Limite |
|-----------|---------|--------|
| **Activité** | Histogramme lignes travaillées / sessions par jour\|semaine\|mois (`buildOpeningProgression`) | OK dès ledger |
| **Performances** | Courbe 1er essai ou RCA rate ; buckets vides exclus des moyennes | OK |
| **Évolution des acquises** | Compter états pédagogiques **à la fin de chaque bucket** en rejouant le ledger jusqu’à `bucketEnd` (même idée que `masteryAverage` progression) | Rétro-calcul **possible** pour l’historique ledger ; **pas** de reconstruction avant l’existence du ledger → message « Historique insuffisant avant {date} — collecte fiable à partir de maintenant » |

Ne **pas** dériver une courbe d’acquises à partir du seul `scorePercent` courant.

---

## 7. Organisation proposée de l’écran Stats

Ordre :

1. Filtres visuels séparés : **État du répertoire** (dossier/camp) vs **Performances sur la période** (période + modalités).
2. **Mon répertoire** — barre 4 états + % acquises (T).
3. **À travailler aujourd’hui** — 4 cartes.
4. **Mes performances** — indicateurs §4.3 avec effectifs.
5. **Avec / sans échiquier**.
6. **Erreurs fréquentes**.
7. **Par ouverture / dossier**.
8. **Progression** — 3 graphiques §6.
9. Lien discret **« Comment sont calculées mes statistiques ? »** (FR/EN, langage simple).

---

## 8. Harmonisation cross-écrans

| Surface | Aujourd’hui | Cible |
|---------|-------------|--------|
| Stats | Score SRS % | **États pédagogiques** + perfs |
| Apprendre / liste PGN | Binaire 4/5 | Afficher **état pédagogique** (même projection) ; binaire Learning peut rester moteur interne Apprendre **ou** s’aligner (Q5) |
| Arbre / fiche nœud | Score SRS mode-filtré | Moyenne / répartition **états** sur la branche |
| Review intelligent | Planif SRS | Garder SRS pour la **file** ; chips / libellés = états pédagogiques |
| `review.loadPoolMastery` | Encore mode `'review'` (pied #173) | Corriger pour `play`/`recite-line` **dans l’implémentation** (bug cohérence) |

**Une seule fonction** `derivePedagogicalState(line, sessions, now)` partagée — pas de formules concurrentes.

---

## 9. Perf / stockage / offline

- Projection à la volée ou cache mémoire session ; **pas** de nouveau document syncable massif.
- Support 1 k–10 k lignes : grouper par `lineKey`, un passage sur sessions filtrées (comme reconstruct).
- Offline : 100 % local (ledger déjà local).
- Compatible #174 : ne pas alourdir `repertoire.v2`.

---

## 10. Exemples chiffrés fictifs (scénarios de test futurs)

| # | Scénario | État attendu (reco) |
|---|----------|---------------------|
| 1 | Jamais travaillée | Non travaillée |
| 2 | 1 RCA | En apprentissage |
| 3 | 3 RCA espacées ≥18 h | Acquise |
| 4 | 3 RCA le même après-midi | En apprentissage (1 indépendante) |
| 5 | RCA après révélation immédiate (&lt;18 h) | N’incrémente pas les RCA confirmées |
| 6 | Ligne partielle / abandon avec coups | En apprentissage |
| 7 | Acquise + 1 AWE | Acquise |
| 8 | Acquise + 2 AWE/reveal sur 5 dernières | À consolider |
| 9 | À consolider + 1 RCA indépendante | Acquise (Q4) |
| 10 | 3 erreurs même ply, 1 session | Pas erreur fréquente |
| 11 | 3 sessions avec erreur même ply | Erreur fréquente |
| 12 | Acquise + due SRS 5 j | Acquise + « à réviser » |
| 13 | Pas de données période | « Pas encore de données » |
| 14 | Ledger partiel pre-#173 | Sous-libellé données limitées |

---

## 11. QCM — décisions produit

Répondre A/B/C… pour chaque question (dans le chat ou en commentaire de PR).

### Q1 — Indépendance des réussites

- **A (recommandé)** : réutiliser le gap **18 h** déjà utilisé par le SRS (sans changer la constante).  
  *+* cohérence calendrier / − *peut sembler long pour un utilisateur qui s’entraîne 2×/jour*
- **B** : gap calendaire **1 jour civil** (minuit local).  
  *+* simple à expliquer / − fuseaux, voyages
- **C** : **2 RCA** suffisent si espacées de 18 h (seuil plus bas).  
  *+* gratification rapide / − « Acquise » moins exigeant

### Q2 — Seuil « Acquise »

- **A (recommandé)** : **3** RCA indépendantes, **sans** exiger `intervalIndex` SRS.  
  *+* aligné intention produit / − peut diverger du badge `mastered` SRS
- **B** : 3 RCA **et** `intervalIndex ≥ 2` (comme `mastered` actuel).  
  *+* un seul concept « mastered » / − plus lent, couple pédagogie au ladder
- **C** : 3 RCA **ou** Learning binaire 4/5 déjà mastered.  
  *+* valorise l’historique Apprendre / − mélange deux systèmes

### Q3 — Entrée « À consolider »

- **A (recommandé)** : ≥2 présentations difficiles / 5 dernières, et déjà ≥1 RCA.  
  *+* évite chute sur 1 erreur
- **B** : basculer dès 1 reveal sur une Acquise.  
  *+* prudent / − trop punitif
- **C** : uniquement via fragilité score actuelle (`fragile`).  
  *+* réutilise code / − opaque, lié au score SRS

### Q4 — Sortie « À consolider » → Acquise

- **A (recommandé)** : **1** RCA indépendante de reconsolidation.  
  *+* motivant
- **B** : **2** RCA indépendantes.  
  *+* plus robuste / − plus lent
- **C** : revenir au seuil plein (N=3 depuis zéro).  
  *+* strict / − frustrant

### Q5 — Learning binaire (`OpeningMasteryStore`)

- **A (recommandé)** : UI Apprendre bascule sur les **4 états** ; store binaire reste pour compat / retirement tant que non migré.  
  *+* une lecture utilisateur
- **B** : garder binaire sur Apprendre, états seulement sur Stats.  
  *+* moins de churn / − incohérence cross-écran
- **C** : dériver Learning depuis les états et cesser d’écrire le binaire (migration douce).  
  *+* SoT unique / − plus risqué, hors « proposition seule »

### Q6 — « Lignes réussies intégralement » (dénominateur)

- **A (recommandé)** : distinct lines with ≥1 RCA in period / lines worked in period.  
- **B** : count of RCA sessions / completed sessions.  
- **C** : distinct lines with last presentation = RCA / lines worked.

### Q7 — Indicateur « autonome »

- **A (recommandé)** : le retirer du résumé ; garder 1er essai + lignes RCA.  
- **B** : le renommer « Coups sans aide (y compris après erreur) » avec effectifs.  
- **C** : le restreindre au strict 1er essai (alias du 1er essai — redondant).

### Q8 — Courbe « lignes acquises dans le temps »

- **A (recommandé)** : rejouer le ledger par bucket + message si historique court.  
- **B** : démarrer la courbe **à blanc** à partir de la date de déploiement (pas de rétro).  
  *+* honnête / − moins utile tout de suite
- **C** : afficher l’ancienne moyenne de score SRS en fond (déconseillé — confusion).

---

## 12. Plan d’implémentation (après validation)

1. `derivePedagogicalState` + tests des 14 scénarios §10.  
2. Brancher overview / dossiers / erreurs fréquentes UI.  
3. Harmoniser arbre + Apprendre + corriger `loadPoolMastery`.  
4. Graphiques + écran d’aide FR/EN.  
5. Aucun changement SRS config ; pas de reset stats.

---

## 13. Non-objectifs

- Modifier coefficients / intervalles SRS  
- Reset ou rewrite massif du ledger  
- Migration SQLite  
- Merger / APK  
- Modifier la PR #174
