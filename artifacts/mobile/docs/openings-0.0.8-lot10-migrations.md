# Lot 10 — Migrations SQL

## Fichiers préparés (NON APPLIQUÉS)

| Fichier | Rôle |
|---------|------|
| `supabase/migrations-prepared/0.0.8-user-private-backups.sql` | Table `user_private_backups` + RLS owner-only |
| `supabase/migrations-prepared/0.0.8-publish-workspace-generation.sql` | RPC `publish_workspace_generation` (génération strictement > remote) |
| `supabase/migrations-prepared/0.0.8-replace-user-workspace-atomic.sql` | RPC `replace_user_workspace_atomic` — keep-local atomique |
| `supabase/migrations-prepared/0.0.7-user-documents-revision.sql` | Prérequis révision (lots antérieurs) |

**Important :** `publish_workspace_generation` protège la publication de la génération, **pas** le remplacement intégral. Sans `replace_user_workspace_atomic`, le client refuse keep-local (`keep_local_atomic_replace_unavailable`). Les upserts séquentiels ne sont **pas** présentés comme atomiques.

## Statut distant

**PRÉPARÉES — NON APPLIQUÉES** sur la production / le projet Supabase.
Aucune migration distante dans ce lot.

## Procédure de déploiement (documentée)

1. Relire chaque SQL dans `supabase/migrations-prepared/`.
2. Sur un projet staging : appliquer `0.0.7` (si absent) puis `0.0.8-user-private-backups` puis optionnellement `0.0.8-publish-workspace-generation`.
3. Vérifier avant/après migration dans l’app :
   - **Avant** : Mes données → message « migration non appliquée » (pas « aucune sauvegarde »).
   - **Après** : liste vide = « aucune sauvegarde » ; create / restore OK.
4. RLS 2 comptes : insert A visible A ; select/delete B sur id A → deny.
5. Génération : keep-local sur appareil A ; appareil B concurrent ne doit pas publier une génération ≤ remote (client + RPC si appliquée).
6. Ne **jamais** considérer une réponse paginée partielle comme inventaire complet (client page size 1000).

## Distinctions côté app

| Situation | Signal |
|-----------|--------|
| Aucune sauvegarde | `availability: empty` + texte « Aucune sauvegarde cloud » |
| Migration non appliquée | `schema_missing` / `migration-pending` |
| Erreur réseau | `network` |
| Quota dépassé | `quota` (413/507) |
| Accès refusé | `access-denied` (401/403/RLS) |

## Retour arrière

- Drop RPC `publish_workspace_generation` puis table `user_private_backups` uniquement.
- `user_documents` intact ; sync live inchangé.
