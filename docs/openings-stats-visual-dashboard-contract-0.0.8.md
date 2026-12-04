# Contrat statistique unique — ouvertures 0.0.8

## Formules

| Métrique | Formule | Unité | Exclusions |
|----------|---------|-------|------------|
| Précision 1er essai | positions correctes au 1er essai / positions évaluables | plies dédupliqués (session+ligne+ply) | événements techniques |
| Réussite sans aide | (parfaites + après correction) / exercices terminés évaluables | tentatives ligne | interruptions |
| Réussite parfaite | parfaites / exercices terminés évaluables | tentatives ligne | interruptions |
| Lignes découvertes | états pédagogiques ≠ non travaillé | lignes distinctes | — |
| Lignes travaillées (période) | lignes distinctes touchées sur la période | lignes | — |
| Volume calendrier | sessions avec activité (y compris interruptions avec coups) | sessions | sessions vides |

## Résultats d’exercice (exclusifs)

Priorité : révélation > aide > correction > parfaite.  
Interruptions = gris visuel, **pas** une 5ᵉ catégorie terminée.

## Règles

- Dénominateur 0 → aucune note (pas 0 % / 0/0).
- Petit échantillon → privilégier effectifs (`1/1`) plutôt qu’un grand %.
- Ne jamais inventer d’historique.
- À période + périmètre + unité identiques → compteurs identiques.
- Calendrier (sessions) ≠ exercices terminés (tentatives) — périmètres différents.

## Exemple chiffré

54/63 ≈ 86 % précision 1er essai.  
9 sessions d’activité dont 1 exercice terminé et 8 interruptions → calendrier 9, overview « terminés » 1.
