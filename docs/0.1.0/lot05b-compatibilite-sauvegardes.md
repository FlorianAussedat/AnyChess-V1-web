# Lot 05B — Compatibilité des sauvegardes

## Ce qui est sauvegardé

La sauvegarde continue de copier le fichier SQLite. Les données métier restent la référence de restauration.

## Empreinte logique

Les tables `sync_*` sont exclues de l’empreinte. Un changement technique seul ne crée pas une nouvelle sauvegarde logique. Une modification de dossier, de partie ou d’annotation change l’empreinte.

La version du digest passe à `2` parce que `game_annotations.revision` entre dans le calcul lorsqu’elle existe. Une ancienne ligne sans cette version reste comparable par téléchargement, comme au lot 04.

## Restauration

Avant le remplacement, l’appareil capture :

- son `install_id` ;
- les opérations encore `pending`, `in_flight`, `retry`, `conflict` ou `blocked`.

Après restauration :

- le fichier migre s’il est encore au schéma `1` ;
- l’`install_id` de cet appareil est rétabli, même si la sauvegarde vient d’un autre appareil ;
- les curseurs sont invalidés ;
- une opération `in_flight` redevient `pending` ;
- une opération locale encore en attente, absente du fichier restauré, est réinsérée en `conflict` et conservée dans `sync_conflicts`. Elle n’est pas effacée en silence ;
- les opérations déjà acquittées dans la sauvegarde ne sont pas rejouées par ce lot, faute de transport.

Une restauration ne republie pas l’ancien état. La réconciliation distante complète reste un sous-lot ultérieur.

## Limite de 32 Mio

Inchangée. Aucune mesure de 50 000 parties n’est produite ici.
