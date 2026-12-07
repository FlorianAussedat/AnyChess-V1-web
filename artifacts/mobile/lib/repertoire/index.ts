/**
 * Opening-repertoire module — public surface.
 *
 * Independent of Stockfish and the UI. Turns PGN text (main lines + nested
 * variations + comments, one opening per file or many) into a position-keyed
 * move tree that supports transpositions, then lets a caller choose a book
 * move for the current position or detect that play has left the repertoire.
 *
 * Persistence (folders + PGN files) lives behind RepertoireStorage so the
 * Android build can swap the backend later. RepertoireService is the only
 * API the UI should call for CRUD + merged-tree building.
 */
export {
  buildRepertoire,
  chooseRepertoireMove,
  hasPosition,
  movesForPosition,
  positionKey,
  DEFAULT_FEN,
} from './repertoireTree';
export { parsePgn, tokenize, splitGames, PgnSyntaxError } from './pgnParser';
export type { PgnGame, PgnMoveNode } from './pgnParser';
export type {
  ParsedRepertoire,
  RepertoireIssue,
  RepertoireMoveChoice,
  RepertoireNode,
  RepertoireSelectionMode,
  RepertoireSelectionSettings,
  PgnHeaders,
} from './types';
export {
  RepertoireService,
  repertoireService,
  normaliseFilename,
  uniquePgnFilename,
} from './RepertoireService';
export type { RepertoireStorage } from './storage/RepertoireStorage';
export { AsyncStorageRepertoireStorage, defaultRepertoireStorage } from './storage/AsyncStorageRepertoireStorage';
export type {
  RepertoireFolder,
  StoredPgnFile,
  PgnParseSummary,
  RepertoireStoreSnapshot,
  RepertoireSide,
} from './storage/types';
export { pgnFileDisplayName } from './storage/types';
export {
  isOpeningLineMastered,
  getOpeningPgnMastery,
  getOpeningPgnLearningCategory,
  sortLearningPgns,
  appendRevisionResult,
  lastFiveRevisionResults,
  openingLineKey,
  isPgnPriority,
  pgnMatchesLearningFilter,
  unmasteredLearningPaths,
  pickUnmasteredLearningPath,
  OPENING_MASTERY_WINDOW,
} from './openingMastery';
export type {
  OpeningRevisionResult,
  OpeningLearningCategory,
  OpeningLearningFilter,
  OpeningProgressFilter,
  OpeningPgnMastery,
  LearningPgnSortItem,
} from './openingMastery';
export {
  OpeningMasteryStore,
  openingMasteryStore,
} from './OpeningMasteryStore';
export type {
  OpeningLineMasteryRecord,
  OpeningLineMasterySnapshot,
} from './OpeningMasteryStore';
export {
  describeOpeningPgnMastery,
  trainingPathsForPgn,
} from './openingMasteryViews';
export {
  cachedTrainingPathsForPgn,
  invalidateTrainingPathsCache,
} from './trainingPathsCache';
export type {
  OpeningLineMasteryView,
  OpeningPgnMasteryView,
} from './openingMasteryViews';
export { joinSelectedPgnSlices, selectedPgnImports } from './joinSelectedPgnSlices';
export { combineFolderPgnTexts } from './combineFolderPgnTexts';
export {
  annotationsForPlayedLine,
  matchPlayedLine,
  exportOpeningPlayedPgn,
} from './playedLineAnnotations';
export type { PlyAnnotation } from './playedLineAnnotations';
export {
  isFolderEnabledForReview,
  isFileEnabledForReview,
  isFileVisibleInLearning,
  needsOppositeSideMoveConfirm,
} from './reviewActivation';
export {
  listReviewPoolEntries,
  countReviewLines,
  flattenReviewLines,
  eligibleReviewLines,
  uniformLineIndex,
  pickReviewLine,
  pickReviewLineFromMemory,
  reviewPickToSession,
  applyReviewPick,
  resetReviewPickMemory,
} from './pickReviewLine';
export type { ReviewPoolEntry, ReviewLinePick } from './pickReviewLine';
export { hasAssignedRepertoireSide, requireRepertoireSide } from './folderSide';
export {
  setEphemeralOpeningSession,
  getEphemeralOpeningSession,
  leaveEphemeralOpeningExercise,
  clearEphemeralOpeningSession,
  isOpeningExercisePath,
  releaseEphemeralOpeningSessionIfLeaving,
  ephemeralSessionForOrigin,
} from './ephemeralOpeningSession';
export type { EphemeralOpeningSession } from './ephemeralOpeningSession';
export {
  recordOpeningRevisionResult,
  commitOpeningReviewAttempt,
  resetOpeningReviewRecordedFlag,
} from './recordOpeningRevision';
export { learningFilesInFolder } from './learningScope';
export {
  canMoveOpeningFolder,
  collectDescendantFolderIds,
  countLinesInFolderSubtree,
  filesInFolderSubtree,
  flattenOpeningFoldersDepthFirst,
  flattenOpeningTree,
  isOpeningFolderRoot,
  listChildFolders,
  openingTreeIndent,
} from './folderTree';
export {
  DEFAULT_OPENING_LIBRARY_SORT_MODE,
  OPENING_LIBRARY_SORT_MODES,
  compareFilesByMode,
  compareFoldersByMode,
  ensureFileSortIndices,
  ensureFolderSortIndices,
  isOpeningLibrarySortMode,
  moveItemInOrderedList,
  nextSiblingSortIndex,
  reindexSortOrder,
  siblingFoldersAtParent,
  sortFiles,
  sortFolders,
} from './openingSort';
export type { OpeningLibrarySortMode } from './openingSort';
export { openingFolderBreadcrumb } from './openingBreadcrumb';
export type { OpeningBreadcrumbCrumb } from './openingBreadcrumb';
export {
  loadOpeningLibrarySortMode,
  saveOpeningLibrarySortMode,
} from './openingLibrarySortStore';
export {
  pruneFileSelectionCoveredByFolders,
  pruneNestedFolderSelection,
  selectionTotalCount,
} from './openingSelection';
export {
  blockedFolderMoveTargets,
  isValidFolderMoveDestination,
  planOpeningSelectionMove,
} from './openingBulkMove';
export type {
  OpeningSelectionMovePlan,
  OpeningSelectionMoveTarget,
} from './openingBulkMove';
export {
  OpeningReviewAttempt,
  countUserMovesToFind,
  emptyReviewAttemptSnapshot,
  reviewResultFromAttempt,
} from './openingReviewAttempt';
export type { OpeningReviewAttemptSnapshot, ReviewSide } from './openingReviewAttempt';
export { reviewLineDisplayName, isGenericReviewLineName, sourceLabelFromPgnHeaders } from './reviewLineName';
export {
  commentOnReviewedLinePly,
  commentOnReviewedLineLastMove,
  resolvedCommentOnReviewedLinePly,
  resolvedFinalLineComment,
} from './reviewLineComment';
export { repertoireFromSans } from './repertoireFromSans';
export {
  buildAlternateMoveIndex,
  lookupAlternateContinuations,
  selectAlternateContinuation,
  mergeAlternateMoveIndexes,
  alternateMetasFromTrainingPaths,
  emptyBifurcationAttribution,
  recordBifurcation,
  remainingSansAfterHit,
  isMoveOnActivePath,
  mayWriteFullReviewSuccess,
  serializeBifurcationAttribution,
  parseBifurcationAttribution,
  lineKeyOf,
  alternateLineKey,
} from './alternateContinuations';
export type {
  AlternatePathMeta,
  AlternateContinuationHit,
  AlternateMoveIndex,
  AlternateLookupResult,
  BifurcationAttribution,
  BifurcationEvent,
  SrsCreditMode,
} from './alternateContinuations';
export {
  buildScopedExerciseRepertoire,
  collectSameSideExerciseSources,
  effectiveReviewEligibility,
  invalidateAlternateIndexCache,
} from './buildScopedExerciseRepertoire';
export type {
  ScopedExerciseSource,
  ScopedExerciseRepertoire,
} from './buildScopedExerciseRepertoire';
export { buildSameSideScopedExercise } from './sameSideExerciseScope';
export { continuePathFromSans } from './pathFromSans';
export { analyzeDeviation } from './RepertoireDeviationAnalyzer';
export type { DeviationAnalysis, TheoryContinuationStep } from './RepertoireDeviationAnalyzer';
export {
  mixedTrainingKey,
  pickMixedLine,
  sideToPlayerColor,
  filterFoldersByReviewSide,
  filterEntriesByReviewSide,
} from './MixedRepertoireTraining';
export type {
  MixedRepertoireEntry,
  MixedLinePick,
  ReviewSideFilter,
} from './MixedRepertoireTraining';
export { pickPgnFile } from './pickPgnFile';
export type { PickedPgnFile } from './pickPgnFile';
export {
  isUnfiledOpeningFolder,
  UNFILED_OPENING_FOLDER_ID,
  makeUnfiledOpeningFolder,
} from './unfiledFolder';
export {
  getAllTrainingLinesFromPgn,
  getValidRepertoireSansAtFen,
} from './trainingLines';
export type {
  TrainingLinesResult,
  TrainingLinesError,
  GameTreeLine,
  GameTreeStats,
} from './trainingLines';
export {
  OPENING_TAG_COLORS,
  emptyOpeningEnrichment,
  normalizeTagName,
  validateOpeningEnrichment,
  pruneEnrichmentTagRefs,
  fileEnrichmentTombstone,
} from './openingEnrichment';
export type {
  OpeningTag,
  OpeningTagColor,
  OpeningFileEnrichment,
  OpeningEnrichmentSnapshot,
} from './openingEnrichment';
export {
  OpeningEnrichmentStore,
  openingEnrichmentStore,
} from './OpeningEnrichmentStore';
export {
  FOLDER_SHEET_SECTION_KINDS,
  emptyOpeningFolderSheets,
  emptyFolderSheet,
  folderSheetTombstone,
  validateOpeningFolderSheets,
  pruneFolderSheet,
  sheetHasContent,
  sheetBlockCount,
  sheetFingerprints,
  folderSheetPreviewLines,
  visibleFolderSheetSections,
  blockHasVisibleContent,
  sectionHasVisibleContent,
  exportFolderSheetPlainText,
  exportFolderSheetJson,
  defaultFolderSheetSections,
  deepCloneFolderSheet,
  markBrokenFileLinks,
} from './openingFolderSheet';
export type {
  FolderSheet,
  FolderSheetBlock,
  FolderSheetLink,
  FolderSheetPosition,
  FolderSheetReference,
  FolderSheetReferenceKind,
  FolderSheetOrientation,
  FolderSheetSection,
  FolderSheetSectionKind,
  FolderSheetSourceKind,
  OpeningFolderSheetsSnapshot,
} from './openingFolderSheet';
export {
  OpeningFolderSheetStore,
  openingFolderSheetStore,
} from './OpeningFolderSheetStore';
export {
  candidatesFromPlainText,
  collectFolderSheetPgnCandidates,
  dedupeImportCandidates,
  candidateFromManualFen,
  candidateFromStudyPosition,
  studyHrefForLink,
  startFenFromPgnHeaders,
  tryFenAfterPath,
  repertoireSideToOrientation,
} from './folderSheetImport';
export type { FolderSheetImportCandidate } from './folderSheetImport';
export { blockIdentityFingerprint, remapFolderSheetFileIds } from './openingFolderSheet';
export {
  emptyOpeningReviewLineActivation,
  validateOpeningReviewLineActivation,
  isLineActivatedForReview,
  isReviewActivationMigrated,
  isReviewActivationReady,
  folderActivationCounts,
  activationTriState,
  learningPartitionCounts,
  lineActivationTombstone,
  countLinesNeedingActivation,
} from './openingReviewLineActivation';
export type {
  OpeningReviewLineActivationSnapshot,
  OpeningReviewLineActivationEntry,
  FolderActivationTriState,
  FolderActivationCounts,
  LearningPartitionId,
  LearningPartitionCounts,
  LearningPartitionInputLine,
} from './openingReviewLineActivation';
export {
  OpeningReviewLineActivationStore,
  openingReviewLineActivationStore,
} from './OpeningReviewLineActivationStore';
export { isLineEffectivelyActivatedForReview } from './effectiveReviewActivation';
export {
  openingChessIdentityFromPgn,
  sameOpeningChessContent,
  isStrictMainlinePrefix,
} from './openingChessIdentity';
export type { OpeningChessIdentity } from './openingChessIdentity';
export {
  findOpeningDuplicates,
  shouldPromptForDuplicates,
} from './openingDuplicateDetection';
export type {
  OpeningDuplicateMatch,
  OpeningDuplicateScanInput,
} from './openingDuplicateDetection';
export {
  createVariantPgnFromPly,
  truncateReaderGameToPly,
} from './openingVariantFromPly';
export type { VariantFromPlyResult } from './openingVariantFromPly';
export {
  reconcileAnnotationsAfterChessEdit,
  isChessContentChange,
} from './openingAnnotationIntegrity';
export type { AnnotationIntegrityReport } from './openingAnnotationIntegrity';
export {
  parseOpeningBoardAnnotations,
  stripBoardAnnotationDirectives,
  serializeOpeningBoardAnnotations,
  mergeCommentWithBoardAnnotations,
  annotationsToBoardArrows,
  annotationsToSquareColors,
  OPENING_ANNOTATION_COLORS,
} from './openingBoardAnnotations';
export type {
  OpeningBoardArrow,
  OpeningColoredSquare,
  OpeningBoardAnnotations,
  OpeningAnnotationColorKey,
} from './openingBoardAnnotations';
export {
  filterOpeningFiles,
  openingFileMatchesFilter,
  activeOpeningFilterCount,
  emptyOpeningLibraryFilter,
} from './openingLibraryFilter';
export type {
  OpeningLibraryFilter,
  OpeningFilterableFile,
} from './openingLibraryFilter';
export {
  shouldShowOpeningComments,
  shouldShowOpeningBoardAnnotations,
} from './openingRevealGuards';
export type { OpeningRevealContext } from './openingRevealGuards';
export {
  recoverAnnotationsFromBackup,
  pgnHasPersonalAnnotations,
} from './openingAnnotationRecovery';
export {
  extractOpeningLinesFromPgn,
  serializeLinearOpeningPgn,
} from './extractOpeningLinesFromPgn';
export type {
  ExtractedOpeningLine,
  InvalidOpeningBranch,
  ExtractOpeningLinesResult,
  OpeningLinePlyAnnotation,
} from './extractOpeningLinesFromPgn';
export {
  suggestOpeningLineName,
  assignUniqueOpeningLineNames,
} from './suggestOpeningLineName';
export {
  planOpeningPgnImport,
  selectLinesForImport,
  openingImportFilename,
} from './planOpeningPgnImport';
export type {
  OpeningImportDuplicatePolicy,
  PlannedOpeningImportLine,
  OpeningPgnImportPlan,
  PlanOpeningPgnImportInput,
} from './planOpeningPgnImport';
export {
  exportOpeningLines,
  openingExportInputsFromSources,
} from './exportOpeningLines';
export type {
  OpeningExportFormat,
  OpeningExportLineInput,
  OpeningExportResult,
} from './exportOpeningLines';
export {
  resolveOpeningExportSelection,
  resolveOpeningFolderExport,
  resolveOpeningSideExport,
} from './resolveOpeningExportSelection';
export type { OpeningExportSource } from './resolveOpeningExportSelection';
export {
  ANYCHESS_PGN_META,
  encodeAnyChessSide,
  decodeAnyChessSide,
  decodeAnyChessFolderPath,
  decodeAnyChessTags,
  decodeAnyChessFavorite,
  readAnyChessPgnImportHints,
  anyChessLineEndDirective,
  parseAnyChessLineEnd,
} from './anyChessPgnMeta';
export type { AnyChessPgnImportHints, AnyChessPgnSide } from './anyChessPgnMeta';
export {
  hintsFromPgnText,
  pgnBatchHasRestorableHints,
  applyAnyChessPgnImportHints,
  ensureTagsByNames,
} from './applyAnyChessPgnImportHints';
export type { ApplyAnyChessPgnImportHintsOptions } from './applyAnyChessPgnImportHints';
export {
  MAX_OPENING_PGN_IMPORT_BYTES,
  MAX_OPENING_PGN_IMPORT_GAMES,
  MAX_OPENING_PGN_IMPORT_LINES,
  MAX_OPENING_PGN_LINE_PLIES,
} from './openingPgnLimits';


