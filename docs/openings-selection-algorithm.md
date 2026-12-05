# Algorithme de sélection des lignes (ouvertures)

Document de référence pour la PR « améliorations fonctionnelles et pédagogiques ».

## Cause racine — surreprésentation Maróczy (Réciter / Aléatoire)

Le tirage historique était **uniforme sur la liste plate des variantes** (`1/N` par `trainingPath`). Une famille volumineuse (beaucoup de branches dans un même PGN / dossier) obtenait mécaniquement plus de slots. Aucun poids de dossier n’existait ; ce n’était pas un biais Maróczy nommé, mais un **biais de densité de variantes**.

Après épuisement du plan de session, le fallback retombait sur le même tirage plat, ce qui amplifiait l’effet en mode libre.

## Mode libre (toutes stratégies)

Les choix 5 / 10 / 20 lignes sont retirés de l’UI. Toutes les stratégies planifient en **`count = 0` (libre)**. L’utilisateur arrête quand il le souhaite. Les mécanismes internes de requeue corrective (`requeueFailedOpeningLine`, plafond 2) restent.

## Mode aléatoire — tirage équilibré par familles

1. Regrouper les lignes éligibles par **famille** = `folderId` (structure réelle du répertoire ; pas d’hypothèse d’organisation uniforme).
2. Tirage en deux temps pour un coup isolé : famille équiprobable → ligne uniforme dans la famille.
3. Plan de session : round-robin entre familles (buckets mélangés) pour une diversité raisonnable.
4. Protection anti-répétition immédiate : exclure la dernière clé `fileId:pathId` lorsqu’une alternative existe.
5. Cas dégradés : une seule famille → uniforme interne ; une seule ligne → toujours cette ligne ; dossiers désactivés exclus.

La pédagogie (maîtrise, retard) **n’entre pas** dans le mode aléatoire.

## Mode intelligent — file soft + recalcul live

SRS inchangé : paliers `1, 3, 7, 14, 30, 60, 90` jours ; écart minimal 18 h entre réussites indépendantes ; gestion erreurs / aides / révélations ; priorités retard > dû > fragile > proche > reste ; mix cible **75 % révisions / 25 % nouveautés** ; pression de retard → nouveautés ≤ 10 %.

### Plan initial (soft)

- Libre : plus de forçage à 10 lignes.
- Construction d’un premier lot pédagogique (retards + dus + fragiles + part de nouveautés).
- Notes : `free-length`, `all-new`, `no-new-lines`, `overdue-pressure`, `no-due`.

### Après le lot — pas de bascule silencieuse en aléatoire

`resolveNextReviewPick` / `resolveNextReviewPickLive` appellent `pickNextIntelligentLive` :

- Recalcule les buckets à partir des états adaptatifs (ledger stats).
- Bernoulli ~75/25 (nouveautés réduites sous pression de retard).
- Évite la répétition immédiate de la dernière ligne.
- Préfère les lignes non encore jouées dans la session libre, puis autorise la réutilisation.

La priorité pédagogique reste supérieure à tout équilibrage artificiel entre familles. Les nouveautés privilégient des groupes cohérents via le plan soft ; le live ne force pas une diversité familiale au détriment des retards.

### Cas limites

| Situation | Comportement |
|-----------|--------------|
| Toutes les lignes nouvelles | Note `all-new` ; tirage parmi les nouveautés |
| Aucune nouveauté | Note `no-new-lines` ; uniquement révisions |
| Une seule ligne | Toujours cette ligne |
| Retard massif | `overdue-pressure` ; nouveautés ≤ 1 slot / 10 % |

## Modes Manuelle / Erreurs fréquentes

- Manuelle : respecte strictement les clés choisies.
- Erreurs fréquentes : tri par fragilité (fenêtre 30 j) + heuristiques reveal/fragile.

## Non-objectifs de cette PR

- Pas de fusion des historiques Jouer / Réciter.
- Pas de modification des critères de maîtrise / SRS.
- Pas de refonte graphique (passation Codex).
