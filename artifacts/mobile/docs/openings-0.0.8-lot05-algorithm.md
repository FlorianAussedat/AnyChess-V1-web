# Algorithme intelligent — documentation Lot 05

Source de vérité : `artifacts/mobile/lib/openingRevision/*`  
Surface UI : `lib/openingTraining` (projection, **pas** un second moteur).

## Intervalles SRS

`OPENING_SRS_INTERVAL_DAYS = [1, 3, 7, 14, 30, 60, 90]`  
Avancement uniquement sur réussite indépendante (parfaite) avec écart ≥ 18 h et pas avant `nextDueAtIso`.

## Priorités (plan soft)

1. Overdue (`nextDue` < aujourd’hui − 1 j)
2. Due (dans la fenêtre due / status `due`)
3. Fragile (révélations / aides récentes)
4. Near-due (≤ 2 j)
5. Reste (fallback)
6. Nouveautés / jamais évaluées (`new-line`) — mix cible 25 %

Sous pression de retard massive : nouveautés ≤ 1 slot / note `overdue-pressure`.

## Après le plan

`pickNextIntelligentLive` recalcule les buckets — **jamais** de bascule silencieuse en tirage plat.

## Exemples chiffrés

| Situation | Effet |
|-----------|-------|
| 12 dues dont 4 en retard + 20 new | Plan priorise 4 overdue puis dues ; ~25 % new sauf `overdue-pressure` |
| 0 due, 8 fragiles | Note `no-due` ; recommandations fragile / consolidate |
| 200 Maróczy + 5 autres, toutes dues | Intelligent : échéance/difficulté d’abord ; random seul force familles équiprobables |
| Ligne désactivée Lot 03 | Absente du pool → absente des compteurs / CTA |

## Matrice recommandations → codes UI

| `OpeningSelectionReason` | `TrainingReasonCode` |
|--------------------------|----------------------|
| overdue | overdue-days |
| due | due-today |
| near-due | near-due |
| fragile | fragile |
| frequent-errors | frequent-errors |
| recent-reveal | recent-reveal |
| new-line | activated-never-evaluated |
| fallback | consolidate / recent-assisted |

## Apprentissage

Suggestions `buildLearningSuggestions` : dossier récent, commencée non acquise, non travaillée, connue non activée. **Aucune activation automatique.**
