# Lot 09 — Audit des sources de vérité (sauvegarde personnelle)

Branche : `cursor/backup-restore-01-c3c4`  
Base : `major-update/0.0.8` après merge #194 (`990f648`, HEAD lot 08 `a759cf4`)  
PR brouillon · Pas d’APK / EAS / `versionCode` · Recette Pixel **non déclarée** · Lot 10 **non démarré**.

## Sources de vérité incluses

| Domaine | Mécanisme | Clés / docs |
|---------|-----------|-------------|
| Répertoire dossiers/fichiers | KeyValue + shards PGN | `anychess.repertoire.v2`, `anychess.repertoire.body.{fileId}.v1` |
| Enrichissements | Sidecar | `anychess.openingEnrichments.v1` |
| Fiches pédagogiques (lot 02) | Sidecar | `anychess.openingFolderSheets.v1` |
| Activation lignes (lot 03) | Sidecar | `anychess.openingReviewLineActivation.v1` |
| Maîtrise / SRS ligne | Sidecar | `anychess.openingLineMastery.v1` |
| Stats / tentatives | Meta + batches | `anychess.openingStats.meta.v1`, `anychess.openingStats.batch.YYYY-MM(.pN).v1` |
| Commentaires traduits | Sidecar | `anychess.pgnCommentTranslations.v1`, queue |
| Bibliothèque parties | KeyValue | `anychess.gameLibrary.v1` |
| Préférences / profil | KeyValue | `anychess.preferences.user.v1`, `anychess.profile.user.v1` |
| Records divers | Syncable fixed set | quiz, puzzles, blind, endgames, continueLineRecent, … |

Le collecteur réutilise `readSyncableDocs` / `listExtendedSyncableStorageKeys` (même modèle que le workspace cloud), **sans** second schéma métier.

## Exclus (volontairement)

- Sessions / jetons Supabase, `CLOUD_SESSION_KEY`, active user (scope hint only)
- Workspaces / copies `anychess.cloud.backup.*` et chunks partagés
- Sessions éphémères (`gameSession`, `activitySessions`)
- UI device-only (tree expanded, sort mode, tree UI prefs)
- Moteurs Stockfish, corpus SQLite ouvertures, banques embarquées
- Caches mémoire (rapports lot 08, training-paths, analyse)

Voir `lib/personalBackup/excluded.ts`.

## Relations d’identifiants

`folderId` → fichiers / fiches ; `fileId`+`pathId` → activation, maîtrise, stats ; `gameId` / `fingerprint` → bibliothèque ; `attemptId` / session ids dans batches. La restauration est un **remplacement** documentaire (pas de fusion) → pas de duplication à répétition.

## Cloud (stratégie lot 10)

Pendant / après restore : `CloudSyncEngine.beginPersonalBackupHold()` bloque sync push/pull. Reprise explicite via UI (`releasePersonalBackupHold`). Lot 10 devra offrir une reprise guidée (push local vs pull distant).
