# Lot 05B — Compatibilité des sauvegardes

## Ce qui est sauvegardé

La sauvegarde continue de copier le fichier SQLite. Les données métier restent la référence de restauration. Une sauvegarde au schéma `2` est refusée si sa fondation de synchronisation est incomplète, appartient à un autre propriétaire ou à une autre application, ou si une projection de commentaire ne correspond pas à `moves_json`.

## Empreinte logique

- Schéma `1` : format v1 du lot 04 bis, inchangé (12 tables, 91 colonnes).
- Schéma `2` : format v2. Les 92 colonnes métier sont hachées, dont `game_annotations.revision`.
- Les 6 tables `sync_*` et leurs 58 colonnes sont exclues avec une justification par table. Une colonne inconnue sur l’une d’elles, ou un schéma `2` partiel, suspend la comparaison logique.
- Une copie enregistrée sous une autre version d’empreinte n’est pas téléchargée pour comparaison. Les copies vc4 sans empreinte gardent le parcours du lot 04 bis.

## Restauration

1. La base active est fermée.
2. Son état de synchronisation est lu sans écriture : identité d’installation, armement, séquence, opérations, conflits, tombstones.
3. `sync-reconcile.journal.json`, scellé par SHA-256, est publié dans le dossier de sauvegarde du propriétaire par fichier temporaire relu puis renommage. Le journal de restauration du fichier porte son identifiant. Un marqueur d’obligation `<base>.sync-required` est publié à côté de la base avant l’échange.
4. Le fichier est remplacé et le journal de restauration du fichier est clos.
5. La réconciliation et la migration éventuelle sont validées dans une seule transaction SQLite, avec le marqueur `restore_reconciled`.
6. Le journal de réconciliation puis le marqueur d’obligation sont supprimés, et la base est rouverte.

Au démarrage, après les journaux de fichier : si la base active a encore l’empreinte de l’original, le journal est abandonné. Sinon la réconciliation est appliquée une seule fois. Un journal vide, tronqué, étranger, ou absent alors qu’un journal de fichier le nomme, bloque l’ouverture. Une base absente n’est jamais recréée.

Résultat de la réconciliation :

- l’`install_id` et l’armement de cet appareil sont conservés ;
- le point de contrôle est invalidé ;
- une opération locale absente de la sauvegarde est réinsérée en `conflict` ;
- un même `op_id` au contenu différent garde les deux versions. La version acquittée, sinon la version envoyée, conserve son `op_id` et sa preuve ; l’autre est isolée en `conflict` ;
- une opération déjà acquittée localement reste acquittée ;
- une opération déjà envoyée revient en `retry`, jamais en `pending` ;
- une opération présente seulement dans la sauvegarde passe en `conflict` ;
- chaque version non résolue est conservée une seule fois dans `sync_conflicts`, même après plusieurs restaurations ;
- l’état d’entité décrit le contenu restauré ; le compteur de révisions, la plus haute révision distante connue et les tombstones sont fusionnés ;
- `restore_epoch` est incrémentée ;
- `next_seq` dépasse toute séquence connue des deux côtés.

La réconciliation distante complète reste un sous-lot ultérieur.

## Limite de 32 Mio

Inchangée.
