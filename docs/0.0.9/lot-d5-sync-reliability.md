# Lot D5 — fiabilité de synchronisation

## Défauts reproduits

- Deux moteurs dans le même processus partageaient un verrou global. Le second ne listait pas les documents distants, et le test concurrent restait bloqué jusqu’à l’annulation de la suite.
- Une connexion abandonnée gardait le verrou de connexion. Une nouvelle tentative immédiate était refusée.
- L’ouverture impossible du journal de score local était classée `local_storage` et arrêtait la synchronisation documentaire, avant même le contrôle des RPC de score.
- Les sauvegardes internes incluent `anychess.cloud.workspaceGeneration.v1`. Les assertions qui exigeaient uniquement les 24 clés fixes ne décrivaient plus l’inventaire réel.

## Correctifs

- Le verrou d’opération est propre à chaque espace de stockage. Deux clients indépendants peuvent synchroniser en parallèle. Le même espace reste exclusif.
- Une nouvelle connexion libère le verrou de la tentative abandonnée. La réponse tardive ne publie pas le compte précédent.
- Une panne locale du journal de score laisse la synchronisation documentaire se terminer. L’état `scoreStoreUnavailable` est distinct de `scoreSchemaPending`, qui reste réservé aux RPC absentes.
- Les tests d’inventaire exigent la clé de génération en plus des clés synchronisables fixes.

## Preuves

`artifacts/mobile/lib/cloud/__tests__/lotD5SyncReliability.test.ts` couvre SYN-01 à SYN-08, plus l’indisponibilité du journal local.

Les tests ciblés suivants passent aussi : convergence HTTP conditionnelle, reprise après abandon, résilience de synchronisation, restauration volumineuse et quota.

## Limites

- Ces preuves sont des simulations Node. Elles ne mesurent pas un Pixel et ne qualifient pas une mise à jour Android.
- Les sauvegardes internes réutilisent une copie identique. Une copie dont l’état métier est unique n’est pas supprimée pour respecter un plafond.
- Aucune compilation APK, aucune fusion, aucune migration Supabase de production, drapeaux SQLite toujours désactivés.
