# AnyChess 0.1.0 — Lot 05C : proposition Supabase

Fichiers locaux non appliqués, rangés hors de `supabase/` pour qu’aucun outil ni workflow ne les prenne pour une migration :

- [`anychess_sync_v1.sql`](lot05c-supabase/anychess_sync_v1.sql) : création.
- [`anychess_sync_v1_disable.sql`](lot05c-supabase/anychess_sync_v1_disable.sql) : coupure d’urgence sans perte.
- [`anychess_sync_v1_rollback.sql`](lot05c-supabase/anychess_sync_v1_rollback.sql) : suppression, refusée si des entités existent.

## Modèle de données

```mermaid
erDiagram
  auth_users ||--o{ spaces : possede
  spaces ||--o{ installations : enregistre
  spaces ||--o{ entities : contient
  spaces ||--o{ receipts : acquitte
  spaces ||--o{ anchors : ancre
  entity_kinds ||--o{ entities : type
```

| Table | Clé | Contenu |
| --- | --- | --- |
| `entity_kinds` | `entity_kind` | Rang de lecture, versions de charge admises, recréation autorisée |
| `spaces` | `(user_id, app_id)` | `space_epoch`, `head`, `floor`, `live_count`, `bytes_used`, `quota_bytes`, `chain`, `floor_anchor`, `state_hash` |
| `installations` | `(user_id, app_id, install_id)` | Génération, état, mode, `restore_epoch`, curseur, `settled_seq`, `receipt_floor`, suivi du snapshot, compteur de suppressions |
| `entities` | `(user_id, app_id, entity_kind, entity_id)` | Révision, `change_seq`, `deleted`, version, charge texte, empreinte binaire, installation d’origine, ancre, parent |
| `receipts` | `(user_id, app_id, op_id)` | Empreinte de l’enveloppe, résultat, révision, installation, `seq` |
| `anchors` | `(user_id, app_id, seq)` | Ancres des curseurs remis aux clients |

Écarts avec les noms de travail 05A : `sync_tombstones` est fusionné dans `entities`, et `sync_ops` devient `receipts`, sans copie de charge. Cela évite de stocker deux fois chaque partie.

### Index

| Index | Usage |
| --- | --- |
| `entities_change_idx` unique `(user_id, app_id, change_seq)` | Lecture incrémentale |
| `entities_snapshot_idx (user_id, app_id, rank, entity_id)` | Récupération complète |
| `entities_parent_idx (user_id, app_id, parent_kind, parent_id)` | Contrôle des enfants avant suppression |
| `entities_tombstone_idx (updated_at) where deleted` | Compactage |
| `receipts_created_idx (created_at)` | Compactage |

### Contraintes

`app_id` limité à `preview` et `dev` ; `floor <= head` ; révision positive ; tombstone sans charge ; charge d’au plus 1 Mio ; empreinte de 32 octets ; `mode` présent seulement en réconciliation ; `reason` présent seulement pour un conflit. Toutes les clés étrangères cascadent depuis `auth.users`.

## Isolation

1. Les tables vivent dans le schéma privé `anychess_sync`, non exposé par l’API. `anon` et `authenticated` n’ont aucun droit sur elles.
2. Les six façades publiques sont en `SECURITY INVOKER` et exécutables seulement par `authenticated`.
3. Les fonctions privilégiées sont dans le schéma privé, avec `search_path` vide. Elles appartiennent au rôle `anychess_sync_writer`, qui ne contourne pas RLS.
4. RLS est actif sur chaque table. Les politiques limitent ce rôle aux lignes de l’utilisateur authentifié, en lecture et en écriture.
5. L’identité vient du JWT. Les utilisateurs anonymes sont refusés.
6. Chaque requête filtre `app_id`. Les clés primaires incluent `app_id`. Un curseur d’un autre espace est refusé grâce à `space_epoch`.

Limite assumée : Preview et Dev partagent le même compte. `app_id` sépare les espaces métier et empêche un mélange accidentel, mais ce n’est pas une frontière de sécurité contre le titulaire du compte lui-même.

## Migrations et réversibilité

| Étape | Contenu | Retour |
| --- | --- | --- |
| 1 | Création du schéma, des tables, du rôle et des RPC dans une transaction | `rollback` tant qu’aucune entité n’existe |
| 2 | Planification de `anychess_sync.compact()` une fois par jour | Désactiver la tâche |
| 3 | Ajout de types d’entités par les lots suivants | Retirer le type s’il est inutilisé |

La création est additive. Elle ne lit ni ne modifie `user_documents`, `sqlite_cloud_backups` ou `storage`.

Après mise en service, le retour normal est `disable` : les RPC deviennent inaccessibles, les données restent, les outbox locales attendent. La suppression définitive demande un export préalable.

## Maintenance

`anychess_sync.compact()` n’est appelable que par l’administrateur. Elle parcourt les espaces avec `SKIP LOCKED` et refuse une rétention inférieure à 180 jours. Sur un grand parc, il faudra la découper par tranches d’espaces.

## Points à vérifier sur un vrai Supabase

- Création du rôle `anychess_sync_writer` par le rôle `postgres` de Supabase. Vérifié localement avec un rôle non superutilisateur.
- Lecture de `request.jwt.claims` telle que PostgREST la transmet.
- Délai maximal des requêtes PostgREST pour un lot de 2 Mio.
- Rapport des advisors de sécurité et de performance.
