# Lot 09 — Audit de l’existant (sauvegarde / restauration portable `.anychess`)

Branche audit : `cursor/openings-lot09-backup-audit-f9bd`  
Base : `major-update/0.0.8` après merge Lot 08 `#194` (`990f648`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 09 **démarrage audit uniquement**.

## Synthèse

La persistance locale AnyChess mobile repose sur **deux backends** :

1. **AsyncStorage** (SQLite natif RN, plafond Preview 32 MiB via `withAsyncStorageCapacity`) — préférences, bibliothèque de parties, records, cloud session / workspaces / backups internes, pools partagés.
2. **SQLite openings corpus** (`anychess_openings_v1.db`) — répertoire PGN + shards body + stats d’ouvertures + sidecars pédagogiques (mastery, enrichments, folder sheets, review activation), exposés via `OpeningsCorpusKeyValueStorage`.

Le sync cloud (`SYNCABLE_STORAGE_KEYS` + batches stats + body shards) **n’est pas** un backup utilisateur portable. Lot 09 doit produire un fichier **`.anychess`** autonome, sans jetons d’auth, sans caches moteurs, sans workspaces / backups cloud internes.

**Aucune** entrée UI « Sauvegardes et restauration » n’existe encore. Le meilleur point d’ancrage est `/utilisateur` section `profil.sectionSave` (aujourd’hui texte informatif sync), avec miroir optionnel depuis `/parametres`.

## Matrice capacité → Lot 09

| Capacité | Statut | Action Lot 09 |
|----------|--------|---------------|
| Registre central `StorageKeys` | **EXISTS** | SoT catalogue ; étendre méta backup include/exclude |
| Corpus SQLite openings | **EXISTS** | Inclure (tables + `kv_docs` corpus) |
| AsyncStorage syncable docs | **EXISTS** | Inclure subset SoT (pas session / pas cloud infra) |
| Cloud sync documents | **EXISTS** | Pause sync pendant restore ; ne pas exporter workspaces/backups |
| Export PGN agrégé | **EXISTS** | `exportAccountPgns` — **insuffisant** (PGN only) |
| Import DocumentPicker / Share / SAF | **EXISTS** | Réutiliser pour `.anychess` |
| Backup portable `.anychess` | **ABSENT** | Créer |
| UI « Sauvegardes et restauration » | **ABSENT** | Ajouter sous `/utilisateur` (+ lien `/parametres`) |
| Pause sync explicite restore | **PARTIEL** | `quotaBlocked` / `deletionLocked` existent ; pas d’API « restore pause » dédiée |

---

## 1. Architecture de stockage

### 1.1 Adapters

| Module | Rôle |
|--------|------|
| `lib/storage/AsyncKeyValueStorage.ts` | Backend AsyncStorage + pool `sharedDocuments` pour clés syncable / snapshot |
| `lib/openingsSqlite/OpeningsCorpusKeyValueStorage.ts` | Facade : clés corpus → SQLite ; reste → AsyncStorage |
| `lib/storage/AsyncKeyValueStorage.ts` → `defaultKeyValueStorage` | **Default app storage** = corpus facade |
| `lib/storage/KeyValueStorage.ts` | Interface |
| `lib/repertoire/storage/AsyncStorageRepertoireStorage.ts` | Adapter répertoire (index + soft body shards) |
| `lib/repertoire/storage/SqliteRepertoireStorage.ts` | Adapter répertoire SQLite natif |
| `lib/storage/StorageKeys.ts` | Registre central des clés |
| `lib/cloud/syncableKeys.ts` | Clés sync cloud + infra cloud |

### 1.2 SQLite openings corpus

| Élément | Valeur |
|---------|--------|
| Module schéma | `lib/openingsSqlite/schema.ts` |
| DB name | `anychess_openings_v1.db` |
| Engine meta | `engine` = `sqlite_v1` |
| Tables | `meta`, `folders`, `files` (PGN SoT), `sync_deleted`, `kv_docs` |
| Routing clés | `isOpeningsCorpusStorageKey` dans `lib/openingsSqlite/openingsCorpus.ts` |

**Clés routées vers SQLite (hors AsyncStorage quota) :**

- `anychess.repertoire.v2` (+ legacy `v1`)
- `anychess.repertoire.body.{fileId}.v1`
- `anychess.openingStats.meta.v1`
- `anychess.openingStats.batch.YYYY-MM.v1` (+ `.pN.v1`)
- `anychess.openingLineMastery.v1`
- `anychess.openingEnrichments.v1`
- `anychess.openingFolderSheets.v1`
- `anychess.openingReviewLineActivation.v1`

Les tables `folders` / `files` sont la **vraie SoT** du répertoire ; `kv_docs` + projection sync docs permettent lecture cloud / facade KV.

### 1.3 AsyncStorage infrastructure (non métier)

| Clé / préfixe | Module | SoT ? | Backup `.anychess` |
|---------------|--------|-------|--------------------|
| `@anychess/shared-documents/1:*` | `sharedDocuments.ts` | Infra compression | **EXCLURE** (reconstruit) |
| `anychess.storage.pool.v1.chunks.*` | `sharedDocuments.ts` | Blocs partagés | **EXCLURE** |
| `@anychess/snapshot-chunks/1:*` | `snapshotStorage.ts` | Chunks backup cloud | **EXCLURE** |
| `*.corrupt` | `StorageKeys.corruptBackupKey` | Quarantaine | **EXCLURE** |
| `anychess.storage.schemaVersion` | `schemaVersion.ts` | Version schéma app | **INCLURE** (métadonnée archive) |

---

## 2. Inventaire exhaustif des stores / clés

Légende **Décision backup** : `INCLUDE` = SoT portable · `EXCLUDE` = cache / session / secret / device-only · `OPTIONAL` = utile mais non critique · `DEVICE` = reste sur l’appareil, hors archive compte.

### 2.1 Répertoire ouvertures (SoT)

#### RepertoireService / folders + files

| Champ | Valeur |
|-------|--------|
| Module | `lib/repertoire/RepertoireService.ts` + `lib/repertoire/storage/*` |
| Persistence | SQLite tables `folders`/`files` (+ projection `anychess.repertoire.v2` + `anychess.repertoire.body.{fileId}.v1`) |
| Snapshot | `RepertoireStoreSnapshot` `{ version: 2, folders, files, syncDeletedIds? }` |
| SoT vs cache | **SoT** (PGN + arborescence) |
| IDs | `folderId`, `fileId`, `parentId`, `systemKey:'unfiled'`, `sortIndex`, `side` |
| Secrets | Non |
| Sync | Oui (`SYNCABLE` + body shards étendus) |
| Backup | **INCLUDE** |

#### OpeningEnrichmentStore (favoris / tags)

| Champ | Valeur |
|-------|--------|
| Module | `lib/repertoire/OpeningEnrichmentStore.ts` / `openingEnrichment.ts` |
| Key | `anychess.openingEnrichments.v1` (SQLite `kv_docs`) |
| Snapshot | `OpeningEnrichmentSnapshot` `{ version:1, tags, files, syncDeletedIds? }` |
| SoT | **SoT** sidecar (hors `repertoire.v2`) |
| IDs | `tagId`, `fileId` ; tombstones `file:{fileId}` ; `contentRevision` |
| Notes | `annotatedPgnBackup` = filet annotations ; `file.priority` miroir favori |
| Backup | **INCLUDE** |

#### OpeningFolderSheetStore (Lot 02)

| Champ | Valeur |
|-------|--------|
| Module | `lib/repertoire/OpeningFolderSheetStore.ts` / `openingFolderSheet.ts` |
| Key | `anychess.openingFolderSheets.v1` (SQLite `kv_docs`) |
| Snapshot | `OpeningFolderSheetsSnapshot` `{ version:1, sheets: Record<folderId, FolderSheet>, syncDeletedIds? }` |
| SoT | **SoT** pédagogique |
| IDs | `folderId` (clé), `section.id`, `block.id`, liens `fileId` / `gameId` / `nodeId` / `ply` |
| Secrets | Non |
| Backup | **INCLUDE** |

#### OpeningReviewLineActivationStore (Lot 03)

| Champ | Valeur |
|-------|--------|
| Module | `lib/repertoire/OpeningReviewLineActivationStore.ts` / `openingReviewLineActivation.ts` |
| Key | `anychess.openingReviewLineActivation.v1` |
| Snapshot | `OpeningReviewLineActivationSnapshot` `{ version:1, migratedAt?, lines: Record<fileId:pathId, {activated, updatedAt}>, syncDeletedIds? }` |
| SoT | **SoT** éligibilité révision (≠ knowledge/SRS) |
| IDs | `openingLineKey` = `${fileId}:${pathId}` |
| Backup | **INCLUDE** |

#### OpeningMasteryStore (historique Review 5 derniers)

| Champ | Valeur |
|-------|--------|
| Module | `lib/repertoire/OpeningMasteryStore.ts` / `openingMastery.ts` |
| Key | `anychess.openingLineMastery.v1` |
| Snapshot | `OpeningLineMasterySnapshot` `{ version:1, lines, retired?, syncDeletedIds? }` |
| SoT | **SoT** partiel (historique révisions UI) — **SRS adaptatif réel** reconstruit depuis stats |
| IDs | `${fileId}:${pathId}` ; retired opaque |
| Backup | **INCLUDE** |

#### openingLibrarySortStore / tree UI prefs / expanded

| Module | Key | Snapshot | SoT | Backup |
|--------|-----|----------|-----|--------|
| `openingLibrarySortStore.ts` | `anychess.openings.librarySortMode.v1` | mode string | Device UI | **DEVICE / EXCLUDE** (resync local) |
| tree expanded | `anychess.openings.treeExpanded.v1` | `string[]` folder ids | Device UI | **EXCLUDE** |
| `openingTree/treeUiPrefs.ts` | `anychess.openings.treeUiPrefs.v1` | `{ side, view? }` | Device UI | **OPTIONAL / EXCLUDE** |

Ces trois clés sont **hors** `SYNCABLE_STORAGE_KEYS`.

#### continueLineRecent (anti-répétition)

| Champ | Valeur |
|-------|--------|
| Module | `lib/continueLine/recentStore.ts` |
| Key | `anychess.continueLine.recent.v1` |
| Shape | `Record<folderId, string[] pathIds>` |
| SoT | Anti-répétition (pas un ledger de scores) |
| Sync | Oui |
| Backup | **INCLUDE** (comportement entraînement) ou OPTIONAL si archive « données dures » seulement |

### 2.2 Stats / pédagogie / SRS / erreurs fréquentes

#### OpeningStatsStore (ledger)

| Champ | Valeur |
|-------|--------|
| Module | `lib/openingStats/OpeningStatsStore.ts` / `types.ts` |
| Keys | `anychess.openingStats.meta.v1` ; `anychess.openingStats.batch.YYYY-MM.v1` ; `.pN.v1` soft shards |
| Snapshots | `OpeningStatsMetaDocument` ; `OpeningStatsBatchDocument` `{ events: OpeningMoveAttemptEvent[], sessions: OpeningTrainingSession[] }` |
| SoT | **SoT** ledger tentatives / sessions |
| IDs | `event.id`, `session.id`, `sessionId`, `fileId`, `pathId`, `folderId` (tombstones), `attemptId` dérivé `${session.id}:${fileId}:${pathId}` |
| Sync | Meta fixe + batches dynamiques (`isExtendedSyncableStorageKey`) |
| Backup | **INCLUDE** (tous les batch months + parts) |

#### Pédagogie / SRS / dashboard / programme intelligent / révision

| Module | Persistence | Nature | Backup |
|--------|-------------|--------|--------|
| `lib/openingPedagogy/*` (`attemptErrors`, `derivePedagogicalStates`, …) | Aucune | **Dérivé** du ledger + activation | EXCLUDE (recalcul) |
| `lib/openingRevision/*` (`OpeningRevisionService`, `reconstructAdaptiveMastery`) | Aucune | **Dérivé** sessions/events | EXCLUDE |
| `lib/openingStatsDashboard/*` | Aucune | **Dérivé** | EXCLUDE |
| `lib/openingTraining/*` (programme Lot 05) | Aucune (plan session mémoire) | **Dérivé** | EXCLUDE |
| `lib/openingTree/buildModel.ts` | Aucune | Forest + mastery projection **dérivés** | EXCLUDE |
| `lib/openingRevision/sessionQueue.ts` | Mémoire process | Plan session courant | EXCLUDE |

### 2.3 Bibliothèque de parties

#### GameLibraryStore

| Champ | Valeur |
|-------|--------|
| Module | `lib/gameLibrary/GameLibraryStore.ts` / `types.ts` |
| Key | `anychess.gameLibrary.v1` (AsyncStorage / shared pool) |
| Snapshot | `GameLibrarySnapshot` `{ version:2, folders, games, syncDeletedIds? }` |
| SoT | **SoT** parties importées (`rawPgn`, moves, headers, fingerprint) |
| IDs | `gameId`, `folderId`, `parentId`, `UNFILED_GAME_FOLDER_ID`, `fingerprint` |
| Notes | `game.analysis` badge non durable (strippé au load) — evals = session |
| Sync | Oui |
| Backup | **INCLUDE** |

#### Shared game session (Lecteur ↔ AnyLyseur)

| Champ | Valeur |
|-------|--------|
| Module | `lib/gameReader/sharedReaderPosition.ts` |
| Key | `anychess.gameSession.v1` |
| Snapshot | `SharedGameSession` |
| SoT | Session éphémère persistée (navigation) |
| Sync | **Non** |
| Backup | **EXCLUDE** |

### 2.4 Traductions commentaires PGN

| Module | Key | Snapshot | SoT | Sync | Backup |
|--------|-----|----------|-----|------|--------|
| `PgnCommentTranslationStore.ts` | `anychess.pgnCommentTranslations.v1` | `PgnTranslationSnapshot` `{ records: Record<anchorKey, …> }` | SoT traductions | Oui | **INCLUDE** |
| queue store | `anychess.pgnTranslationQueue.v1` | jobs en cours | File d’attente | Oui | **EXCLUDE** (rejouable) ou OPTIONAL |

Anchors liés à contenu PGN (`commentAnchorKey` / fingerprint) — dépendent de `fileId` + texte commentaire.

### 2.5 Préférences / profil / thème / langue

#### PreferencesStore

| Champ | Valeur |
|-------|--------|
| Module | `lib/preferences/PreferencesStore.ts` / `types.ts` |
| Key | `anychess.preferences.user.v1` (+ legacy keys migrées : voice, coords, voiceSpeed) |
| Snapshot | `UserPreferences` (language, notation, voice, coords, dictationPace, difficultés, stockfish band, classic flags, translation flags, …) |
| SoT | **SoT** |
| Sync | Oui |
| Theme | **Pas de clé thème** — produit dark-only |
| Backup | **INCLUDE** |

#### ProfileStore

| Champ | Valeur |
|-------|--------|
| Module | `lib/profile/ProfileStore.ts` |
| Key | `anychess.profile.user.v1` |
| Snapshot | `UserProfile` `{ id, username, elo ranges, chessYears, hasAvatar, mascotId, updatedAt }` |
| SoT | **SoT** identité locale |
| Secrets | Non (pas de mot de passe) |
| Backup | **INCLUDE** |

#### Avatar local

| Key | Module | SoT | Backup |
|-----|--------|-----|--------|
| `anychess.avatar.pending.v1` | `avatarLocal.ts` | Pending upload | **EXCLUDE** |
| `anychess.avatar.cache.{userId}` | `avatarLocal.ts` | Cache image | **OPTIONAL** (lourd ; remote récupérable si compte) |

#### Device-only prefs / remembered email

| Key | Module | Backup |
|-----|--------|--------|
| `anychess.device.preferences.v1` | `devicePreferences.ts` (`syncOnWifiOnly` phone-local) | **DEVICE / EXCLUDE** |
| `anychess.device.rememberedEmail.v1` | `rememberedEmail.ts` | **EXCLUDE** (PII device login UX) |

### 2.6 Records / puzzles / culture / finales

| Store / module | Key | Snapshot | Sync | Backup |
|----------------|-----|----------|------|--------|
| `PuzzleHistoryStorage` | `anychess.puzzles.recent.v1` | ids anti-répétition | Non | OPTIONAL |
| Puzzle history | `anychess.puzzles.history.v1` | `PuzzleHistoryRecord[]` | Oui | **INCLUDE** |
| `PuzzleStreakStore` | `anychess.puzzles.streaks.v1` | `PuzzleStreakState` | Oui | **INCLUDE** |
| Move naming session60 | `anychess.move-naming.session60.v1` | `{ best }` | Oui | **INCLUDE** |
| Move naming legacy | `anychess.move-naming.records.v1` | buckets legacy | Non | OPTIONAL (migration) |
| Play move session60 | `anychess.play-move.session60.v1` | `{ best }` | Oui | **INCLUDE** |
| `BlindRecordsStore` | `anychess.blind.memoryRecords.v1` | `{ listenReconstruct, watchRecite }` | Oui | **INCLUDE** |
| `OpeningQuizRecordsStore` | `anychess.openingQuiz.records.v1` | `bestByDifficulty` | Oui | **INCLUDE** |
| Mental recent | `anychess.mental.recent.v1` | anti-répétition | Non | EXCLUDE / OPTIONAL |
| `QuizHistoryStore` | `anychess.chessCulture.history.v1` | seen keys | Oui | **INCLUDE** |
| `QuestionFeedbackStore` | `anychess.chess-culture.feedback.v1` | feedback map | Oui | **INCLUDE** |
| `EndgameTrainingStore` | `anychess.endgameTraining.v2` | history/favorites/stats | Oui | **INCLUDE** |
| Legacy endgame favorites | `anychess.endgames.favorites.v1` | abandoned | Non | EXCLUDE |
| `TheoreticalEndgameStore` | `anychess.theoreticalEndgame.v2` (+ legacy v1) | themeAttempts… | Oui (v2) | **INCLUDE** |
| `records/AnyChessRecords.ts` | (agrégateur lecture) | — | — | n/a |

Facade lecture : `lib/records/AnyChessRecords.ts` — ne persiste rien.

### 2.7 Activity sessions

| Champ | Valeur |
|-------|--------|
| Module | `lib/activitySessions/ActivitySessionsStore.ts` |
| Key | `anychess.activitySessions.v1` |
| Snapshot | `ActivitySessionsDocument` `{ sessions: Record<id, ActivitySessionRecord> }` |
| SoT | Sessions multi-activités en cours |
| Sync | Non |
| Backup | **EXCLUDE** (état volatile ; risque routes incohérentes post-restore) |

### 2.8 Cloud / compte (secrets & infra)

| Key | Contenu | Secrets | Backup |
|-----|---------|--------|--------|
| `anychess.cloud.session.v1` | `CloudSession` `{ accessToken, refreshToken?, user }` | **OUI tokens** | **EXCLUDE STRICT** |
| `anychess.cloud.activeUser.v1` | owner id | Non | EXCLUDE |
| `anychess.cloud.status.v1` | statut sync | Non | EXCLUDE |
| `anychess.cloud.lastBackup.v1` | pointeur backup interne | Non | EXCLUDE |
| `anychess.cloud.backup.index.v1` | index backups locaux | Non | EXCLUDE |
| `anychess.cloud.backup.{stamp}.v1` | snapshots sync pre-login | Contient docs user | EXCLUDE (redondant / format interne) |
| `anychess.cloud.workspace.{ownerId}.v1` | workspace par compte | Contient docs | EXCLUDE |
| `anychess.cloud.legacyGuest.v1` | guest legacy flag | Non | EXCLUDE |
| `anychess.cloud.guestPgnVault.v1` | vault PGN guest | PGN user | **OPTIONAL** si restore guest-aware ; sinon risque confusion compte |
| `anychess.cloud.pgnPresence.v1` | audit présence | Non | EXCLUDE |
| `anychess.account.deletion.pending.v1` | suppression compte | Sensible | **EXCLUDE** |

`authReturn` (`lib/cloud/authReturn.ts`) = **mémoire process uniquement**.

### 2.9 Caches & éphémères à NE PAS sauvegarder

| Module | Mécanisme | Contenu | Backup |
|--------|-----------|---------|--------|
| `lib/analysis/analysisCache.ts` + `sessionAnalysisStore.ts` | Mémoire process | Evals Stockfish FEN/profile | **EXCLUDE** |
| `lib/engines/stockfish/*` | Process / native | Moteur | EXCLUDE |
| `lib/gameRepertoireAnalysis/reportCache.ts` | Mémoire LRU (32) | Rapports Lot 08 | **EXCLUDE** |
| `lib/repertoire/trainingPathsCache.ts` | Mémoire LRU (64) | `ContinueLinePath[]` parsés | **EXCLUDE** |
| `lib/repertoire/alternateContinuations.ts` | Index rebuild | `AlternateMoveIndex` | EXCLUDE (dérivé) |
| `lib/repertoire/ephemeralOpeningSession.ts` | Mémoire | Exercice ouvertures | EXCLUDE |
| `lib/gameRepertoireAnalysis/parkedTreeFocus.ts` | Mémoire | Focus arbre | EXCLUDE |
| `lib/openingTree/modelRequest.ts` + `buildModel` | Mémoire / rebuild | Forest pédagogique | EXCLUDE |
| `lib/openingRevision/sessionQueue.ts` | Mémoire | Plan révision | EXCLUDE |
| Vosk models | Filesystem `files/vosk/` | Modèles ASR | **EXCLUDE** (assets / download) |
| DocumentPicker `copyToCacheDirectory` | Cache OS | Fichiers pick temporaires | EXCLUDE |
| Classic clock / OpeningGame session | Mémoire / activity payload | Horloges live | EXCLUDE |

---

## 3. Relations d’identifiants (intégrité restore)

```
RepertoireFolder.id  ←── OpeningFolderSheets.sheets[folderId]
                     ←── continueLineRecent[folderId]
                     ←── OpeningStatsTombstone.folderId
                     ←── AlternatePathMeta.folderId / GameLibrary ≠ openings

StoredPgnFile.id     ←── body key anychess.repertoire.body.{fileId}.v1
                     ←── OpeningEnrichment.files[fileId]
                     ←── OpeningLineMastery / ReviewActivation keys `${fileId}:${pathId}`
                     ←── OpeningStats events/sessions fileIds
                     ←── FolderSheetBlock.link.fileId / reference.fileId

ContinueLinePath.id (= pathId)
                     ←── lineKey / openingStatsLineKey / mastery / activation / stats

OpeningTrainingSession.id ←── OpeningMoveAttemptEvent.sessionId
attemptId (UI)            ←── `${session.id}:${fileId}:${pathId}` (dérivé pédagogie)

ImportedChessGame.id ←── gameLibrary ; FolderSheetReference.gameId ; shared session gameId
GameLibraryFolder.id ←── game.folderId (séparé des folders répertoire)

OpeningTag.id        ←── enrichment.files[*].tagIds
FolderSheetSection.id / Block.id ←── sheet content
```

**Règle restore :** réécrire atomiquement répertoire + tous sidecars corpus + stats batches **avant** reprise sync ; invalider tous caches mémoire (`discardCachedSnapshot`, `invalidateAllGameRepertoireReports`, `invalidateTrainingPathsCache`, `sessionAnalysisStore.clear`, …).

---

## 4. Cloud sync — clés sync & pause pendant restore

### 4.1 Syncable fixe (`SYNCABLE_STORAGE_KEYS` — 22 clés)

```
repertoires, gameLibrary, pgnCommentTranslations, pgnTranslationQueue,
openingLineMastery, openingEnrichments, openingFolderSheets,
openingReviewLineActivation, openingStatsMeta, userPreferences, userProfile,
openingQuizRecords, moveNamingSession60, playMoveSession60, blindMemoryRecords,
puzzleHistory, puzzleStreaks, chessCultureHistory, chessCultureFeedback,
endgameTrainingV2, theoreticalEndgameV2, continueLineRecent
```

### 4.2 Syncable étendu

- `anychess.openingStats.batch.*`
- `anychess.repertoire.body.*`

### 4.3 Pause / reprise (existant)

| Mécanisme | Où | Usage restore |
|-----------|-----|---------------|
| `quotaBlocked` | `CloudSyncEngine` | Bloque sync auto + `notifyLocalMutation` ; clear sur sync manuel |
| `deletionLocked` | idem | Bloque sync pendant suppression compte |
| `disposed` | idem | Engine off |
| `notifyLocalMutation` | gated si `quotaBlocked` | Écrire restore sans notifier → ou set flag pause |
| `discardRepertoireCache` | switch compte | Pattern à réutiliser post-restore |
| `wipeLegacyOpeningsFromNativeAsyncStorage` | wipe silencieux sans notify | Pattern anti-poussée vide |

**Recommandation Lot 09 :** introduire un flag explicite `restorePaused` (ou réutiliser `quotaBlocked` avec soin) **avant** toute écriture massive ; sync manuel uniquement après validation checksum ; `discard*` tous les stores ; puis `sync({ automatic:false })` si connecté.

Ne **jamais** inclure `CLOUD_SESSION_KEY` dans `.anychess`.

---

## 5. Import / export / partage existants

| API / module | Usage actuel | Réemploi Lot 09 |
|--------------|--------------|-----------------|
| `expo-document-picker` (`pickPgnFile`, `pickTextFile`, `pickPgnFiles`) | Import PGN / texte fiches | Pick fichier `.anychess` |
| `lib/files/chessFileTransfer.ts` | Export PGN/FEN via SAF Android / Share / copy | Écriture archive (ou Share) |
| `lib/files/presentChessExport.ts` / `requestPgnExport` | UX export | UX « exporter sauvegarde » |
| `lib/cloud/exportAccountPgns.ts` | Concat PGN répertoire + parties | **Pas** un backup complet |
| `FolderSheet` export Share texte/JSON | Lot 02 | Pattern partage JSON |
| `Share.share` (RN) | Texte | Fallback iOS / partage |
| CloudAccountSection backup status | Statut sync cloud | Ne pas confondre avec `.anychess` |

**Format cible (indicatif audit) :** archive versionnée (JSON ou zip) extension `.anychess`, manifest `schemaVersion` + liste documents + corpus SQLite dump/export + checksums ; **sans** tokens.

---

## 6. Où ajouter « Sauvegardes et restauration »

### Routes settings / compte

| Route | Fichier | Rôle actuel | Placement Lot 09 |
|-------|---------|-------------|------------------|
| `/utilisateur` | `app/utilisateur.tsx` | Identité + **MES DONNÉES** + **SAUVEGARDE** (texte sync) + compte cloud | **Primaire** : remplacer/compléter la card `profil-save-status` / section `profil.sectionSave` par une `ProfilNavRow` « Sauvegardes et restauration » → nouvel écran |
| `/parametres` | `app/parametres.tsx` | Langue, plateau, voix, difficultés, traduction, reset prefs | **Secondaire** : ligne nav vers le même écran (données ≠ prefs pures) |
| `/profil` | `app/profil.tsx` | Redirect → `/utilisateur` | Ne pas ajouter |
| General menu | `components/navigation/GeneralMenu.tsx` | Compte → `/utilisateur`, Réglages → `/parametres` | Pas d’entrée dédiée nécessaire |
| Bottom nav | `MAIN_ROUTES` : `/`, `/records`, `/utilisateur`, `/parametres` | — | Écran backup hors tabs (push stack) |
| `/records` | records hub | Scores | Hors scope entrée backup |

**Strings existantes à réutiliser / ne pas confondre :**

- `profil.sectionSave` = « SAUVEGARDE »
- `profil.saveTitle` = « Sauvegarde et synchronisation » (cloud)
- Nouvelle clé i18n dédiée : ex. `backup.title` = « Sauvegardes et restauration »

**Écran suggéré :** `app/sauvegardes.tsx` ou `app/utilisateur/sauvegardes.tsx` (export / import / last backup meta / warnings sync).

---

## 7. Décision INCLUDE / EXCLUDE (checklist Lot 09)

### INCLUDE (portable SoT)

1. Corpus SQLite complet (`folders`, `files`, `sync_deleted`, `kv_docs` corpus keys listées §1.2) **ou** export équivalent KV
2. `GameLibrarySnapshot` v2
3. `UserPreferences` + `UserProfile`
4. Records syncables (puzzles history/streaks, move-naming/play-move session60, blind, opening quiz, chess culture history/feedback, endgameTraining v2, theoreticalEndgame v2)
5. `continueLineRecent` (recommandé)
6. Traductions PGN (`pgnCommentTranslations`)
7. `anychess.storage.schemaVersion` + manifest archive version

### EXCLUDE

1. `anychess.cloud.session.v1` (**tokens**) et toute infra cloud (workspace, backup.*, status, activeUser, deletion pending)
2. `gameSession`, `activitySessions`, translation **queue**
3. UI device : treeExpanded, librarySortMode, treeUiPrefs, device.preferences, rememberedEmail
4. Tous caches mémoire (Stockfish, report Lot 08, trainingPaths, alternate index, tree model)
5. Vosk filesystem models
6. Shared pool / snapshot chunks / `.corrupt`
7. Avatar pending ; avatar cache sauf décision produit explicite
8. Guest vault sauf mode restore documenté

### OPTIONAL / produit

- `puzzle.recent`, `mental.recent`
- Guest PGN vault
- Legacy keys (`move-naming.records.v1`, `theoreticalEndgame.v1`, `endgames.favorites.v1`, `repertoire.v1`)

---

## 8. Risques restore

| Risque | Mitigation |
|--------|------------|
| Sync cloud écrase restore (LWW) | Pause sync ; push explicite post-validation ; ou restore offline only |
| Body shards / stats parts manquants | Manifest liste keys + verify counts fileId / batchMonths |
| Double backend (SQLite + AS) | Restore via `defaultKeyValueStorage` / corpus APIs, pas AsyncStorage brut seul |
| Pic quota AsyncStorage pendant restore | Écrire corpus SQLite d’abord ; éviter duplication shared-documents |
| IDs orphelins (sheets → fileId, stats → pathId) | Ne pas régénérer ids ; importer graphe entier |
| Tokens accidentels | Deny-list `CLOUD_SESSION_KEY` + scan manifest |
| Confusion export PGN vs backup | Copy UI distincte ; `.anychess` ≠ `.pgn` |
| Guest vs compte | Clarifier portée archive (compte courant / guest vault) |

---

## 9. Réutilisation lots 01–08

| Lot | Asset | Rôle backup |
|-----|-------|-------------|
| 01 | Soft body shards + `cachedTrainingPathsForPgn` | Bodies = INCLUDE ; cache = EXCLUDE |
| 02 | Folder sheets sidecar | INCLUDE |
| 03 | Review activation | INCLUDE |
| 04 | AlternateMoveIndex | Dérivé EXCLUDE |
| 05 | Programme intelligent | Dérivé EXCLUDE |
| 06 | Stats + pédagogie visuelle | Ledger INCLUDE ; tokens UI dérivés EXCLUDE |
| 07 | Arbre interactif | Prefs UI EXCLUDE ; modèle dérivé EXCLUDE |
| 08 | Game library + report cache | Library INCLUDE ; report cache EXCLUDE |

---

## 10. Hors scope (ce lot audit)

- Implémentation format `.anychess` / UI / EAS / APK
- Migration schéma SQLite supplémentaire
- CRDT / merge conflit UI (LWW cloud inchangé)
- Backup des modèles Vosk / binaire Stockfish
- Sync Chess.com / Lichess permanente

---

## 11. Fichiers pivots (navigation code)

```
lib/storage/StorageKeys.ts
lib/cloud/syncableKeys.ts
lib/storage/AsyncKeyValueStorage.ts
lib/openingsSqlite/{schema,openingsCorpus,OpeningsCorpusKeyValueStorage,openingsDbSingleton}.ts
lib/repertoire/{RepertoireService,Opening*Store,storage/*}.ts
lib/openingStats/OpeningStatsStore.ts
lib/gameLibrary/GameLibraryStore.ts
lib/preferences/PreferencesStore.ts
lib/profile/ProfileStore.ts
lib/cloud/CloudSyncEngine.ts
lib/files/chessFileTransfer.ts
app/utilisateur.tsx
app/parametres.tsx
```

## 12. Verdict

Lot 09 peut s’appuyer sur le registre `StorageKeys` + la facade corpus SQLite + la liste syncable comme **checklist SoT**, en excluant strictement session cloud, caches moteurs/rapports, et UI device-local. Le trou fonctionnel est l’absence d’archive portable et d’écran dédié ; l’export PGN existant et le picker/SAF/Share couvrent uniquement le transport fichier.
