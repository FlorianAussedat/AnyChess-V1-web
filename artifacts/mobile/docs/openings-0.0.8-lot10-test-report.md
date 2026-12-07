# Lot 10 — Rapport de tests

## Automatisés (CI locale agent) — passe de fiabilisation PR #196

- `lib/cloud/__tests__/cloudSyncLot10.test.ts` — verrou atomique concurrent, wifi-only, conflits PGN shards + fiches (sections/blocks), conservation `syncConflict` après rewrite, multi-device memory, A/B/C (keep-local + génération workspace), appareil périmé bloqué en push, private backups + auto dedupe journalière, mastery attemptLedger, stats event-id merge, refus du bypass hold.
- `lib/cloud/__tests__/wifiSyncPolicy.test.ts` — politique Wi‑Fi.
- `lib/personalBackup/__tests__/personalBackupLot09.test.ts` — non-régression lot 09 (restore, boot gate, account-change).
- `pnpm run typecheck` — OK.

## Scénarios multi-appareils (memory remotes)

Couvert : acquisition simultanée du verrou, edits PGN shardés, fiches incompatibles, hold post-restore, A = replace distant vérifié + gen, appareil ancien gen=0 ne republie pas, dedup snapshots, restore cloud → hold, mastery attempts distincts, batches stats par event id.

## Local vs serveur

| Couche | Statut |
|--------|--------|
| MemoryCloud + KV local | Validé (tests lot 10) |
| Upsert conditionnel `revision` (client) | Validé (`conditionalRemote`, retry reconcile) |
| RLS Supabase `user_documents` / `user_private_backups` | **Non validé ici** — MemoryCloud ≠ RLS ; tests 2 comptes à faire après migration |
| Quota HTTP 413 réel | Non exécuté |
| Pixel | **Non déclaré** |

## Volumes / transferts

Mesure indicative memory : un exercice n’envoie que le batch stats concerné ; un edit PGN n’envoie que l’index et/ou le body shard — pas le répertoire complet. Cibles 1 000 / 5 000 lignes : hors mémoire agent pour mesure wall-clock distante ; architecture shards/batches inchangée.

## Recette Pixel

**Non déclarée.**
