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

Le lot 04 bis (#268) est intégré depuis `d885c242f5467e85e55204bdaa6a4199eec69888`. Le journal cloud atomique, la vérification des doublons et les tests permanents du lot 04 bis sont conservés. Voir [la fiabilisation](lot05b-fiabilisation.md).

## Hors périmètre

Pas de RPC Supabase, pas de publication, pas de résolution complète des conflits, pas de sauvegarde automatique, pas d’APK, pas de lot 05C.
