# Lot 09 — Audit des sources de vérité (sauvegarde personnelle)

Branche : `cursor/backup-restore-01-c3c4`  
Base : `major-update/0.0.8` après merge #194 (`990f648`, HEAD lot 08 `a759cf4`)  
PR brouillon #195 · Pas d’APK / EAS / `versionCode` · Recette Pixel **non déclarée** · Lot 10 **non démarré**.

## Routage effectif `readSyncableDocs` / `writeSyncableDocs`

`defaultKeyValueStorage` = `OpeningsCorpusKeyValueStorage` ∘ AsyncStorage :

| Domaine | Backend réel | Clés |
|--------|--------------|------|
| Répertoire index + shards PGN | **SQLite corpus** (`anychess.repertoire.v2`, `anychess.repertoire.body.{fileId}.v1`) | via openings SQLite |
| Enrichissements / fiches / activation / maîtrise | SQLite corpus KV docs | sidecars openings |
| Stats meta + batches | AsyncStorage (ou corpus selon clé) | `openingStats.meta` + `batch.YYYY-MM(.pN)` |
| Bibliothèque parties, prefs user, profil, records | AsyncStorage | syncable fixed set |
| Traductions commentaires + queue | AsyncStorage | |

Le collecteur réutilise `listExtendedSyncableStorageKeys` (fixes + batches découverts + body shards). **Ne pas** conclure à la couverture uniquement parce qu’une clé est déclarée syncable : le routage SQLite post-migration est bien celui utilisé par backup/restore.

`docsEqual` compare l’**union** des clés (fixes + dynamiques présentes) — un écart sur un seul shard PGN ou batch stats invalide l’égalité / le réemploi d’une ancienne `verifiedBackup`.

## Sources de vérité incluses

| Domaine | Mécanisme | Clés / docs |
|---------|-----------|-------------|
| Répertoire dossiers/fichiers | SQLite + shards PGN | `anychess.repertoire.v2`, `anychess.repertoire.body.{fileId}.v1` |
| Enrichissements | Sidecar | `anychess.openingEnrichments.v1` |
| Fiches pédagogiques (lot 02) | Sidecar | `anychess.openingFolderSheets.v1` |
| Activation lignes (lot 03) | Sidecar | `anychess.openingReviewLineActivation.v1` |
| Maîtrise / SRS ligne | Sidecar | `anychess.openingLineMastery.v1` |
| Stats / tentatives | Meta + batches | `anychess.openingStats.meta.v1`, `anychess.openingStats.batch.YYYY-MM(.pN).v1` |
| Commentaires traduits | Sidecar | `anychess.pgnCommentTranslations.v1`, queue |
| Bibliothèque parties | KeyValue | `anychess.gameLibrary.v1` |
| Préférences / profil **compte** | KeyValue | `anychess.preferences.user.v1`, `anychess.profile.user.v1` |
| Records divers | Syncable fixed set | quiz, puzzles, blind, endgames, continueLineRecent, … |

## Exclus (volontairement) — données utilisateur non sauvegardées

- Sessions / jetons Supabase, `CLOUD_SESSION_KEY`, active user (scope hint only)
- Workspaces / copies `anychess.cloud.backup.*` et chunks partagés
- Sessions éphémères (`gameSession`, `activitySessions`) — vidées après restore
- UI device-only (tree expanded, sort mode, tree UI prefs)
- **`anychess.device.preferences.v1`** (préférences téléphone, ne suivent pas le compte)
- Journal / staging / hold / meta export personnels (`anychess.personalBackup.*`)
- Moteurs Stockfish, corpus SQLite **catalogue** ouvertures (lecture seule embarquée), banques puzzles/culture
- Caches mémoire (rapports lot 08, training-paths, analyse)

Voir `lib/personalBackup/excluded.ts`.

## Relations d’identifiants

`folderId` → fichiers / fiches ; `fileId`+`pathId` → activation, maîtrise, stats ; `gameId` / `fingerprint` → bibliothèque ; `attemptId` / session ids dans batches. Orphelins historiques (fiche sans dossier, body sans fichier) → **warnings**, pas rejet. Cycles dossiers / shards manquants / inventaire incohérent → **rejet** avant écriture.

## Cloud (stratégie lot 10)

`quiesceForPersonalBackup` + hold **persisté** (`anychess.personalBackup.cloudHold.v1`). Reprise explicite UI uniquement. Pas de push/pull partiel ni reprise aveugle après restore. Lot 10 : résolution guidée local vs distant.
