/**
 * Lot 08 — personal games vs repertoire correspondence analysis.
 * Distinct from Stockfish analysis. Never mutates training SRS / pedagogy.
 */
export type {
  GameRepertoireMoveKind,
  GameRepertoireExitCause,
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
} from './analyzeGame.ts';

export {
  getCachedGameRepertoireReport,
  setCachedGameRepertoireReport,
  invalidateGameRepertoireReports,
  invalidateAllGameRepertoireReports,
  repertoireFingerprint,
} from './reportCache.ts';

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
  type PublicGamesFetchResult,
} from './fetchPublicGames.ts';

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
