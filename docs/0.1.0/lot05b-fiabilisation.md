# Lot 05B — Fiabilisation

SHA contre-audité : `30aef82f2668a079a4f1fd4c599a899554ce8a3c`.

La PR #268 du lot 04 bis n’est pas fusionnée dans `major-update/0.1.0`. La branche 05B n’est donc pas réalignée. Le réalignement et l’adaptation exhaustive du digest du lot 04 bis au schéma 2 restent à faire après cette fusion.

## Perte de mutation après restauration

Avant : une opération pending révision 1 est sauvegardée. Une modification regroupée garde le même `op_id` et passe en révision 2. Après restauration, seule la révision 1 restait, sans conflit.

Après : le même `op_id` est comparé au contenu. Si la charge, l’empreinte, la révision, le type ou l’entité divergent, les deux versions sont conservées dans `sync_conflicts` et l’opération passe en `conflict`.

## Collision de séquence

Avant : après réinsertion d’une opération préservée à la séquence 2, `next_seq` restait 2. La mutation suivante échouait avec `UNIQUE constraint failed: sync_outbox.owner_id, sync_outbox.app_id, sync_outbox.seq`.

Après : une séquence déjà prise est réattribuée, les doublons sont renumérotés, et `next_seq` avance au-delà de toute séquence utilisée. Trois mutations après restauration restent uniques.

## Réconciliation durable

Le journal `*.sync-reconcile.json` est écrit avant le remplacement. La réconciliation locale et cloud a lieu avant la fin de la restauration. Le démarrage reprend ce journal après la reprise des fichiers. Les interruptions après capture, après remplacement et après réconciliation sont rejouées par un processus tué, puis deux reprises.

## Limites

- Le lot 04 bis n’est pas encore dans la branche officielle. Ses tests permanents et son digest v1 ne sont pas encore rejoués sur cette branche.
- Aucune mesure appareil, aucune APK, aucun transport distant.
- Expo Legacy ne garantit pas `fsync` en cas de coupure électrique. Le journal de réconciliation suit la même limite que les journaux de sauvegarde.

## Décision

**NO-GO fusion** de #269. La PR reste en brouillon.
