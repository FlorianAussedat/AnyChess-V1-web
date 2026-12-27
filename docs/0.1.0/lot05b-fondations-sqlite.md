# AnyChess 0.1.0 — Lot 05B : fondations SQLite

SHA de départ : `0fe20700b4f5f688a13a06f898d161978a01d3c2`, tête de `major-update/0.1.0` après la fusion de #267.

Ce lot ajoute les fondations locales de la synchronisation. Il n’ouvre aucun transport distant. `cloudSyncDisabled` reste vrai. Le runtime SQLite Preview continue de refuser `CloudSyncEngine.sync`.

## Architecture implémentée

- Une base neuve est créée directement au schéma produit `2`.
- Une base vc5 au schéma `1` migre à l’ouverture. L’échec laisse le fichier d’origine.
- Les tables techniques de synchronisation sont admises par le garde. Une table inattendue reste refusée.
- L’outbox n’enregistre une opération que si la fondation locale est armée. Par défaut, elle est désarmée.
- Le store produit de la bibliothèque écrit le dossier, la partie et le commentaire de coup. Le commentaire vit dans `games.moves_json` et, pour la lecture PGN, dans `game_sources.raw_pgn`. `game_annotations` en est la projection durable, écrite dans la même transaction.
- Preview et Dev restent deux espaces. L’identifiant d’application est enregistré dans `sync_meta`.

## Activation

`armLocalSyncFoundation` est réservé aux tests et aux environnements contrôlés. Ce n’est pas un réglage produit. Même armée, la fondation ne publie rien.

Les modifications faites avant l’armement n’ont pas d’entrée d’outbox. La première publication future devra photographier l’état local existant. Une base vide ne publie aucune suppression.

## Lot 04 bis

Au moment de ce lot, aucune branche ni PR de lot 04 bis n’était ouverte. Les fichiers partagés restent :

- `schemaGuard.ts`
- `sqliteCloudLogicalDigest.ts`
- `guestSnapshotValidate.ts`
- `guestBackupSession.ts`
- `sqliteCloudBackupSession.ts`
- `sqliteCloudRestoreProtocol.ts`

Le lot 05B ne doit pas être fusionné avant que les protections du lot 04 bis soient intégrées et que leur compatibilité soit vérifiée. Le digest logique passe à la version 2 et inclut `game_annotations.revision` lorsqu’elle existe. Les tables techniques sont exclues de cette empreinte.

## Hors périmètre

Pas de RPC Supabase, pas de publication, pas de résolution complète des conflits, pas de sauvegarde automatique, pas d’APK, pas de lot 05C.
