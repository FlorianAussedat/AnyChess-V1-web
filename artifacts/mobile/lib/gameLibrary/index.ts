export type {
  ImportedGameHeaders,
  ImportedGameMove,
  ImportedChessGame,
  GameAnalysisMeta,
  GameLibraryFolder,
  GameLibrarySnapshot,
  GameLibrarySnapshotV1,
  ImportPgnResult,
} from './types.ts';

export {
  extractClkFromComment,
  stripClkTags,
} from './clk.ts';

export {
  mapPgnHeaders,
  fingerprintGame,
  buildImportedGameFromPgnGame,
  importPgnGames,
  fenAtPly,
  sanAtPly,
} from './importPgnGames.ts';

export {
  createPlaybackSnapshot,
  clampPly,
  nextPly,
  previousPly,
  formatPlyLabel,
  type GamePlaybackSnapshot,
} from './playback.ts';

export {
  GamePlaybackScheduler,
  type GamePlaybackSchedulerState,
  type PlaybackSpeechPort,
} from './GamePlaybackScheduler.ts';

export {
  GAME_LIBRARY_STORAGE_KEY,
  emptyGameLibrarySnapshot,
  validateGameLibrarySnapshot,
  GameLibraryStore,
  GameLibraryUnreadableError,
  gameLibraryStore,
} from './GameLibraryStore.ts';
export type { GameLibraryLoadFailure } from './GameLibraryStore.ts';
export {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
  subscribeActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
} from './activeLibraryStore.ts';

export {
  persistPgnImportVerified,
  formatImportPipelineReport,
  classifyImportPersistError,
  describeGameLibraryStorageBackend,
  dryRunFingerprints,
  createFailingKeyValueStorage,
  createPartialRereadKeyValueStorage,
} from './importPipeline.ts';
export type {
  ImportPipelineReport,
  ImportPipelineSource,
  ImportPipelineStep,
  VerifiedImportOutcome,
} from './importPipeline.ts';

export {
  gamePlayersTitle,
  gameSubtitle,
  gameHasUsableName,
  gameLibraryTitle,
} from './display.ts';

export {
  displayNameFromFilename,
  MAX_PGN_IMPORT_BATCH,
  MAX_OPENINGS_PGN_IMPORT_BATCH,
} from './displayNameFromFilename.ts';

export {
  indexPgnGamesLight,
  formatPgnGameIndexTitle,
  filterPgnGameIndex,
  extractPgnSlice,
  togglePgnGameSelection,
  type PgnGameIndexEntry,
  type PgnLightIndexResult,
} from './indexPgnGamesLight.ts';

export {
  importSelectedPgnGames,
} from './importSelectedPgnGames.ts';

export {
  migrateGameLibrarySnapshot,
  listChildFolders,
  countFolderContents,
  collectDescendantFolderIds,
} from './folders.ts';

export {
  buildAnalyzerHref,
  openPgnInAnalyzer,
  type AnalyzerHref,
  type AnalyzerRouteParams,
} from './openPgnInAnalyzer.ts';

export {
  pgnFromFenAndSans,
  sideToMoveFromFen,
} from './pgnFromFenAndSans.ts';

export {
  openExerciseGameInAnalyzer,
  openExercisePositionInAnalyzer,
  type ExerciseAnalyzerOpen,
} from './openExerciseAnalyzer.ts';

export {
  saveReaderGameToLibrary,
} from './saveReaderGameToLibrary.ts';

export {
  setParkedAnalyzerDraft,
  takeParkedAnalyzerDraft,
  peekParkedAnalyzerDraft,
  ANALYZER_DRAFT_HANDOFF,
} from './parkedAnalyzerDraft.ts';
export type { ParkedAnalyzerDraft } from './parkedAnalyzerDraft.ts';

export {
  validateAnalysisFen,
  isStandardStartFen,
} from './validateAnalysisFen.ts';

export {
  isUnfiledGameFolder,
  UNFILED_GAME_FOLDER_ID,
  makeUnfiledGameFolder,
} from './unfiledFolder.ts';
