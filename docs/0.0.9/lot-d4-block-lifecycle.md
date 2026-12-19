# Lot D4 — cycle de vie des blocs historiques

## Règle

Après publication réussie d’un document, seuls les blocs que l’ancienne racine de cette clé référençait peuvent être retirés, et seulement s’ils ne sont plus référencés par aucune racine.

Une génération interrompue non liée à cette écriture reste en place. Un inventaire incomplet, une racine illisible, une restauration en cours ou un adaptateur qui reconstruit les documents ne supprime rien. La collecte lit le backend physique.

## Reprise

Un journal liste les blocs prévus. Une interruption reprend uniquement ces clés, après un nouvel inventaire. Un bloc redevenu référencé n’est pas supprimé.

## Preuves

`artifacts/mobile/lib/storage/__tests__/lotD4BlockLifecycle.test.ts`

- 40 réécritures distinctes : le document courant reste lisible et les blocs non référencés de ces réécritures sont retirés.
- Échec d’écriture de bloc ou de publication : l’ancien document reste lisible.

## Limites

La collecte ne s’applique qu’aux blocs remplacés par la clé qui vient d’être publiée. Les copies de récupération uniques ne sont pas supprimées. Aucune mesure Pixel.
