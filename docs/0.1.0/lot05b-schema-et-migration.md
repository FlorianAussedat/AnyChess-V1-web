# Lot 05B — Schéma et migration

## Version

`sqlitepreview.schema` passe de `1` à `2`. `library.schema` reste `1`. `PRAGMA user_version` reste `0`.

## Nouvelles tables

| Table | Rôle |
| --- | --- |
| `sync_meta` | `install_id`, `app_id`, `armed`, `next_seq`, `restore_epoch`, `restore_reconciled`, `pruned_seq` |
| `sync_entity_state` | Contenu courant, compteur de révisions, révisions distantes |
| `sync_outbox` | Opérations sortantes, statut, installation d’origine et époque de restauration |
| `sync_checkpoint` | Curseur de lecture et séquence d’envoi |
| `sync_conflicts` | Ensemble des versions non résolues, une ligne par contenu distinct |
| `sync_tombstones` | Suppressions datées, avec parent éventuel |

Colonne ajoutée seulement sur le runtime SQLite Preview : `game_annotations.revision`, défaut `1`. Le DDL historique de la bibliothèque n’est pas modifié, pour que les fixtures vc10 et vc11 restent lisibles. La migration Preview ajoute la colonne.

Index : `idx_sync_outbox_owner_status_seq`, `idx_sync_outbox_entity_seq`, `idx_sync_conflicts_entity`, `idx_sync_tombstones_deleted`.

## Invariants de `sync_entity_state`

- `local_revision`, `digest` et `deleted` décrivent ensemble un même contenu. Ils sont écrits ensemble.
- `local_revision = 0` et `digest` nul signifient que le contenu de ce fichier n’est pas connu.
- `revision_counter` est un compteur monotone, toujours supérieur ou égal à `local_revision`. Il numérote les nouvelles opérations et ne décrit aucun contenu.
- `remote_revision` est la plus haute révision distante connue de l’appareil.
- `base_revision` est la révision distante sur laquelle repose le contenu courant. Elle est recopiée dans les nouvelles opérations.
- Après restauration, le contenu et `base_revision` viennent du fichier restauré. `revision_counter` et `remote_revision` prennent le maximum des deux côtés.

## Migration

1. Vérifier l’identité, le propriétaire et l’intégrité sans écrire. Lire `sqlitepreview.schema`.
2. Si la valeur est `2` et que les tables existent, ne rien recréer.
3. Si la valeur est `1`, ouvrir une transaction, ajouter la colonne, créer les tables, écrire le schéma `2`.
4. Si la transaction échoue, SQLite revient à l’état précédent. Le fichier n’est pas remplacé par une base vide.
5. Un schéma futur ou inconnu est refusé.
6. Un marqueur vc5 au schéma `1` reste accepté pour le même espace et n’est pas réécrit.
7. Les lignes `sync_*` doivent appartenir au propriétaire de la base et à l’application en cours.

Une sauvegarde au schéma `1` reste lisible. La migration a lieu dans la transaction de réconciliation, après la clôture du journal de restauration du fichier.

## Échecs

- Migration interrompue : rollback, données utilisateur conservées.
- Stockage plein : erreur `sqlitepreview_storage_full`, schéma encore `1`.
- Réouverture après migration réussie : idempotente.
