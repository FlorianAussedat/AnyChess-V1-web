# Migrations Supabase manquantes — validation isolée et déploiement sécurisé

**Date :** 2026-12-19  
**Projet production :** `zqfxnzwtptepulmgpxhb`  
**Statut :** préparé, **non appliqué**. Aucune écriture DDL / DML production.

Ne jamais appliquer sans GO explicite de Florian, distinct du GO candidate vc32.

## 1. Objets absents (sonde anonyme lecture seule)

Voir [v009-production-rpc-readonly.json](./v009-production-rpc-readonly.json).

| Objet | Production | Fichier préparé |
| --- | --- | --- |
| `user_documents` + `revision` | Présents (401 anon) | déjà en place ; `0.0.7` seulement si l’admin trouve la colonne absente |
| `user_private_backups` | Absent | `supabase/migrations-prepared/0.0.8-user-private-backups.sql` |
| `publish_workspace_generation` | Absent | `0.0.8-publish-workspace-generation.sql` |
| `replace_user_workspace_atomic` | Absent | `0.0.8-replace-user-workspace-atomic.sql` |
| communauté Lot 11 | Absent | `0.0.8-community-repertoires.sql` |
| score 13D | Absent | `20261211215014_opening_score_events.sql` puis `20261211222759_opening_score_workspace_replace.sql` |
| bibliothèque Lot 06 | Absent | `20261218120000_library_sync_events.sql` |

Une confirmation admin `information_schema` / `pg_catalog` reste obligatoire juste avant toute fenêtre DDL. La sonde n’utilise ni MCP ni `service_role`.

## 2. Validation isolée (hors production)

1. Refuser tout environnement dont une URL pointe vers `zqfxnzwtptepulmgpxhb`.
2. Base jetable locale : `bash scripts/preview-vc32-isolated-migrations.sh`.
3. Contrat bibliothèque déjà existant : `bash scripts/library-sync-postgres-check.sh`.
4. Recette GoTrue + PostgREST Docker, si disponible : `bash scripts/lot13d-auth-rest-local.sh` puis `bash scripts/library-sync-auth-rest-local.sh`.
5. GitHub Actions isolé : workflow `Library Sync Isolated Supabase` (contrat Lot 13D Docker + smoke bibliothèque) — jamais la production.

Critères : RLS deux owners, append/pull idempotents, génération incorrecte refusée, aucun GRANT `anon`, production inchangée.

Résultat 2026-12-19 sur cette VM : PostgreSQL 16 local, sans Docker. Les deux scripts locaux sont **OK**. Preuve : [v009-isolated-migrations-validation.json](./v009-isolated-migrations-validation.json). Les recettes Docker GoTrue n’ont pas été relancées ici.

## 3. Ordre de déploiement production (si GO)

0. Confirmation admin + snapshot / `pg_dump` hors instance. Noter opérateur et horodatage.
1. `0.0.7-user-documents-revision.sql` uniquement si `revision` est réellement absente.
2. `0.0.8-user-private-backups.sql` — débloque les sauvegardes cloud.
3. `0.0.8-publish-workspace-generation.sql`
4. `0.0.8-replace-user-workspace-atomic.sql`
5. `0.0.8-community-repertoires.sql`
6. `20261211215014_opening_score_events.sql`
7. `20261211222759_opening_score_workspace_replace.sql` — ne pas inverser 6/7.
8. `20261218120000_library_sync_events.sql` — seulement avec un GO SQLite SYNC distinct. Inutile tant que `PREVIEW_LIBRARY_SQLITE_SYNC` reste OFF.

Après chaque fichier : recharger le cache PostgREST (`NOTIFY pgrst, 'reload schema'`), re-sonder en lecture seule, tester RLS avec deux comptes fictifs. Stopper au premier échec.

Les fichiers préparés révoquent `anon` et accordent explicitement `authenticated`. Depuis le changement Data API (tables non exposées automatiquement), vérifier aussi les GRANT et le réglage d’exposition du projet avant de déclarer une table joignable. RLS seule ne suffit pas.

## 4. Compatibilité vc31 / vc32

| Client | Avant migrations | Après backups + score, SQLite SYNC OFF |
| --- | --- | --- |
| Preview vc31 | Backup local corrigé seulement dans vc32. Sync documents possible côté vc32 même si RPC score absentes. | Peut lister les backups cloud ; score cloud encore dépendant du client |
| Preview vc32 | Documents sync ; score local ; backups cloud « migration non appliquée » | Documents + score ; backups privés |
| SQLite bibliothèque | Flags OFF | Flags OFF ; RPC bibliothèque non appelées |

Ne pas activer SQLite pour « tester » une migration. Ne pas effacer `user_documents`.

## 5. Récupération

1. Stopper tout DDL suivant.
2. Restaurer le snapshot.
3. Vérifier l’absence d’objets partiels (`user_private_backups`, `opening_score_*`, `library_sync_*`, RPC associées).
4. Ne pas réparer à la main les lignes production sans revue.

## Verdict

**GO** validation isolée + runbook.  
**NO GO** application production sans GO Florian. Production inchangée.
