# Déploiement RPC bibliothèque — production (préparé, non appliqué)

**Date :** 2026-12-18  
**Projet :** `zqfxnzwtptepulmgpxhb`  
**Statut :** runbook seulement. Aucune écriture DDL / DML sur la production.

Ne jamais appliquer sans GO explicite de Florian.

## 1. État lu le 2026-12-18 (lecture seule)

Sonde PostgREST anonyme : [v009-production-rpc-readonly.json](./v009-production-rpc-readonly.json). Recette Pixel vc31 : [v009-pixel-vc31-backup-sync.md](./v009-pixel-vc31-backup-sync.md).

| Objet | Observation |
| --- | --- |
| `user_documents` | Présente (`42501` pour `anon`) |
| Tables Lot 10/11 (`user_private_backups`, communauté, révisions) | Absentes du cache de schéma (`PGRST205`) |
| Tables / RPC score 13D | Absentes (`PGRST205` / `PGRST202`) |
| Tables / RPC bibliothèque Lot 06 | Absentes (`PGRST205` / `PGRST202`) |

Une confirmation admin (`pg_catalog` / `information_schema`) reste obligatoire juste avant toute fenêtre DDL. Cette sonde n’utilise ni MCP ni `service_role`.

Les migrations 0.0.8 Lot 10/11 sont documentées **préparées, non appliquées** : [lot10-migrations](../../artifacts/mobile/docs/openings-0.0.8-lot10-migrations.md). Le score 13D est documenté de même : [lot13d/supabase-deployment.md](../lot13d/supabase-deployment.md).

## 2. Prérequis avant d’appliquer le SQL bibliothèque

1. GO Florian distinct (application production).
2. Snapshot / `pg_dump` hors instance.
3. Confirmer en admin la présence de `user_documents` et de `anychess.cloud.workspaceGeneration.v1`.
4. Décider l’ordre des migrations 0.0.8 encore absentes **avant** le SQL bibliothèque, si les clients vc30 doivent retrouver backups / keep-local / score. Les RPC bibliothèque ne dépendent pas des tables score, mais `append/pull_library_sync_events` lisent la génération workspace dans `user_documents`.
5. Recette isolée déjà verte : Actions [50248006156](https://github.com/FlorianAussedat/AnyChess-V1-web/actions/runs/50248006156) (`owners:2`, `events:75`, `production:false`).

## 3. Ordre proposé (si GO production)

Après confirmation admin des prérequis `user_documents` :

1. Si Lot 10/11 toujours absents et que l’on veut le comportement vc30 complet : appliquer d’abord les fichiers 0.0.8 préparés, dans l’ordre documenté Lot 10 puis Lot 11.
2. Si le score cloud 13D doit fonctionner : `20261211215014_opening_score_events.sql` puis `20261211222759_opening_score_workspace_replace.sql`.
3. Bibliothèque : `supabase/migrations-prepared/20261218120000_library_sync_events.sql`.

Ne pas inverser 3 avant ses prérequis `user_documents`. Ne pas appliquer 3 « pour tester » sans snapshot.

## 4. Compatibilité des anciennes versions

| Client | Après application **uniquement** du SQL bibliothèque | Après flags Preview SYNC encore OFF |
| --- | --- | --- |
| Preview vc30 distribuée (`com.anychess.preview`) | N’appelle pas `append/pull_library_sync_events`. Continue le blob KV `gameLibrary`. | Inchangé |
| Preview ≤ vc29 | Idem : pas d’appel RPC bibliothèque | Inchangé |
| Candidate V0.0.9 flags OFF | N’appelle pas les RPC bibliothèque (sonde `library_sync_flag_off`) | Chemin KV historique |
| Candidate V0.0.9 flags SYNC ON + bibliothèque `sqlite_v1` | Appelle les RPC ; HTTP 404 → `schema_missing` tant que le SQL n’est pas appliqué | Nécessite migration réelle **et** RPC |
| Stable / Dev | Pas d’activation SQLite bibliothèque | Inchangé |

Ajouter `library_sync_events` est **additif**. Un ancien client ne doit pas perdre le blob KV. Risque réel plus tard : un appareil migré `sqlite_v1` suspend le blob KV ; un second appareil resté en vc30 continue le blob. Cette divergence n’apparaît qu’après activation migrate+sync, pas après le seul DDL.

Les RPC score absentes restent un écart **déjà vrai pour vc30** (13D). Une candidate V0.0.9 hérite du même écart tant que 13D n’est pas appliqué. Ce n’est pas introduit par Lot 06.

## 5. Tests après application (compte fictifs uniquement)

- Deux owners : isolation 403 / pages vides croisées
- Pagination ≤ 50, reprise curseur
- Même révision + digest divergent → conflit
- Génération workspace incorrecte → refus
- Ancien client documents-only : sync blob `gameLibrary` toujours possible
- Aucune lecture `anon` de `library_sync_events`

## 6. Récupération

1. Stopper tout DDL suivant.
2. Restaurer le snapshot.
3. Vérifier l’absence d’objets `library_sync_*` partiels.
4. Ne pas « réparer » à la main les lignes d’événements en production sans revue.

## Verdict

**GO** runbook + compatibilité anciens clients (additif, vc30 n’appelle pas ces RPC).  
**NO GO** application production sans GO Florian. Production inchangée le 2026-12-18.
