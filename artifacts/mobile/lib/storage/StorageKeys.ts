/**
 * Central registry of persistent AsyncStorage / KeyValueStorage keys.
 *
 * Feature modules must import keys from here instead of scattering string
 * literals. Document-level versions (e.g. repertoire v2) stay on the payload;
 * app-wide schema versioning lives in `schemaVersion.ts`.
 */

export type StorageKeyMeta = {
  /** Exact on-disk key string. */
  key: string;
  /** Owning feature / domain. */
  feature: string;
  /** Human description of the persisted shape. */
  shape: string;
  /** Document or preference version encoded in the key name, if any. */
  documentVersion?: number;
  /** Whether a payload-level migration path exists. */
  hasDocumentMigration?: boolean;
};

export const StorageKeys = {
  /** App-wide storage schema version stamp (integer string). */
  schemaVersion: {
    key: 'anychess.storage.schemaVersion',
    feature: 'storage',
    shape: 'integer string (CURRENT_STORAGE_SCHEMA_VERSION)',
  },
  repertoires: {
    key: 'anychess.repertoire.v2',
    feature: 'openings/repertoire',
    shape:
      'RepertoireStoreSnapshot { version: 2, folders (parentId tree), files }',
    documentVersion: 2,
    hasDocumentMigration: true,
  },
  /**
   * Which opening folders are expanded in the library tree.
   * Device-local UI state — not part of cloud sync.
   */
  openingsTreeExpanded: {
    key: 'anychess.openings.treeExpanded.v1',
    feature: 'openings/repertoire',
    shape: 'string[] folder ids',
    documentVersion: 1,
  },
  /**
   * Device-local display sort for Gérer / Apprendre.
   * Does not sync; manual `sortIndex` on repertoire items does.
   */
  openingsLibrarySortMode: {
    key: 'anychess.openings.librarySortMode.v1',
    feature: 'openings/repertoire',
    shape: 'OpeningLibrarySortMode string',
    documentVersion: 1,
  },
  /**
   * Device-local openings interactive-tree UI prefs (side / view).
   * Not part of cloud sync.
   */
  openingsTreeUiPrefs: {
    key: 'anychess.openings.treeUiPrefs.v1',
    feature: 'openings/tree',
    shape:
      '{ side, view?, readingMode?, exploration?: "branch"|"global" }',
    documentVersion: 1,
  },
  /**
   * Last public Chess.com / Lichess usernames for one-shot game import.
   * Device-local — never stores passwords or OAuth tokens.
   */
  platformUsernames: {
    key: 'anychess.parties.platformUsernames.v1',
    feature: 'parties/import',
    shape: '{ lichess?: string, chesscom?: string }',
    documentVersion: 1,
  },
  /** Legacy repertoire blob — read once, migrated to v2, then deleted. */
  repertoiresLegacyV1: {
    key: 'anychess.repertoire.v1',
    feature: 'openings/repertoire',
    shape: 'RepertoireStoreSnapshotV1 { version: 1, folders, files }',
    documentVersion: 1,
    hasDocumentMigration: true,
  },
  puzzleRecent: {
    key: 'anychess.puzzles.recent.v1',
    feature: 'puzzles',
    shape: 'string[] puzzle ids (max 50)',
    documentVersion: 1,
  },
  puzzleHistory: {
    key: 'anychess.puzzles.history.v1',
    feature: 'puzzles',
    shape: 'PuzzleHistoryRecord[] (max 200)',
    documentVersion: 1,
  },
  puzzleStreaks: {
    key: 'anychess.puzzles.streaks.v1',
    feature: 'puzzles',
    shape: 'PuzzleStreakState { currentByBand, bestByBand }',
    documentVersion: 1,
  },
  puzzleAttempts: {
    key: 'anychess.puzzles.attempts.v1',
    feature: 'puzzles',
    shape: 'PuzzleAttemptLedger { lastAttemptId, attemptIds }',
    documentVersion: 1,
  },
  /**
   * Legacy Nommer le coup buckets by per-question response seconds.
   * Preserved read-only for migration safety; new sessions use moveNamingSession60.
   */
  moveNamingRecords: {
    key: 'anychess.move-naming.records.v1',
    feature: 'visualisation/move-naming',
    shape: 'Record<1..10, number> best scores by response seconds (LEGACY)',
    documentVersion: 1,
  },
  /** Principal Nommer le coup record — best correct answers in 60 seconds. */
  moveNamingSession60: {
    key: 'anychess.move-naming.session60.v1',
    feature: 'visualisation/move-naming',
    shape: '{ best: number }',
    documentVersion: 1,
  },
  /** Principal Jouer le coup record — best correct board moves in 60 seconds. */
  playMoveSession60: {
    key: 'anychess.play-move.session60.v1',
    feature: 'visualisation/play-move',
    shape: '{ best: number }',
    documentVersion: 1,
  },
  /**
   * Mémorisation records — best perfect full-move counts per mode
   * (Écouter puis reconstruire / Regarder puis réciter). Not split by perspective.
   */
  blindMemoryRecords: {
    key: 'anychess.blind.memoryRecords.v1',
    feature: 'blind/memorisation',
    shape: '{ listenReconstruct: number, watchRecite: number }',
    documentVersion: 1,
  },
  /**
   * Quelle ouverture? — best score out of 10 per difficulty level.
   * Fresh store (no migration from older opening-quiz stats).
   */
  openingQuizRecords: {
    key: 'anychess.openingQuiz.records.v1',
    feature: 'quiz-ouverture/quelle',
    shape:
      '{ bestByDifficulty: Record<AnyChessDifficultyId, number 0..10> }',
    documentVersion: 1,
  },
  /**
   * Anti-repeat path ids for « Récite la ligne » (formerly Continue la ligne).
   * Key name kept for backward compatibility — this is NOT a score ledger and
   * must never be re-labelled as recite-line mastery statistics.
   */
  continueLineRecent: {
    key: 'anychess.continueLine.recent.v1',
    feature: 'openings/continue-line',
    shape: 'Record<folderId, string[] pathIds>',
    documentVersion: 1,
  },
  /**
   * Per-line Review history for opening mastery (sidecar — not inside repertoire v2).
   * Keys are `${fileId}:${ContinueLinePath.id}`.
   */
  openingLineMastery: {
    key: 'anychess.openingLineMastery.v1',
    feature: 'openings/mastery',
    shape:
      'OpeningLineMasterySnapshot { version: 1, lines: Record<fileId:pathId, { recent, totalAttempts, totalSuccesses, lastRevisionAt }> }',
    documentVersion: 1,
  },
  /**
   * Opening favorites + custom tags (sidecar — not inside repertoire v2).
   * Survives Stable 0.0.7 clients that rewrite repertoire JSON without additive fields.
   * Favorites are mirrored onto StoredPgnFile.priority for Learning UI.
   */
  openingEnrichments: {
    key: 'anychess.openingEnrichments.v1',
    feature: 'openings/enrichment',
    shape:
      'OpeningEnrichmentSnapshot { version: 1, tags, files: Record<fileId, { favorite?, tagIds?, contentFingerprint?, updatedAt }>, syncDeletedIds? }',
    documentVersion: 1,
  },
  /**
   * Pedagogical folder sheets (lot 02) — sidecar keyed by stable folder id.
   * Survives rename/move; never written into source PGNs.
   */
  openingFolderSheets: {
    key: 'anychess.openingFolderSheets.v1',
    feature: 'openings/folder-sheets',
    shape:
      'OpeningFolderSheetsSnapshot { version: 1, sheets: Record<folderId, FolderSheet>, syncDeletedIds? }',
    documentVersion: 1,
  },
  /**
   * Per-line review activation (lot 03) — opt-in eligibility, independent of knowledge/SRS.
   * Keyed by `${fileId}:${pathId}` (openingLineKey).
   */
  openingReviewLineActivation: {
    key: 'anychess.openingReviewLineActivation.v1',
    feature: 'openings/review-activation',
    shape:
      'OpeningReviewLineActivationSnapshot { version: 1, migratedAt?, lines: Record<lineKey, { activated, updatedAt }>, syncDeletedIds? }',
    documentVersion: 1,
  },
  /**
   * Opening training stats index + voluntary-reset tombstones.
   * Monthly event/session batches use `anychess.openingStats.batch.YYYY-MM.v1`
   * (discovered via meta.batchMonths — not fixed Syncable keys).
   */
  openingStatsMeta: {
    key: 'anychess.openingStats.meta.v1',
    feature: 'openings/stats',
    shape:
      'OpeningStatsMetaDocument { schemaVersion: 1, batchMonths, tombstones, updatedAt }',
    documentVersion: 1,
  },
  pgnCommentTranslations: {
    key: 'anychess.pgnCommentTranslations.v1',
    feature: 'pgn/comments',
    shape:
      'PgnTranslationSnapshot { version: 1, records: Record<anchorKey, PgnCommentTranslationRecord> }',
    documentVersion: 1,
  },
  pgnTranslationQueue: {
    key: 'anychess.pgnTranslationQueue.v1',
    feature: 'pgn/comments',
    shape: 'PgnTranslationQueueSnapshot { version: 1, jobs: Record<id, PgnTranslationJob> }',
    documentVersion: 1,
  },
  mentalRecent: {
    key: 'anychess.mental.recent.v1',
    feature: 'visualisation/mental',
    shape: 'string sequence key (anti-repeat)',
    documentVersion: 1,
  },
  boardCoordinatesVisible: {
    key: 'anychess.board.coordinatesVisible.v1',
    feature: 'preferences',
    shape: "'0' | '1' | 'true' | 'false'",
    documentVersion: 1,
  },
  voiceEnabled: {
    key: 'anychess.audio.voiceEnabled.v1',
    feature: 'preferences/audio',
    shape: "'0' | '1' | 'true' | 'false'",
    documentVersion: 1,
  },
  /** Legacy voice mute key — read-through only, never written. */
  voiceEnabledLegacy: {
    key: 'anychess.audio.soundEnabled.v1',
    feature: 'preferences/audio',
    shape: "'0' | '1' | 'true' | 'false' (legacy)",
    documentVersion: 1,
  },
  /**
   * Local Culture générale quiz presentation history (id@revision).
   * Oldest-first, max 2000 keys; only questions actually displayed.
   */
  chessCultureHistory: {
    key: 'anychess.chessCulture.history.v1',
    feature: 'chess-culture',
    shape:
      '{ version: 1, seen: string[] } question id@revision, oldest first (max 2000)',
    documentVersion: 1,
  },
  /** Local device quality feedback for Culture générale quiz questions. */
  chessCultureFeedback: {
    key: 'anychess.chess-culture.feedback.v1',
    feature: 'chess-culture',
    shape:
      'ChessCultureFeedbackSnapshot { version: 1, questions: Record<questionId, feedback> }',
    documentVersion: 1,
  },
  /**
   * Local-only user profile (pseudo + optional Elo ranges + practice years).
   * No account / cloud — syncable later via stable id + updatedAt.
   */
  userProfile: {
    key: 'anychess.profile.user.v1',
    feature: 'profile',
    shape:
      'UserProfile { version: 1, id, username, rapidRangeId, blitzRangeId, bulletRangeId, chessYears, updatedAt }',
    documentVersion: 1,
  },
  /** Default TTS voice speed (1–10) for exercises that speak moves. */
  defaultVoiceSpeed: {
    key: 'anychess.preferences.defaultVoiceSpeed.v1',
    feature: 'preferences/voice',
    shape: 'integer string 1..10',
    documentVersion: 1,
  },
  /**
   * Unified preferences document (language, notation, voice, coords, speed).
   * Legacy per-key prefs are migrated into this document on first load.
   */
  userPreferences: {
    key: 'anychess.preferences.user.v1',
    feature: 'preferences',
    shape:
      'UserPreferences { version: 1, language, chessNotation, voiceEnabled, coordinatesEnabled, voiceSpeed, updatedAt }',
    documentVersion: 1,
  },
  /** Imported PGN games for Lecteur de parties / Game Reader. */
  gameLibrary: {
    key: 'anychess.gameLibrary.v1',
    feature: 'parties/game-library',
    // Live payload is snapshot v2 (folders + games + syncDeletedIds); key suffix stays .v1.
    shape:
      'GameLibrarySnapshot { version: 2, folders, games, syncDeletedIds? } (legacy v1 flat games migrates on read)',
    documentVersion: 2,
  },
  /**
   * Shared Lecteur ↔ AnyLyseur session (selection, exploration tree, profile).
   * Never wipe with AsyncStorage.clear() — remove this key only via clearSharedGameSession.
   */
  gameSession: {
    key: 'anychess.gameSession.v1',
    feature: 'parties/lecteur-anyliseur',
    shape:
      'SharedGameSession { version: 1, gameId, game, currentNodeId, activeLineNodeIds, boardFlipped, explorationOriginNodeId, analysisProfileId?, analysisCacheSummary? }',
    documentVersion: 1,
  },
  endgameFavorites: {
    key: 'anychess.endgames.favorites.v1',
    feature: 'endgame-training',
    shape: 'string[] position ids (stable across generations) — abandoned; superseded by tryAgain in v2',
    documentVersion: 1,
  },
  endgameTrainingV2: {
    key: 'anychess.endgameTraining.v2',
    feature: 'endgame-training',
    shape: 'EndgameTrainingStoreV2 { history (max 10 attempts), favorites, finishedIds, statsByPosition, showGauge, … }',
    documentVersion: 2,
  },
  theoreticalEndgameV1: {
    key: 'anychess.theoreticalEndgame.v1',
    feature: 'theoretical-endgame',
    shape: 'TheoreticalEndgameStoreV1 { catalogView, themeAttempts, … }',
    documentVersion: 1,
  },
  theoreticalEndgameV2: {
    key: 'anychess.theoreticalEndgame.v2',
    feature: 'theoretical-endgame',
    shape: 'TheoreticalEndgameStoreV2 { catalogView, datasetVersion, themeAttempts, … }',
    documentVersion: 2,
  },
  /**
   * In-progress activities (classic, quizzes, puzzles, courses, …).
   * Map keyed by session id — starting a new activity must not overwrite another.
   */
  activitySessions: {
    key: 'anychess.activitySessions.v1',
    feature: 'activity-sessions',
    shape:
      'ActivitySessionsDocument { version: 1, sessions: Record<id, ActivitySessionRecord> }',
    documentVersion: 1,
  },
} as const satisfies Record<string, StorageKeyMeta>;

export type StorageKeyId = keyof typeof StorageKeys;

/** Suffix appended when quarantining unreadable payloads (recoverability). */
export const CORRUPT_BACKUP_SUFFIX = '.corrupt';

export function corruptBackupKey(primaryKey: string): string {
  return `${primaryKey}${CORRUPT_BACKUP_SUFFIX}`;
}
