# Lot 10 — Rapport de tests (validation finale PR #196)

## Automatisés (CI locale agent)

- `lib/cloud/__tests__/cloudSyncLot10.test.ts` — verrou token-only, wifi-only, conflits PGN/fiches, keep-both via services métier + contenu complet, multi-device memory, A replace + gen strictement > local/remote, B take-remote journalisé + floor génération, appareil périmé, private backups + auto dedupe, mastery/stats merge, refus bypass hold, hold-owner mismatch, tombstones MemoryCloud, disponibilités cloud (migration / accès / vide).
- `lib/cloud/__tests__/wifiSyncPolicy.test.ts` — politique Wi‑Fi.
- `lib/personalBackup/__tests__/personalBackupLot09.test.ts` — non-régression lot 09.
- `pnpm run typecheck` — OK (relancé sur la passe finale).

## Couverture des anomalies ciblées

| Anomalie | Couverture |
|----------|------------|
| Génération ≤ remote / restore baisse gen | Unit `nextWorkspaceGeneration` / bump + take-remote floor + restorePersonalBackup floor |
| Remplacement concurrent | upsert conflict retry + RPC préparée `publish_workspace_generation` |
| B sans journal | take-remote → `restorePersonalBackup` sous verrou |
| keep-both orphelin | importPgn / createFolder + replaceSheet ; échec conserve le marqueur |
| Libération verrou par kind | `end('sync')` ne libère plus ; tests token-only |
| Tombstones masqués | MemoryCloud + SupabaseCloud listent les `deleted_at` |
| Pagination partielle | `fetchAllPages` page 1000 ; overflow → erreur |
| Disponibilité confondue | `PrivateCloudAvailability` + UI Mes données |

## Restant sur instance Supabase réelle

1. RLS deux comptes indépendants (`user_documents`, `user_private_backups`).
2. Remplacement global concurrent + contrôle révisions / génération (avec et sans RPC).
3. Volumes 1 000 / 5 000 PGN distincts (pagination documents + backups).
4. Comportement UI avant/après application des migrations préparées.
5. Quota HTTP réel.

**Pixel / APK / EAS / versionCode / lot 11 : hors scope.**
