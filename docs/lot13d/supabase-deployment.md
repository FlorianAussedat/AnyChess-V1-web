# Lot 13D — Déploiement Supabase (préparé, non appliqué en production)

**Ne jamais appliquer ces migrations sur la production sans autorisation explicite de Florian.**  
Ce document décrit la procédure pour une instance **staging explicitement autorisée** ou une future fenêtre de migration.

Pour l’instance hébergée, suivre le [rapport de préparation production](supabase-production-readiness.md), qui décrit aussi les dépendances absentes et les contrôles de droits.

## 1. Prérequis

- Instance Supabase / Postgres avec les migrations Lot 10/11 déjà présentes :
  - `user_documents` + révisions conditionnelles
  - `0.0.8-user-private-backups.sql`
  - `0.0.8-publish-workspace-generation.sql`
  - `0.0.8-replace-user-workspace-atomic.sql`
  - `0.0.8-community-repertoires.sql`
- Accès admin lecture seule pour vérifications préalables
- Sauvegarde logique / snapshot du projet **avant** toute écriture DDL
- Clients Preview **vc29+** déjà déployés auprès des testeurs (compatibilité ancients clients)

## 2. Vérifications en lecture seule

Sur l’instance cible, avant DDL :

1. Confirmer l’existence des tables / RPC Lot 10–11 (documents, backups privés, génération, communauté).
2. Compter `user_documents`, `user_private_backups`, publications communautaires.
3. Vérifier qu’aucune table `opening_score_*` n’existe encore (ou documenter l’état si partielle).
4. Noter les versions Preview / Dev réellement installées chez les testeurs.

## 3. Ordre exact des migrations

Après les migrations historiques 0.0.8 Lot 10/11 :

1. `supabase/migrations-prepared/20261211215014_opening_score_events.sql`
2. `supabase/migrations-prepared/20261211222759_opening_score_workspace_replace.sql`

Ne pas inverser. Ne pas appliquer la 2 sans la 1.

## 4. Sauvegarde préalable du serveur

- Snapshot projet Supabase **ou** `pg_dump` des schémas `public` / `auth` concernés
- Conserver le dump hors du volume de l’instance
- Noter le timestamp et l’opérateur

## 5. Tests après chaque étape

### Après `20261211215014_opening_score_events.sql`

- RLS : un compte A ne lit / n’écrit pas les événements de B
- RPC append / pull paginés : pages ≤ 250, refus génération incorrecte
- Mutations directes table score refusées pour `authenticated`
- Ancien client documents-only : sync documents OK ; score local inchangé

### Après `20261211222759_opening_score_workspace_replace.sql`

- `stage_opening_score_replace` + `replace_workspace_with_score` atomiques
- Ancien `replace_user_workspace_atomic` → HTTP 409 dès qu’un journal existe
- Préparations expirées nettoyées à la prochaine préparation
- Décisions A/B/C côté app Preview vc30+
- Communauté : CAS → HTTP 409 (`PT409`), signalements privés, pas d’exposition score/SRS

Scripts locaux de référence (jetables, comptes fictifs) :

- `bash scripts/lot13d-postgres-check.sh`
- `bash scripts/lot13d-auth-rest-local.sh`
- `LOT13D_BENCH=1 bash scripts/lot13d-auth-rest-local.sh`

## 6. Compatibilité des anciens clients

| Client | Attendu |
|--------|---------|
| Preview ≤ vc28 / sans score cloud | Documents OK ; remplacement sans score refusé si journal distant présent (409) |
| Preview vc29 (score local, sync docs) | Score local hors ligne ; le statut de synchronisation concerne uniquement les documents |
| Preview vc30+ (13D) | Sync score + A/B/C + backups v2 dès migrations présentes |
| Export fichier v2 | Utilisable hors serveur si SQLite local OK |

Un ancien client **ne doit pas** réémettre une file sous une génération plus récente ni republier un journal obsolète.

## 7. Procédure de récupération en cas d’échec

1. Stopper immédiatement toute application DDL supplémentaire.
2. Restaurer le snapshot ou dump dans un environnement isolé pour rapprochement. En production, préserver les écritures postérieures au point de sauvegarde et suivre la récupération documentée dans le rapport de préparation.
3. Vérifier en lecture seule l’absence d’objets `opening_score_*` partiels incohérents.
4. Documenter l’erreur (SQLSTATE, RPC, horodatage).
5. Ne pas tenter de « réparer à la main » les tables score en production sans revue.

## 8. Critères de validation

- [ ] RLS + isolation propriétaires OK (deux comptes fictifs)
- [ ] Pagination + acks + reprise après coupure
- [ ] A : remplacement atomique ; perte HTTP → réconciliation sans 2ᵉ replace destructif
- [ ] B/C : hold, restauration journalisée, offline
- [ ] Backups privés v2 digest + restauration
- [ ] Communauté Lot 11 inchangée (CAS 409, signalement privé, pas de score publié)
- [ ] Anciens clients : pas de wipe, messages migration clairs
- [ ] Mesures passerelle (taille gzip, timeouts) documentées

## Environnement de cette passe

- Recette SQL / Auth+PostgREST **locale** déjà documentée dans `docs/openings-0.0.8-lot13d-report.md`
- **Aucun staging hébergé autorisé** pour cette clôture
- **Aucune migration production appliquée**
