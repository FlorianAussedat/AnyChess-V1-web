# Lot 10 — Audit infrastructure sync / backups (AnyChess 0.0.8)

## Base intégrée

- Lot 09 fusionné dans `major-update/0.0.8` @ `2e5a680` (contenu validé `44df8c0`).
- Branche lot 10 : `cursor/cloud-sync-backups-01-c3c4`.

## Inventaire existant (réutilisé, pas remplacé)

| Composant | Rôle |
|-----------|------|
| Supabase Auth | Comptes email/mot de passe ; pas de `service_role` côté app |
| `user_documents` + RLS | Documents live LWW / merge sémantique |
| `CloudSyncEngine` | Local-first, debounce, retry, hold post-restore |
| Workspaces `anychess.cloud.workspace.{owner}.v1` | Isolation multi-compte locale |
| `SYNCABLE_STORAGE_KEYS` + shards/batches | Répertoires, PGN, fiches, activations, stats, SRS, parties, prefs |
| `mergeDocuments.ts` | Union / LWW / merge d’événements stats par id |
| `verifiedBackup` + lot 09 `.anychess` | Safety avant restore |
| `DEVICE_PREFERENCES_KEY` | Prefs appareil (`syncOnWifiOnly`) |

## Décisions lot 10

1. **Pas de second moteur** — extension de `CloudSyncEngine` + `CloudRemote`.
2. **Verrou inter-op** — `cloudOperationCoordinator` (restore / boot / auth / sync).
3. **Wi‑Fi only** — rétabli comme préférence **appareil** ; sync manuelle peut forcer le mobile.
4. **Conflits PGN / fiches** — versions incompatibles conservées via `syncConflict` (pas de perte silencieuse).
5. **Stats** — merge existant par `eventIds` (pas de double progression).
6. **Sauvegardes cloud privées** — table séparée `user_private_backups` (préparée, **non appliquée**).
7. **Post-restore** — parcours A/B/C obligatoire tant que le hold lot 09 est actif.

## Hors périmètre confirmé

Publication communautaire, abonnement payant, APK/EAS/`versionCode`, lot 11, recette Pixel.
