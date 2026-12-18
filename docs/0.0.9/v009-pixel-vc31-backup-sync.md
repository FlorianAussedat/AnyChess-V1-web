# Recette Pixel Preview 0.0.9 vc31 — sauvegarde, sync, backups cloud

**Date :** 2026-12-18  
**APK recettée :** Preview 0.0.9 vc31, SHA `0fe70aad`, SQLite compile-time OFF  
**Données Pixel :** 93 lignes d’ouverture, 516 tentatives, 8 parties — à conserver.  
**Production Supabase :** `zqfxnzwtptepulmgpxhb` — lecture seule uniquement. Aucune migration appliquée.

## 1. Sauvegarde locale

Erreur Pixel :

`export_self_invalid:business-invalid:attempt-at:anychess.openingStats.batch.2026-12.v1`

Cause : `validateBackupBusinessDocs` exigeait `event.at`. Le schéma persisté `OpeningMoveAttemptEvent` définit `atIso` et `atMs`. Les fixtures Lot 09 utilisaient le champ historique `at`, donc l’auto-contrôle d’export n’avait jamais vu le schéma réel.

Correctif : accepter `atIso` + `atMs` fini, et encore `at` pour d’anciens exports. Aucune tentative n’est réécrite ni supprimée.

Test : aller-retour create → decode → restore avec historique `2026-12` non vide ; les ids d’origine sont relus après restore.

## 2. Synchronisation

Cause exacte, reproduite contre un remote qui imite la production :

1. `user_documents` est présente, y compris `revision` (sonde : HTTP 401, pas `PGRST204`).
2. Après la synchro documents, Preview appelle toujours `pull_opening_score_events`.
3. La production répond `HTTP 404` / `PGRST202` : la RPC est absente.
4. Le client lève `schema_missing`. `lastSyncedAt` reste vide.
5. Mes données mappe alors `schema_missing` vers « Le service de synchronisation doit être mis à jour », avec « Aucune synchronisation réussie pour l’instant ».

Les documents locaux peuvent déjà avoir été poussés avant l’échec score. Le statut global restait `error`.

Les RPC bibliothèque absentes ne sont **pas** la cause : `PREVIEW_LIBRARY_SQLITE_SYNC` est OFF, donc `append/pull_library_sync_events` ne sont pas appelées.

Correctif client, sans DDL production : si le transfert score reçoit `schema_missing`, la synchro documents se termine, le score reste local, et Mes données n’annonce pas « Données et score synchronisés ». Un libellé indique que le score cloud attend la migration.

La sonde production n’a pas de session utilisateur Pixel. La cause ci-dessus est celle du client vc31 face au schéma production lu en anonyme. Les journaux appareil n’étaient pas disponibles sur cette VM.

## 3. Sauvegardes cloud

Mes données affiche « Migration cloud non appliquée » parce que `user_private_backups` est absente (`PGRST205`). Ce n’est pas un défaut de listing local.

## 4. Migrations manquantes — déploiement préparé, non appliqué

Sonde : [v009-production-rpc-readonly.json](./v009-production-rpc-readonly.json). Confirmation admin `information_schema` / `pg_catalog` obligatoire avant toute fenêtre DDL.

| Ordre | Fichier | Objets | Requis pour |
| --- | --- | --- | --- |
| 0 | confirmation admin + snapshot / `pg_dump` hors instance | — | toute écriture |
| 1 | `supabase/migrations-prepared/0.0.7-user-documents-revision.sql` | colonne `user_documents.revision` | déjà inférée présente ; n’appliquer que si l’admin la trouve absente |
| 2 | `supabase/migrations-prepared/0.0.8-user-private-backups.sql` | `user_private_backups` + RLS | sauvegardes cloud |
| 3 | `supabase/migrations-prepared/0.0.8-publish-workspace-generation.sql` | RPC `publish_workspace_generation` | keep-local / génération |
| 4 | `supabase/migrations-prepared/0.0.8-replace-user-workspace-atomic.sql` | RPC `replace_user_workspace_atomic` | remplacement atomique |
| 5 | `supabase/migrations-prepared/0.0.8-community-repertoires.sql` | tables communauté | Lot 11 |
| 6 | `supabase/migrations-prepared/20261211215014_opening_score_events.sql` | table + append/pull score | sync score |
| 7 | `supabase/migrations-prepared/20261211222759_opening_score_workspace_replace.sql` | stage/replace score | restore A/B/C avec score |
| 8 | `supabase/migrations-prepared/20261218120000_library_sync_events.sql` | journal bibliothèque | seulement après GO SQLite SYNC |

Ne pas inverser 6 avant 7. Ne pas appliquer 8 tant que SQLite SYNC reste OFF. Chaque étape : RLS deux comptes fictifs, puis lecture seule du cache de schéma.

**NO GO** application production sans GO Florian distinct. Pas d’écriture `service_role` depuis cette passe.

## 5. Hors périmètre de cette passe

- Pas d’activation SQLite.
- Pas de nouvelle APK.
- Pas d’effacement des données Pixel.
- Pas de merge, pas de `publish_release=true`.
