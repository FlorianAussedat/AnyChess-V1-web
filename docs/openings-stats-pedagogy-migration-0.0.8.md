# Migration Learning → maîtrise pédagogique (0.0.8 / PR #175)

## Décisions produit (QCM)

Q1=A, Q2=A, Q3=A, Q4=A, Q5=C, Q6=B, Q7=A, Q8=A.

## Source de vérité

- **Maîtrise pédagogique** : projection déterministe du ledger `openingStats` (`derivePedagogicalStates`).
- **Performance d’entraînement** : taux période (`buildPedagogyPerformance`, Q6=B).
- **Planification SRS** : inchangée (`reconstructAdaptiveMastery` / coefficients / intervalles).

États exclusifs : `unworked` | `learning` | `acquired` | `consolidate`.

## Ancien système binaire

- Clé conservée : `anychess.openingLineMastery.v1` (`OpeningMasteryStore`).
- Nouvelles écritures redondantes **désactivées** (`OPENING_BINARY_MASTERY_WRITES_ENABLED = false`).
- Les historiques binaires restent lus uniquement pour le drapeau **« Données historiques limitées »**.
- **Aucun** crédit RCA inventé à partir d’un badge Learning 4/5.

## Règles d’acquisition (implémentées)

- 3 RCA (réussites complètes autonomes) espacées ≥ 18 h (`PEDAGOGY_INDEPENDENT_GAP_MS`).
- RCA < 18 h après révélation / assistance : non indépendante.
- Répétitions immédiates : comptées en performance, pas en accélération d’acquisition.
- `consolidate` réservé aux lignes **déjà** `acquired`.
- Perte : ≥ 2 difficultés parmi les 5 dernières présentations exploitables.
- Interruption volontaire sans signal d’échec → `ignored` (pas une difficulté).
- Retard SRS : n’affecte pas l’état pédagogique.
- Reconsolidation : 1 RCA indépendante ; watermark anti-oscillation.

## Écrans migrés

- Statistiques (répertoire / aujourd’hui / performances / modalités / dossiers / erreurs fréquentes / graphiques / aide).
- Learning (`useLearningPgnList` + `describeOpeningPgnPedagogy`).
- Study (liste de lignes via projection pédagogique).
- Review `loadPoolMastery` : modes `play` | `recite-line` | `review`.

## Compatibilité #174

Aucune dépendance aux soft-shards repertoire body. Le ledger stats existant reste la source ; pas de reset.

## Limites documentées (graphiques)

- Appartenance passée au répertoire non reconstruite.
- Révisions de contenu intermédiaires éventuellement sous-comptées.
- Pas de données inventées avant le premier événement du ledger.
- Sessions sans événements ply pour `contentRevision > 0` : exclues de la projection (pas d’attribution arbitraire).
- Sessions multi-lignes sans événements ply : les compteurs session ne sont pas propagés à chaque ligne.

## Non-régression livraison (revue finale)

- Première acquisition : watermark de surveillance des difficultés (pas de bascule immédiate à consolider).
- Interruptions : vide → ignorée ; coups corrects → neutre ; erreurs → difficile ; hors dénominateur Q6=B.
- First-try : tri déterministe des événements ; une position / présentation = un compteur.
- Volume mesuré : 10k lignes + 2k sessions + 8k coups (derive+rates ~45 ms en test).
