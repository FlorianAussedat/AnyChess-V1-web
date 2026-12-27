# Lot 05B — Schéma et migration

## Version

`sqlitepreview.schema` passe de `1` à `2`. `library.schema` reste `1`. `PRAGMA user_version` reste `0`.

## Nouvelles tables

| Table | Rôle |
| --- | --- |
| `sync_meta` | `install_id`, `app_id`, `armed`, `next_seq` |
| `sync_entity_state` | Révision locale, révision distante connue, empreinte, suppression |
| `sync_outbox` | Opérations sortantes et leur statut |
| `sync_checkpoint` | Curseur de lecture et séquence d’envoi |
| `sync_conflicts` | Deux versions conservées |
| `sync_tombstones` | Suppressions datées, avec parent éventuel |

Colonne ajoutée seulement sur le runtime SQLite Preview : `game_annotations.revision`, défaut `1`. Le DDL historique de la bibliothèque n’est pas modifié, pour que les fixtures vc10 et vc11 restent lisibles. La migration Preview ajoute la colonne.

Index : `idx_sync_outbox_owner_status_seq`, `idx_sync_tombstones_deleted`.

## Migration

1. Lire `sqlitepreview.schema`.
2. Si la valeur est `2` et que les tables existent, ne rien recréer.
3. Si la valeur est `1`, ouvrir une transaction, ajouter la colonne, créer les tables, écrire le schéma `2`.
4. Si la transaction échoue, SQLite revient à l’état précédent. Le fichier n’est pas remplacé par une base vide.
5. Un schéma futur ou inconnu est refusé.
6. Un marqueur vc5 au schéma `1` est accepté pendant la migration, puis réécrit au schéma `2`.

Une sauvegarde au schéma `1` reste lisible. La restauration migre ensuite le fichier ouvert.

## Échecs

- Migration interrompue : rollback, données utilisateur conservées.
- Stockage plein : erreur `sqlitepreview_storage_full`, schéma encore `1`.
- Réouverture après migration réussie : idempotente.
