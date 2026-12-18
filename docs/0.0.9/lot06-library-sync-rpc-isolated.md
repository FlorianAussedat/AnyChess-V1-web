# Lot 06 — RPC bibliothèque isolés (hors production)

**Date :** 2026-12-18  
**Contexte :** GO depuis `0c981575` ; utilisateur a refusé l’auth MCP Supabase.

## Livrables

| Artefact | Rôle |
| --- | --- |
| `supabase/migrations-prepared/20261218120000_library_sync_events.sql` | Table `library_sync_events` + `append_library_sync_events` / `pull_library_sync_events` (miroir score) |
| `SupabaseCloudRemote.gameLibraryRemote` | Client HTTP `/rest/v1/rpc/...` aligné sur `LibrarySyncRemote` |
| `scripts/library-sync-postgres-check.sh` | Contrat SQL local (idempotence, conflit digest, isolation owner, pagination 50) |
| `scripts/library-sync-isolated-e2e.mjs` | Postgres + shim RPC loopback + `transferLibraryJournal` (2 appareils, cross-owner 403, interrupt) |

## Non-livré (bloqueurs d’infra)

- Projet Supabase hébergé isolé via MCP (auth refusée).
- Conteneurs GoTrue/PostgREST (`docker` absent) — recette `lot13d-auth-rest-local.sh` inutilisable ici.
- Aucune écriture sur `zqfxnzwtptepulmgpxhb`.

## Sécurité (preuves SQL)

- Inserts uniquement via RPC `security definer` ; table : SELECT owner + RLS.
- `p_expected_owner` doit égaler `auth.uid()` sinon `42501`.
- Génération workspace obligatoire ; page max 50 événements.
- Même `(kind,id,revision)` avec digest divergent → `23505` / conflit.
