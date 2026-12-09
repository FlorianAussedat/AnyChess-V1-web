/**
 * Lot 08 — personal games vs repertoire correspondence analysis.
 * Distinct from Stockfish analysis. Never mutates training SRS / pedagogy.
 */
export type {
  GameRepertoireMoveKind,
  GameRepertoireExitCause,
  GameRepertoireCoverage,
  GameRepertoireMatchedLine,
  GameRepertoireMoveAnnotation,
  GameRepertoireReport,
  AnalyzeGameInput,
  ResolvePlayerSideInput,
} from './types.ts';

export {
  resolvePlayerSide,
  type ResolvedPlayerSide,
} from './resolvePlayerSide.ts';

export {
  buildGameRepertoireIndex,
  knownSansAtPosition,
  lineKey,
  type BuildGameRepertoireIndexInput,
  type GameRepertoireIndexBuild,
} from './buildRepertoireIndex.ts';

export {
  analyzeGameAgainstRepertoire,
  conformityRate,
  moveNumberFromFen,
} from './analyzeGame.ts';

export {
  getCachedGameRepertoireReport,
  setCachedGameRepertoireReport,
  invalidateGameRepertoireReports,
  invalidateAllGameRepertoireReports,
  invalidateGameRepertoireReportsForAccount,
  repertoireFingerprint,
  repertoireFingerprintFromLines,
  type RepertoireFingerprintInput,
} from './reportCache.ts';

export { buildGameRepertoireCacheFingerprint } from './fingerprint.ts';

export {
  PLATFORM_EXPORT_LINKS,
  PLATFORM_API_FEASIBILITY,
  platformExportUrl,
  type PlatformExportTarget,
  type PlatformExportLink,
  type PlatformApiFeasibility,
} from './platformExport.ts';

export {
  fetchLichessPublicGamesPgn,
  fetchChessComPublicGamesPgn,
  sanitizePublicUsername,
  clampPublicGameMax,
  parseFetchedGames,
  splitPgnGames,
  looksLikePgn,
  type PublicGamesFetchResult,
  type PublicGamesFetchReason,
  type FetchedPublicGame,
} from './fetchPublicGames.ts';

export {
  loadPlatformUsernamePrefs,
  savePlatformUsername,
  type PlatformUsernamePrefs,
} from './platformUsernamePrefs.ts';

export {
  hrefSeePgnAtMove,
  hrefAnalyzeBeforeDivergence,
  hrefFolderSheet,
  hrefCourseAtLine,
  coursePlyForLine,
  hrefOpeningsTree,
  pickPrimaryDivergenceLine,
  readerNodeIdAfterPly,
  readerNodeIdBeforePly,
  resolveRetrainMode,
  lineKeyOfMatched,
  type RetrainMode,
} from './navigation.ts';

export {
  setParkedTreeFocus,
  takeParkedTreeFocus,
  peekParkedTreeFocus,
  type ParkedTreeFocus,
} from './parkedTreeFocus.ts';

/** Assert helpers — imported games must not write opening stats / SRS. */
export const GAME_REPERTOIRE_ANALYSIS_ISOLATION = {
  writesOpeningStats: false,
  writesSrs: false,
  writesPedagogy: false,
  writesFrequentErrors: false,
  writesTrainingRecords: false,
  autoActivatesLines: false,
  autoAddsVariants: false,
} as const;
