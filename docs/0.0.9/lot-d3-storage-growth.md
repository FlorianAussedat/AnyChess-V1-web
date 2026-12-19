# Lot D3 — croissance du stockage

## Reproduction

Mille écritures identiques d’un document partagé réutilisent le même bloc.
Quarante réécritures distinctes laissent 1 bloc référencé et 39 blocs non référencés. La croissance vient des versions remplacées, pas des écritures identiques.

## Décision

- Les écritures identiques restent dédupliquées.
- Le plan de rétention des sauvegardes internes reste en lecture seule. Une copie unique n’est pas supprimée seulement parce qu’elle est ancienne.
- L’inventaire des blocs peut être calculé. Ce lot ne retire aucun bloc. La collecte est le lot D4.

## Preuves

`artifacts/mobile/lib/storage/__tests__/lotD3StorageGrowth.test.ts`

## Limites

La maîtrise de la croissance après réécritures distinctes est le lot D4. Aucune donnée utilisateur réelle n’est supprimée ici.
