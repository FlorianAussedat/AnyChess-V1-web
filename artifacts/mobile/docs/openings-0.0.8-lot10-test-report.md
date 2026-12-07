# Lot 10 — Rapport de tests

## Automatisés (CI locale agent)

- `lib/cloud/__tests__/cloudSyncLot10.test.ts` — verrou, wifi-only, conflits, multi-device memory, A/B/C, private backups, rétention.
- `lib/cloud/__tests__/wifiSyncPolicy.test.ts` — politique Wi‑Fi restaurée.
- `lib/cloud/__tests__/accountIsolation.test.ts` — isolation + preempt sync au logout.
- `lib/personalBackup/__tests__/personalBackupLot09.test.ts` — non-régression lot 09 (restore concurrent).
- `npm run typecheck` — OK.

## Scénarios multi-appareils (memory remotes)

Couvert : première sync, edits indépendants, conflits PGN/fiches, hold post-restore, dedup snapshots, restore cloud → hold.

Non exécuté ici (infra réelle) : 2 comptes Supabase RLS live, quota HTTP 413 réel, Pixel.

## Volumes / transferts

Mesure indicative memory : un exercice n’envoie que le batch stats concerné ; un edit PGN n’envoie que l’index et/ou le body shard — pas le répertoire complet.

## Recette Pixel

**Non déclarée.**
