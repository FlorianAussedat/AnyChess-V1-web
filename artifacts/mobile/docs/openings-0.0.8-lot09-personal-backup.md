# Lot 09 — Sauvegarde complète et restauration

Branche : `cursor/backup-restore-01-c3c4`  
Base : `major-update/0.0.8` @ `990f648` (lot 08 `a759cf4`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 10 **non démarré**.

## Objectif

Fichier portable `.anychess` offline, indépendant de Supabase — distinct de l’export PGN, de la sync (lot 10) et du partage communautaire (lot 11).

## Format

```
ANYCHESS1
gzip:<base64 deflate of JSON envelope>
```

Envelope (version 1) :

- `magic`: `anychess.personal-backup`
- `formatVersion`: `1`
- `appVersion`, `createdAtIso`, `backupId`
- `compression`, `encrypted: false`
- `accountScope.ownerId` (+ username hint)
- `inventory` (dossiers, lignes, fiches, tentatives, parties, prefs)
- `integrity` FNV-1a 32 sur docs canoniques (clés triées)
- `docs`: map clé → JSON string|null (documents syncables étendus)

Rejet propre : corrupt / incomplete / incompatible-version / bad-integrity / incoherent-ids / too-large / unsupported-encryption / account-mismatch.

## Flux

### Création

`/sauvegardes` ← Paramètres · inventaire live · Créer → collect → encode → SAF/share · **meta « dernière sauvegarde » seulement après livraison fichier**.

### Restauration

Pick fichier → validate → aperçu → confirmation (explicite si autre compte) → `verifiedBackup` sécurité → `writeSyncableDocs` → reload caches/stores → bilan. Échec → rollback mémoire + release hold.

## Perf (bench local)

Mesuré dans `personalBackupLot09Perf.test.ts` (100 / 1k / 5k fichiers). Limites Pixel 8 Pro à vérifier au lot 13 (mémoire / jank UI pendant encode).

## Tests

- `personalBackupLot09.test.ts` — égalité sémantique, anti-duplication, rollback, mismatch compte, format
- `personalBackupLot09Perf.test.ts` — benches
- Typecheck + i18n + settings

## Limitations

- Pas de chiffrement (avertissement UI)
- Pas de fusion d’historiques
- Sync cloud en pause post-restore jusqu’à action explicite (lot 10)
- Graphisme définitif → lot 12
- Recette Android → lot 13
