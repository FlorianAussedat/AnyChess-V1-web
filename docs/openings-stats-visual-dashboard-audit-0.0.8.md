# Audit anomalies stats ouvertures — post-vc18

Branche : `cursor/openings-stats-visual-dashboard-4ccb`  
Base : `major-update/0.0.8` @ `8554166` (Preview vc18 `7df3707`)

## Tableau des anomalies

| Anomalie | Classification | Cause racine | Correction | Preuve | Statut |
|----------|----------------|--------------|------------|--------|--------|
| 83 % vs 91 % (vc17) | Calcul (historique) | `expectedUserMoves` vs plies présentés | #180 `sessionFirstTryRate` / `firstTryCountsFromEvents` | `statsReliabilityScenarios` | Corrigé #180 |
| Dénominateurs 63 vs 30 | Calcul concurrent | `aggregate` / progression comptaient 1× par événement ; pédagogie dédupliquait par ply | Unifier sur `firstTryCountsFromEvents` (aggregate, overview, progression) | `statsContractConsistency` (54/63) | Corrigé |
| 54/63 + 108/99/9 vs 8 lignes période | Périmètre légitime mal expliqué | Répertoire actuel vs période 30 j côte à côte | Libellés « Répertoire » / « Période » + effectifs | UI overview | Clarifié |
| Calendrier 9 vs overview 1 exercice | Périmètre légitime | Calendrier = sessions avec activité ; overview = tentatives terminées évaluables | Libellés + détail jour (entraînements / terminés / interrompus) | `activityCalendar` + UI | Clarifié |
| Fiche : interruption visible, modalité « pas de données » | Filtrage UI | Gate `completedEvaluableAttempts === 0` ignore plies d’interruptions | Afficher taux si dénominateur > 0 + « échantillon partiel » | `stats-line` modality gate | Corrigé |
| Graphiques vides / sans axes | Rendu + filtre | ≥2 buckets ; labels non dessinés ; UTC vs local | Axes SVG, 1 point suffisant, buckets locaux, série qualité | `StatsMultiSeriesChart` + `visualHistoryUxWiring` | Corrigé |

## Sources concurrentes (avant correction)

1. `firstTryCountsFromEvents` — SoT ply-dédupliquée (#180)
2. `aggregateLineModeStats` — 1 compteur / événement → **corrigé** (ply-dédup)
3. `buildOpeningProgression` — 1 compteur / événement, buckets UTC → **corrigé** (local + dédup)
4. `buildOpeningStatsOverview` — parallèle non dédupliqué → **corrigé**

## Décision produit

Ne jamais forcer l’égalité entre calendrier (volume de sessions) et « exercices terminés ».  
À périmètre **et** période **et** unité identiques → même chiffre.
