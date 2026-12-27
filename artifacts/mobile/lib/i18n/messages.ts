/**
 * Lightweight UI string dictionaries (FR / EN).
 * Chess notation is independent — see lib/chess/notation.ts.
 */
import type { AppLanguage } from '../preferences/types.ts';

export type MessageKey =
  | "sync.allCategories"
  | "sync.audit"
  | "sync.auditReason"
  | "sync.reason.local_mutation"
  | "sync.reason.remote_differs"
  | "sync.reason.local_differs"
  | "storage.incomplete"
  | "storage.openings"
  | "storage.games"
  | "storage.translations"
  | "storage.queue"
  | "storage.mastery"
  | "storage.preferences"
  | "storage.folderSheets"
  | "storage.profile"
  | "storage.openingQuiz"
  | "storage.moveNaming"
  | "storage.playMove"
  | "storage.blind"
  | "storage.puzzleHistory"
  | "storage.puzzleStreaks"
  | "storage.cultureHistory"
  | "storage.cultureFeedback"
  | "storage.endgames"
  | "storage.theoretical"
  | "storage.continueLine"
  | "storage.enrichments"
  | "storage.reviewActivation"
  | "storage.openingStats"
  | "storage.communityDownloads"
  | "storage.communityPendingDownloads"
  | "storage.unmapped"
  | "storage.size"
  | "storage.total"
  | "storage.shared"
  | "storage.backups"
  | "storage.workspaces"
  | "storage.blocks"
  | "storage.integrity"
  | "storage.categories"
  | "storage.unreadable"
  | "storage.avatars"
  | "storage.guest"
  | "storage.failure"
  | "storage.noFailure"
  | "storage.recovery"
  | "storage.limits"
  | "storage.title"
  | "storage.causeHypothesis"
  | "storage.causeBodies"
  | "storage.causeStatsBatches"
  | "storage.causeCandidates"
  | "storage.physicalSubtitle"
  | "storage.physicalNote"
  | "storage.runDiagnostic"
  | "storage.copyReport"
  | "storage.copyConfirmed"
  | "storage.exportReport"

  | "cloud.quotaPaused"
  | "cloud.storageDiagnostics"
  | "cloud.storageDiagnosticsUnavailable"

  | "cloud.errorLocalSize"
  | "cloud.errorLocalQuota"
  | "cloud.errorLocalStorage"
  | "cloud.errorRevisionSchema"
  | "cloud.errorRevisionConflict"
  | "cloud.errorRemotePermission"
  | "cloud.errorRemoteService"

  // Nav / common
  | 'nav.generalMenu'
  | 'nav.userSignIn'
  | 'nav.userAccount'
  | 'account.avatarChoose'
  | 'account.avatarDragHint'
  | 'account.avatarResetCrop'
  | 'account.avatarSaveFailed'
  | 'profil.chessInformation'
  | 'profil.editIdentity'
  | 'profil.accountShortcut'
  | 'profil.accountHint'
  | 'profil.notProvided'
  | 'profil.yearsTwentyPlus'
  | 'profil.saveFailed'
  | 'profil.avatarFor'
  | 'account.avatarMoveLeft'
  | 'account.avatarMoveRight'
  | 'account.avatarMoveUp'
  | 'account.avatarMoveDown'
  | 'account.avatarZoomOut'
  | 'account.avatarZoomIn'
  | 'nav.home'
  | 'nav.records'
  | 'nav.profil'
  | 'nav.utilisateur'
  | 'nav.parametres'
  | 'common.back'
  | 'files.export'
  | 'files.chooseAction'
  | 'files.save'
  | 'files.copy'
  | 'files.share'
  | 'files.saved'
  | 'files.downloadStarted'
  | 'files.copied'
  | 'files.sharedText'
  | 'files.unavailable'
  | 'files.failed'
  | 'files.retry'
  | 'files.savePgn'
  | 'files.saveFen'
  | 'files.sharePgn'
  | 'files.shareFen'
  | 'files.tooLarge'
  | 'files.empty'
  | 'files.unreadable'
  | 'files.invalidPgn'
  | 'files.fileLimit'
  | 'files.importSummary'
  | 'files.imported'
  | 'files.duplicates'
  | 'files.changeSelection'
  | 'common.close'
  | 'common.cancel'
  | 'common.confirm'
  | 'common.validate'
  | 'common.reset'
  | 'common.erase'
  | 'common.save'
  | 'common.yes'
  | 'common.no'
  | 'common.continue'
  | 'common.retry'
  | 'common.newGame'
  | 'common.restart'
  | 'common.return'
  | 'common.loading'
  | 'common.error'
  | 'common.correct'
  | 'common.incorrect'
  | 'common.white'
  | 'common.black'
  | 'common.whites'
  | 'common.blacks'
  | 'common.random'
  | 'common.start'
  | 'common.selectAll'
  | 'difficulty.debutant'
  | 'difficulty.confirme'
  | 'difficulty.expert'
  | 'difficulty.grandMaitre'
  | 'game.repeat'
  | 'game.undoAction'
  | 'game.summary'
  | 'game.newShort'
  | 'game.abandonShort'
  | 'game.quitExerciseShort'
  | 'game.quitTrainingShort'
  | 'game.youPlay'
  | 'openings.noPgnFiles'
  | 'openings.pgnFileCount'
  | 'openings.mixedTitle'
  | 'openings.launchGame'
  | 'openings.repertoireNamed'
  | 'openings.playModalHint'
  | 'openings.review'
  | 'openings.reviewHint'
  | 'openings.reviewAll'
  | 'openings.reviewWhite'
  | 'openings.reviewBlack'
  | 'openings.learn'
  | 'openings.learnHint'
  | 'openings.managePgn'
  | 'openings.manageTitle'
  | 'openings.hubLead'
  | 'openings.hubLibraryLoading'
  | 'openings.hubReviewHint'
  | 'openings.strategyTitle'
  | 'openings.strategyRandom'
  | 'openings.strategyIntelligent'
  | 'openings.strategyFrequentErrors'
  | 'openings.strategyManual'
  | 'openings.strategyDescRandom'
  | 'openings.strategyDescIntelligent'
  | 'openings.strategyDescFrequentErrors'
  | 'openings.strategyDescManual'
  | 'openings.sessionLengthTitle'
  | 'openings.sessionLengthN'
  | 'openings.sessionLengthFree'
  | 'openings.revisionNoneDue'
  | 'openings.revisionAllNew'
  | 'openings.revisionNoLines'
  | 'openings.revisionManualEmpty'
  | 'openings.revisionPlanReady'
  | 'openings.manualSelectHint'
  | 'openings.masteryStatusNew'
  | 'openings.masteryStatusFragile'
  | 'openings.masteryStatusLearning'
  | 'openings.masteryStatusMastered'
  | 'openings.masteryStatusDue'
  | 'openings.adaptiveMasteryMeta'
  | 'openings.masteryModeReview'
  | 'openings.masteryModeRecite'
  | 'openings.masteryModePlay'
  | 'openings.masteryUnevaluated'
  | 'openings.statsTitle'
  | 'openings.statsSubtitle'
  | 'openings.statsPeriod.7d'
  | 'openings.statsPeriod.30d'
  | 'openings.statsPeriod.90d'
  | 'openings.statsPeriod.all'
  | 'openings.statsSide.all'
  | 'openings.statsSide.white'
  | 'openings.statsSide.black'
  | 'openings.statsMode.all'
  | 'openings.statsMode.play'
  | 'openings.statsMode.recite-line'
  | 'openings.statsMode.review'
  | 'openings.statsAllTags'
  | 'openings.statsTagSearch'
  | 'openings.statsScopeFavorites'
  | 'openings.statsWorkDue'
  | 'openings.statsWorkConsolidate'
  | 'openings.statsShowPosition'
  | 'openings.statsWorkDifficulty'
  | 'openings.statsWorkLearn'
  | 'openings.statsWorkDiscover'
  | 'openings.statsHistoricalMoves'
  | 'openings.statsLastDatedPoint'
  | 'openings.statsUnknownModality'
  | 'openings.statsAttemptPositions'
  | 'openings.statsRecentErrors'
  | 'openings.statsSortMenu'
  | 'openings.statsAllStates'
  | 'openings.statsFiltersReset'
  | 'openings.statsSectionOverview'
  | 'openings.statsSectionProgress'
  | 'openings.statsSectionLines'
  | 'openings.statsSectionWeak'
  | 'openings.statsMasteryModeHint'
  | 'openings.statsMetricLines'
  | 'openings.statsMetricWorked'
  | 'openings.statsMetricNew'
  | 'openings.statsMetricMastered'
  | 'openings.statsMetricLearning'
  | 'openings.statsMetricFragile'
  | 'openings.statsMetricDue'
  | 'openings.statsMetricSessions'
  | 'openings.statsMetricMoves'
  | 'openings.statsMetricTime'
  | 'openings.statsMetricFirstTry'
  | 'openings.statsMetricAutonomous'
  | 'openings.statsResetTitle'
  | 'openings.statsResetBody'
  | 'openings.statsResetAll'
  | 'openings.statsResetLine'
  | 'openings.statsResetFolder'
  | 'openings.statsModeCompareTitle'
  | 'openings.statsModeCompareMeta'
  | 'openings.statsChartAutonomous'
  | 'openings.statsChartTime'
  | 'openings.statsPeriodPerfHint'
  | 'openings.statsCurrentMasteryHint'
  | 'openings.statsHistoryMasteryHint'
  | 'openings.statsModeUnavailable'
  | 'openings.statsFenBefore'
  | 'openings.statsFenUnavailable'
  | 'openings.statsHistoryMore'
  | 'openings.statsEmptyRepertoire'
  | 'openings.statsEmptyTraining'
  | 'openings.statsEmptyBucketHint'
  | 'openings.statsNavSection'
  | 'openings.statsPeriodSection'
  | 'openings.statsRepertoireSection'
  | 'openings.statsMasteryCurrent'
  | 'openings.statsPeriodPerformance'
  | 'openings.statsAllFolders'
  | 'openings.statsTagsLabel'
  | 'openings.statsRefreshing'
  | 'openings.statsMetricMasteryScore'
  | 'openings.statsMetricPeriodEvolution'
  | 'openings.statsBoardBlindTitle'
  | 'openings.statsBoardBlindHint'
  | 'openings.statsBoardBlindWithBoard'
  | 'openings.statsBoardBlindWithoutBoard'
  | 'openings.statsBoardBlindVolume'
  | 'openings.statsBoardBlindInsufficient'
  | 'openings.statsBoardBlindEmpty'
  | 'openings.statsBoardBlindReviewUnclassified'
  | 'openings.statsBoardBlindOneSided'
  | 'openings.statsBoardBlindUnclassifiedVolume'
  | 'openings.statsMetricPeriodEvolutionHint'
  | 'openings.statsBoardBlindEqual'
  | 'openings.statsBoardBlindBoardHigher'
  | 'openings.statsBoardBlindBlindHigher'
  | 'openings.statsMyRepertoire'
  | 'openings.statsKnowledgeTitle'
  | 'openings.statsKnowledgeHint'
  | 'openings.statsActivatedReview'
  | 'openings.statsActivationVsKnowledge'
  | 'openings.statsActivationUnavailable'
  | 'openings.statsActivationUnavailableShort'
  | 'openings.statsByOpening'
  | 'openings.statsByOpeningHint'
  | 'openings.statsByOpeningSeeAll'
  | 'openings.statsOpeningLineCount'
  | 'openings.statsOpeningAcquired'
  | 'openings.statsOpeningActivated'
  | 'openings.statsLastActivity'
  | 'openings.statsLinkTraining'
  | 'openings.statsWhatToWorkHint'
  | 'openings.statsPerformancesTitle'
  | 'openings.statsPerformancesHint'
  | 'openings.statsModeComparison'
  | 'openings.statsModeComparisonHint'
  | 'openings.attemptBifurcationTitle'
  | 'openings.attemptCreditMode'
  | 'openings.attemptCreditFull'
  | 'openings.attemptCreditPartial'
  | 'openings.attemptCreditPartialFromPly'
  | 'openings.attemptCreditWithheld'
  | 'openings.attemptStartLine'
  | 'openings.attemptWorkedLine'
  | 'openings.attemptVariantSwitches'
  | 'openings.attemptVariantSwitchRow'
  | 'openings.attemptViaTransposition'
  | 'openings.attemptViaContinuation'
  | 'openings.statsAcquiredHero'
  | 'openings.statsMetricAcquired'
  | 'openings.statsMetricConsolidate'
  | 'openings.statsMetricUnworked'
  | 'openings.statsMetricPerfectAttempts'
  | 'openings.statsNoDataYet'
  | 'openings.statsTodayWork'
  | 'openings.statsTodayWorkHint'
  | 'openings.statsFrequentErrorsCurrent'
  | 'openings.statsFrequentErrorsHint'
  | 'openings.statsFrequentErrorMeta'
  | 'openings.statsFrequentErrorCurrent'
  | 'openings.statsFrequentErrorCorrected'
  | 'openings.statsFrequentErrorStale'
  | 'openings.statsChartAcquisitions'
  | 'openings.statsChartPerfectAttempts'
  | 'openings.statsAcquisitionProgressHint'
  | 'openings.statsActivityUnitHint'
  | 'openings.statsHelpTitle'
  | 'openings.statsHelpStates'
  | 'openings.statsHelpAcquire'
  | 'openings.statsHelpLose'
  | 'openings.statsHelpReconsolidate'
  | 'openings.statsHelpDueVsAcquired'
  | 'openings.statsHelpPerfectRate'
  | 'openings.statsHelpFirstTry'
  | 'openings.statsHelpFrequentErrors'
  | 'openings.statsHelpDiscovered'
  | 'openings.statsHelpVisualHistory'
  | 'openings.statsHelpPeriodCompare'
  | 'openings.statsHelpActivityCalendar'
  | 'openings.statsHelpLowSample'
  | 'openings.statsDiscoveredHero'
  | 'openings.statsSoonAcquiredTitle'
  | 'openings.statsSoonAcquiredMeta'
  | 'openings.statsSoonAcquiredEligible'
  | 'openings.statsSoonAcquiredWaiting'
  | 'openings.statsVisualHistoryTitle'
  | 'openings.lineVisualHistoryTitle'
  | 'openings.statsVisualHistorySummary'
  | 'openings.statsVisualHistoryScope'
  | 'openings.statsVisualCellPerfect'
  | 'openings.statsVisualCellImperfect'
  | 'openings.statsVisualOpenLine'
  | 'openings.statsPeriodCompareTitle'
  | 'openings.statsPeriodCompareHint'
  | 'openings.statsDeltaPoints'
  | 'openings.statsDeltaCount'
  | 'openings.statsPeriodCompareNone'
  | 'openings.statsActivityCalendarTitle'
  | 'openings.statsActivityCalendarHint'
  | 'openings.statsActivityMonth'
  | 'openings.statsActivityYear'
  | 'openings.statsActivityYesterday'
  | 'openings.statsActivityToday'
  | 'openings.statsActivityMonthLabel'
  | 'openings.statsActivityMonthSummary'
  | 'openings.statsActivityYearSummary'
  | 'openings.statsActivityLegendNone'
  | 'openings.statsActivityLegendLow'
  | 'openings.statsActivityLegendMid'
  | 'openings.statsActivityLegendHigh'
  | 'openings.statsActivityLegendMax'
  | 'openings.statsActivityFutureDay'
  | 'openings.statsActivityEmptyDay'
  | 'openings.statsActivityDayMeta'
  | 'openings.statsActivityOpenHistory'
  | 'openings.statsEmptyTrainingHint'
  | 'openings.statsEmptyStatesExplain'
  | 'openings.lineValidationWaiting'
  | 'openings.lineModalityUntrained'
  | 'openings.lineVisualHistoryScope'
  | 'openings.linePerfectOnStrip'
  | 'openings.lineFirstTryOnStrip'
  | 'openings.statsFolderPedagogyTitle'
  | 'openings.statsFolderPedagogyMeta'
  | 'openings.statsLimitedHistoricalData'
  | 'openings.statsModalityTitle'
  | 'openings.statsModalityUnclassifiedSessions'
  | 'openings.linePerfTitle'
  | 'openings.linePerfFirstTry'
  | 'openings.linePerfPerfect'
  | 'openings.lineValidationExplain'
  | 'openings.lineValidationProgress'
  | 'openings.lineAcquiredLabel'
  | 'openings.lineFrequentEmpty'
  | 'openings.lineFrequentMeta'
  | 'openings.statsBeginnerAcquisitionHint'
  | 'openings.statsWhatToWorkNow'
  | 'openings.statsNoRevisionScheduled'
  | 'openings.statsMetricDistinctLines'
  | 'openings.statsMetricCompletedExercises'
  | 'openings.statsOpenByOpening'
  | 'openings.statsBoardBlindUnclassifiedSessions'
  | 'openings.exerciseResultPerfect'
  | 'openings.exerciseResultCorrected'
  | 'openings.exerciseResultAssisted'
  | 'openings.exerciseResultRevealed'
  | 'openings.exerciseResultInterrupted'
  | 'openings.statsModalityPartialSample'
  | 'openings.statsChartAcquisitionsHint'
  | 'openings.statsNoAcquiredYet'
  | 'openings.statsProgressAxisHintLocal'
  | 'openings.statsChartExerciseQuality'
  | 'openings.statsChartExerciseQualityHint'
  | 'openings.statsMetricDiscoveredShort'
  | 'openings.statsRepertoireNowHint'
  | 'openings.statsPeriodScopeHint'
  | 'openings.statsCalendarActivityLabel'
  | 'openings.statsCalendarCompletedLabel'
  | 'openings.statsNoDifficultiesTitle'
  | 'openings.statsNoDifficultiesHint'
  | 'openings.statsActivityDayDuration'
  | 'openings.exerciseResultInsufficient'
  | 'openings.exerciseHistoryOldest'
  | 'openings.exerciseHistoryNewest'
  | 'openings.exerciseUnaidedRate'
  | 'openings.exercisePerfectRate'
  | 'openings.exerciseFirstTryRate'
  | 'openings.exerciseCountsMoves'
  | 'openings.exerciseCountsExercises'
  | 'openings.exerciseCountsPerfectLow'
  | 'openings.attemptDetailTitle'
  | 'openings.attemptDetailUnavailable'
  | 'openings.attemptYourMove'
  | 'openings.attemptExpectedMove'
  | 'openings.attemptReviewErrors'
  | 'openings.attemptNoErrors'
  | 'openings.feelingPrompt'
  | 'openings.feelingHard'
  | 'openings.feelingHesitant'
  | 'openings.feelingComfortable'
  | 'openings.feelingHint'
  | 'openings.feelingNone'
  | 'openings.lineValidationsLeft'
  | 'openings.lineLastAttemptsTitle'
  | 'openings.lineDifficultiesTitle'
  | 'openings.lineMissedMeta'
  | 'openings.statsHelpExerciseResults'
  | 'openings.statsHelpUnaidedRate'
  | 'openings.wellPlayed'
  | 'openings.continueTraining'
  | 'openings.attemptErrorsLabel'
  | 'openings.attemptMissedPositionsLabel'
  | 'openings.attemptHintsLabel'
  | 'openings.attemptRevealsLabel'
  | 'openings.attemptFullSolutionYes'
  | 'openings.attemptFullSolutionUnavailable'
  | 'openings.attemptFullSolutionNo'
  | 'openings.linePedagogyLearning'
  | 'openings.linePedagogyAcquired'
  | 'openings.linePedagogyConsolidate'
  | 'openings.linePedagogyUnworked'
  | 'openings.statsBoardBlindCommonLines'
  | 'openings.statsProgressNotEnoughData'
  | 'openings.statsProgressAxisHint'
  | 'openings.statsChartFirstTry'
  | 'openings.statsChartSessions'
  | 'openings.statsChartMastery'
  | 'openings.statsSearchPlaceholder'
  | 'openings.statsSortName'
  | 'openings.statsSortMasteryAsc'
  | 'openings.statsSortMasteryDesc'
  | 'openings.statsSortErrors'
  | 'openings.statsSortLast'
  | 'openings.statsSortDue'
  | 'openings.statsSortSessions'
  | 'openings.statsNoLines'
  | 'openings.statsNoWeakPlies'
  | 'openings.statsWeakMeta'
  | 'openings.statsLowSample'
  | 'openings.statsTrainLine'
  | 'openings.statsHistoryTitle'
  | 'openings.statsHistoryMeta'
  | 'openings.statsSession.completed'
  | 'openings.statsSession.abandoned'
  | 'openings.statsSession.interrupted'
  | 'openings.statsBuiltIn'
  | 'openings.statsLineTitle'
  | 'openings.statsLineMissing'
  | 'openings.statsMasteryByMode'
  | 'openings.statsForgottenPlies'
  | 'openings.statsShortcuts'
  | 'openings.statsShortcutStudy'
  | 'openings.statsShortcutPlay'
  | 'openings.statsShortcutRecite'
  | 'openings.statsNextDue'
  | 'openings.statsRecentTrained'
  | 'openings.statsRecentTrainedHint'
  | 'openings.statsRecentEmpty'
  | 'openings.statsRecentFiltered'
  | 'openings.statsRecentSeeAll'
  | 'openings.statsRecentToday'
  | 'openings.statsRecentYesterday'
  | 'openings.statsRecentFirstTry'
  | 'openings.viewLineProgress'
  | 'openings.lineProgressNone'
  | 'openings.lineProgressNoneCta'
  | 'openings.lineProgressFirst'
  | 'openings.lineProgressFirstGeneric'
  | 'openings.lineProgressUp'
  | 'openings.lineProgressDown'
  | 'openings.lineProgressFlat'
  | 'openings.lineProgressTrend'
  | 'openings.lineProgressResults'
  | 'openings.lineProgressMasteryVsSession'
  | 'openings.lineProgressLastFirstTry'
  | 'openings.lineProgressBestFirstTry'
  | 'openings.lineProgressHistory'
  | 'openings.lineProgressNoHistory'
  | 'openings.lineProgressWeakPlies'
  | 'openings.lineProgressHideBoard'
  | 'openings.lineProgressRetrain'
  | 'openings.lineProgressLength'
  | 'openings.lineProgressLastSession'
  | 'openings.lineProgressStatus.completed'
  | 'openings.lineProgressStatus.abandoned'
  | 'openings.lineProgressStatus.interrupted'
  | 'openings.lineProgressOpenStats'
  | 'openings.lineProgressSessionsHint'
  | 'openings.lineProgressErrorsTotal'
  | 'openings.lineProgressErrorsAvg'
  | 'openings.lineProgressDueNow'
  | 'openings.lineProgressNoDue'
  | 'openings.hubStatsHint'
  | 'openings.treeTitle'
  | 'openings.treeSubtitle'
  | 'openings.hubTreeHint'
  | 'openings.treeViewVertical'
  | 'openings.treeViewGraphic'
  | 'openings.treeEmptyForFilters'
  | 'openings.treeEmpty'
  | 'openings.treeRoot'
  | 'openings.treeLines'
  | 'openings.treeContinuations'
  | 'openings.treeEnding'
  | 'openings.treeTransposition'
  | 'openings.treeTranspositions'
  | 'openings.treeUnevaluated'
  | 'openings.treeSequence'
  | 'openings.treeStats'
  | 'openings.treeCreateVariant'
  | 'openings.treeGotoPath'
  | 'openings.treeBuiltIn'
  | 'openings.treePickLineTitle'
  | 'openings.treePickLineBody'
  | 'openings.treeSkipped'
  | 'openings.treeWeakPlies'
  | 'openings.treeEditLine'
  | 'openings.treePrevNode'
  | 'openings.treeNextNode'
  | 'openings.treeStrategyTitle'
  | 'openings.treeStrategyBody'
  | 'openings.treeStrategyManual'
  | 'openings.treeStrategyRandom'
  | 'openings.treeStrategyIntelligent'
  | 'openings.treeStrategyWeak'
  | 'openings.treeLineSearch'
  | 'openings.treeFolder'
  | 'openings.treeDisplayType'
  | 'openings.treeExploration'
  | 'openings.treeByBranch'
  | 'openings.treeGlobalView'
  | 'openings.treeExploreByBranch'
  | 'openings.manageHealthSubtitle'
  | 'openings.treeRepertoireSection'
  | 'openings.treeAllFoldersSide'
  | 'openings.treeTags'
  | 'openings.treeTagSearch'
  | 'openings.treeReadingStandard'
  | 'openings.treeReadingKnowledge'
  | 'openings.treeReadingDifficulty'
  | 'openings.treeDifficultySolid'
  | 'openings.treeDifficultyCaution'
  | 'openings.treeDifficultyFrequent'
  | 'openings.treeDifficultyUnknown'
  | 'openings.treeFilterCamp'
  | 'openings.treeFilterReadingMode'
  | 'openings.treeFilterPedagogicalPerimeter'
  | 'openings.treePerimeterAllLines'
  | 'openings.treePerimeterActivatedReview'
  | 'openings.treePerimeterNotActivated'
  | 'openings.treePerimeterToDiscover'
  | 'openings.treePerimeterInLearning'
  | 'openings.treePerimeterToConsolidate'
  | 'openings.treePerimeterAcquired'
  | 'openings.treePerimeterReviewDue'
  | 'openings.treePerimeterFrequentErrors'
  | 'openings.treePerimeterEmpty'
  | 'openings.treePerimeterAcquiredSummary'
  | 'openings.treeDifficultyFirstTryNone'
  | 'openings.treeDifficultyFirstTryLow'
  | 'openings.treeDifficultyFirstTryHigh'
  | 'openings.treeDifficultyFirstTryUnknown'
  | 'openings.treeWorkBranch'
  | 'openings.treeWorkBranchBody'
  | 'openings.treeWorkBranchEligible'
  | 'openings.treeTargetedLearn'
  | 'openings.treeTargetedReview'
  | 'openings.treeTargetSelectionLabel'
  | 'openings.treeTargetSelectionAll'
  | 'openings.treeTargetSelectionConsolidate'
  | 'openings.treeTargetSelectionFrequent'
  | 'openings.treeTargetSelectionUnworked'
  | 'openings.treeTargetModeLabel'
  | 'openings.treeTargetModePlay'
  | 'openings.treeTargetModeRecite'
  | 'openings.treeTargetStartsFromBeginning'
  | 'openings.treeSearchPlaceholder'
  | 'openings.treeSearchKindOpening'
  | 'openings.treeSearchKindFolder'
  | 'openings.treeSearchKindSan'
  | 'openings.treeSearchKindFen'
  | 'openings.treeSearchKindComment'
  | 'openings.treeSearchAndMore'
  | 'openings.treeAcquiredOfTotal'
  | 'openings.treeComments'
  | 'openings.treeCommentBefore'
  | 'openings.treeCommentAfter'
  | 'openings.treeOpenCommentSource'
  | 'openings.treeMoveStats'
  | 'openings.treePresentations'
  | 'openings.treeFirstTry'
  | 'openings.treeHealthOpen'
  | 'openings.treeHealthTitle'
  | 'openings.treeHealthOk'
  | 'openings.treeHealthMissingFolder'
  | 'openings.treeHealthEmptyPgn'
  | 'openings.treeHealthUnreadablePgn'
  | 'openings.treeHealthExactDuplicate'
  | 'openings.treeHealthInvalidFen'
  | 'openings.treeHealthIllegalMove'
  | 'openings.treeFit'
  | 'openings.treeRecenter'
  | 'openings.treeFullscreen'
  | 'openings.treeExitFullscreen'
  | 'openings.treeZoomIn'
  | 'openings.treeZoomOut'
  | 'openings.treeGoRoot'
  | 'openings.treePosition'
  | 'openings.treeNodeDetails'
  | 'openings.treeExpandBoard'
  | 'openings.treeShortPrev'
  | 'openings.treeShortRoot'
  | 'openings.treeFoldedContinuations'
  | 'openings.treeCurrentMove'
  | 'openings.treePickContinuation'
  | 'records.cat.openingTraining'
  | 'records.cat.openingTrainingDesc'
  | 'openings.hubLearnHint'
  | 'openings.reviewPoolSummary'
  | 'openings.activePgnList'
  | 'openings.noActivePgn'
  | 'openings.folderActive'
  | 'openings.folderInactive'
  | 'openings.viewPgn'
  | 'openings.changeSideConfirmTitle'
  | 'openings.changeSideConfirmBody'
  | 'openings.noComment'
  | 'openings.tabComments'
  | 'openings.tabNotation'
  | 'openings.annotatePgn'
  | 'openings.annotateThisPgn'
  | 'openings.createPgn'
  | 'openings.importOpeningPgn'
  | 'openings.importTitle'
  | 'openings.importedToUnfiled'
  | 'openings.systemFolder'
  | 'openings.unfiledHint'
  | 'openings.createOpeningPgn'
  | 'openings.editOpeningPgn'
  | 'openings.createFolderFab'
  | 'openings.createFolderA11y'
  | 'openings.saveToAnyChess'
  | 'openings.exportPgn'
  | 'openings.exportTitle'
  | 'openings.exportSummary'
  | 'openings.exportFormatIndependent'
  | 'openings.exportFormatIndependentHint'
  | 'openings.exportFormatMultivariant'
  | 'openings.exportFormatMultivariantHint'
  | 'openings.exportConfirm'
  | 'openings.exportRepertoire'
  | 'openings.importConfirmTitle'
  | 'openings.importEditNames'
  | 'openings.importConfirmSummary'
  | 'openings.importConfirmAction'
  | 'openings.importDuplicatePolicy'
  | 'openings.importDuplicatesSkip'
  | 'openings.importDuplicatesImport'
  | 'openings.importDuplicatesCancel'
  | 'openings.importSubfolderPerGame'
  | 'openings.importInvalidDetail'
  | 'openings.importInvalidLine'
  | 'openings.importDuplicateHint'
  | 'openings.importResultSummary'
  | 'openings.importResultDetailed'
  | 'openings.importNothingSaved'
  | 'openings.importFailedTitle'
  | 'openings.importMultivariantHint'
  | 'openings.importTooLarge'
  | 'openings.importGameFolder'
  | 'openings.importRestoreMetaTitle'
  | 'openings.importRestoreMetaBody'
  | 'openings.addComment'
  | 'openings.editComment'
  | 'openings.deleteComment'
  | 'openings.deleteVariation'
  | 'openings.goParentLine'
  | 'openings.addAnnotation'
  | 'openings.createVariationHint'
  | 'openings.confirmVariationTitle'
  | 'openings.confirmVariationBody'
  | 'openings.unsavedTitle'
  | 'openings.unsavedBody'
  | 'openings.leaveWithoutSaving'
  | 'openings.commentPlaceholder'
  | 'openings.commentNeedMove'
  | 'openings.newPgnName'
  | 'openings.newPgnNamePlaceholder'
  | 'openings.newStudyDefault'
  | 'openings.undoEdit'
  | 'openings.redoEdit'
  | 'openings.analyzeThisPosition'
  | 'openings.returnToEditor'
  | 'openings.addAnalyzedLine'
  | 'openings.createStudyFromHere'
  | 'openings.createStudyScopeTitle'
  | 'openings.createStudyScopeBody'
  | 'openings.createStudyFromStart'
  | 'openings.createStudyFromPosition'
  | 'openings.createStudyNameTitle'
  | 'openings.branchPickerTitle'
  | 'openings.mainLine'
  | 'openings.variation'
  | 'openings.returnToCourse'
  | 'openings.returnToExercise'
  | 'openings.playThisLine'
  | 'openings.continueThisLine'
  | 'openings.analyzeGame'
  | 'openings.studyThisOpening'
  | 'openings.currentMove'
  | 'openings.sideRequired'
  | 'openings.learnFolders'
  | 'openings.learnPgns'
  | 'openings.linesShort'
  | 'openings.pgnMasteryMeta'
  | 'openings.filterUnmastered'
  | 'openings.filterPartial'
  | 'openings.filterMastered'
  | 'openings.filterPriority'
  | 'openings.filterAll'
  | 'openings.lineMastered'
  | 'openings.lineToWork'
  | 'openings.emptyFilterUnmastered'
  | 'openings.emptyFilterPartial'
  | 'openings.emptyFilterMastered'
  | 'openings.emptyFilterPriority'
  | 'openings.emptyFilterAll'
  | 'openings.priorityA11yOn'
  | 'openings.priorityA11yOff'
  | 'errors.tagEmptyName'
  | 'errors.tagExists'
  | 'errors.tagNotFound'
  | 'openings.favoriteA11yOn'
  | 'openings.favoriteA11yOff'
  | 'openings.addFavorite'
  | 'openings.removeFavorite'
  | 'openings.filterFavorites'
  | 'openings.filterClear'
  | 'openings.filterSearchPlaceholder'
  | 'openings.filterEmpty'
  | 'openings.duplicateLine'
  | 'openings.duplicateNameTitle'
  | 'openings.duplicateNameDefault'
  | 'openings.createVariant'
  | 'openings.createVariantTitle'
  | 'openings.createVariantNameDefault'
  | 'openings.createVariantNeedsMainLine'
  | 'openings.tags'
  | 'openings.tagCreate'
  | 'openings.tagRename'
  | 'openings.tagDelete'
  | 'openings.tagDeleteBody'
  | 'openings.tagNamePlaceholder'
  | 'openings.tagsEmpty'
  | 'openings.tagsAddToSelection'
  | 'openings.tagsRemoveFromSelection'
  | 'openings.duplicatesTitle'
  | 'openings.duplicatesFound'
  | 'openings.duplicatesConsult'
  | 'openings.duplicatesSaveAnyway'
  | 'openings.duplicatesCancel'
  | 'openings.annotationMode'
  | 'openings.playMode'
  | 'openings.annotationModeHint'
  | 'openings.annotationToolArrow'
  | 'openings.annotationToolSquare'
  | 'openings.annotationArrowHint'
  | 'openings.annotationSquareHint'
  | 'openings.clearPositionAnnotations'
  | 'openings.clearPositionAnnotationsBody'
  | 'openings.annotationsLostWarning'
  | 'openings.trainUnmastered'
  | 'openings.noUnmasteredLines'
  | 'openings.continueVsEngineShort'
  | 'openings.toggleReview'
  | 'openings.setSide'
  | 'openings.unassignedSideHint'
  | 'openings.toClassify'
  | 'openings.chooseWhiteOrBlack'
  | 'openings.customSelection'
  | 'openings.sideTitle'
  | 'openings.sidePrompt'
  // Profile
  | 'profil.title'
  | 'profil.localData'
  | 'profil.sectionProfile'
  | 'profil.sectionMyData'
  | 'profil.sectionPreferences'
  | 'profil.sectionSave'
  | 'profil.username'
  | 'profil.usernamePlaceholder'
  | 'profil.rapid'
  | 'profil.blitz'
  | 'profil.bullet'
  | 'profil.years'
  | 'profil.pseudoUnset'
  | 'profil.repertoires'
  | 'profil.repertoiresNone'
  | 'profil.repertoiresCount'
  | 'profil.records'
  | 'profil.recordsSee'
  | 'profil.language'
  | 'profil.notation'
  | 'profil.notationFr'
  | 'profil.notationEn'
  | 'profil.voice'
  | 'profil.coordinates'
  | 'profil.voiceSpeed'
  | 'profil.saveTitle'
  | 'profil.saveBody'
  | 'profil.saveTitleLocal'
  | 'profil.saveBodyLocal'
  | 'profil.saveSoon'
  | 'profil.resetPrefs'
  | 'profil.resetPrefsTitle'
  | 'profil.resetPrefsBody'
  | 'profil.resetRecords'
  | 'profil.resetRecordsTitle'
  | 'profil.resetRecordsBody'
  | 'profil.cancel'
  | 'profil.reset'
  | 'profil.erase'
  | 'profil.save'
  | 'profil.close'
  | 'profil.langFr'
  | 'profil.langEn'
  | 'utilisateur.title'
  | 'guest.userPrompt'
  | 'guest.settingsNotice'
  | 'guest.restoring'
  | 'guest.translationNeedsAccount'
  | 'cloud.section'
  | 'cloud.email'
  | 'cloud.password'
  | 'cloud.signIn'
  | 'cloud.signUp'
  | 'cloud.signOut'
  | 'cloud.signOutTitle'
  | 'cloud.signOutBody'
  | 'cloud.signOutFailed'
  | 'cloud.importGuest'
  | 'cloud.importGuestTitle'
  | 'cloud.importGuestUnverified'
  | 'cloud.importGuestBody'
  | 'cloud.recover'
  | 'cloud.recoverSent'
  | 'cloud.lastSyncedAt'
  | 'cloud.statusSynced'
  | 'cloud.statusPending'
  | 'cloud.statusSyncing'
  | 'cloud.statusError'
  | 'cloud.localSaveFailed'
  | 'cloud.profileLoading'
  | 'cloud.localSaveSaving'
  | 'cloud.localSaveSaved'
  | 'cloud.localSaveFailedStatus'
  | 'cloud.localSaveIdle'
  | 'cloud.remoteSyncDisabled'
  | 'cloud.statusOffline'
  | 'cloud.statusWaitingWifi'
  | 'cloud.statusSignedOut'
  | 'cloud.statusUnconfigured'
  | 'cloud.syncNow'
  | 'cloud.syncOnCellularTitle'
  | 'cloud.syncOnCellularBody'
  | 'cloud.syncOnCellularConfirm'
  | 'cloud.unconfiguredHint'
  | 'cloud.signedInAs'
  | 'cloud.errorInvalid'
  | 'cloud.errorTaken'
  | 'cloud.errorWeak'
  | 'cloud.errorConfirmEmail'
  | 'cloud.errorOffline'
  | 'cloud.errorRejected'
  | 'cloud.errorEmailNotConfirmed'
  | 'cloud.errorEmailInvalid'
  | 'cloud.errorRateLimit'
  | 'cloud.errorUnexpected'
  | 'cloud.signupDraftFailed'
  | 'cloud.signupDraftRetry'
  | 'cloud.signupAmbiguous'
  | 'cloud.signInBusy'
  | 'cloud.errorService'
  | 'cloud.errorSession'
  | 'account.deleteUncertain'
  | 'cloud.signOutPending'
  | 'cloud.signInTimeout'
  | 'cloud.rememberEmail'
  | 'cloud.rateLimitWait'
  | 'cloud.errorSchema'
  | 'cloud.confirmSent'
  | 'cloud.resendEmail'
  | 'cloud.resendWait'
  | 'cloud.resendSent'
  | 'cloud.backToSignIn'
  | 'cloud.pendingConfirmationEmail'
  | 'cloud.backupLabel'
  | 'account.createTitle'
  | 'account.createSubmit'
  | 'account.alreadyHave'
  | 'account.showPassword'
  | 'account.hidePassword'
  | 'account.confirmPassword'
  | 'account.passwordMismatch'
  | 'account.avatarAdd'
  | 'account.avatarChoiceTitle'
  | 'account.chooseMascot'
  | 'account.importImage'
  | 'account.mascotTitle'
  | 'account.mascotConfirm'
  | 'account.mascotPicker.classic'
  | 'account.mascotPicker.openings'
  | 'account.mascotPicker.blind'
  | 'account.mascotPicker.puzzles'
  | 'account.mascotPicker.visualisation'
  | 'account.mascotPicker.quiz'
  | 'account.mascotPicker.parties'
  | 'account.avatarChange'
  | 'account.avatarRemove'
  | 'account.avatarCrop'
  | 'account.avatarUseFull'
  | 'account.avatarZoom'
  | 'account.avatarUnsupported'
  | 'account.avatarCropFailed'
  | 'account.avatarCropUnavailable'
  | 'account.avatarSaving'
  | 'account.avatarSyncFailed'
  | 'account.usernameRequired'
  | 'account.delete'
  | 'account.deleteTitle'
  | 'account.deleteBody'
  | 'account.deleteExport'
  | 'account.deleteReauth'
  | 'account.deleteConfirm'
  | 'account.deleteReauthFailed'
  | 'account.deleteFailed'
  | 'account.deleteOffline'
  | 'account.deleteUnavailable'
  | 'account.deleteSession'
  | 'account.deleteDone'
  | 'settings.languageNotation'
  | 'settings.languageUnifiedHint'
  | 'settings.boardDisplay'
  | 'settings.voiceDictation'
  | 'settings.testVoice'
  | 'settings.testVoiceOk'
  | 'settings.testVoiceFail'
  | 'settings.testVoicePhrase'
  | 'settings.defaultDifficulties'
  | 'settings.sessionDifficultyHint'
  | 'settings.resetSection'
  | 'settings.backupSection'
  | 'settings.previewSqliteSection'
  | 'settings.previewSqliteHint'
  | 'settings.previewSqliteMigrateOff'
  | 'settings.previewSqliteMigrateArmed'
  | 'settings.previewSqliteArmMigrate'
  | 'settings.previewSqliteArmMigrateTitle'
  | 'settings.previewSqliteArmMigrateBody'
  | 'settings.previewSqliteDisarm'
  | 'settings.previewSqliteRestart'
  | 'backup.title'
  | 'backup.subtitle'
  | 'backup.statusOk'
  | 'backup.statusNone'
  | 'backup.lastBackup'
  | 'backup.lastBackupNever'
  | 'backup.contentTitle'
  | 'backup.takeRemoteScoreWarning'
  | 'backup.scoreFileIncluded'
  | 'backup.scoreAccountMismatch'
  | 'backup.scoreBackupTooLarge'
  | 'backup.scoreInventory'
  | 'backup.scoreRestoreCount'
  | 'backup.scoreRestoreKeep'
  | 'backup.folders'
  | 'backup.libraryFolders'
  | 'backup.repertoireFolders'
  | 'backup.lines'
  | 'backup.openingLines'
  | 'backup.sheets'
  | 'backup.attempts'
  | 'backup.games'
  | 'backup.preferences'
  | 'backup.preferencesIncluded'
  | 'backup.fileSize'
  | 'backup.create'
  | 'backup.restore'
  | 'backup.creating'
  | 'backup.restoring'
  | 'backup.createSuccess'
  | 'backup.downloadStarted'
  | 'backup.savedToFolder'
  | 'backup.sharedFile'
  | 'backup.createFailed'
  | 'backup.metadataWarning'
  | 'backup.recoverExport'
  | 'backup.recoverMissing'
  | 'backup.accountChanged'
  | 'backup.sessionUnknown'
  | 'backup.restorePreviewTitle'
  | 'backup.restoreWarning'
  | 'backup.restoreConfirm'
  | 'backup.restoreCancel'
  | 'backup.restoreSuccess'
  | 'backup.restoreFailed'
  | 'backup.cloudAppliedReopen'
  | 'backup.cloudPending'
  | 'backup.restoreFailedVerified'
  | 'backup.restoreFailedUnconfirmed'
  | 'backup.accountMismatch'
  | 'backup.acceptMismatch'
  | 'backup.privacyNote'
  | 'backup.notEncrypted'
  | 'backup.syncHoldNote'
  | 'backup.syncHoldSuspended'
  | 'backup.releaseSyncHold'
  | 'backup.releaseSyncHoldBlocked'
  | 'backup.resumeOnMesDonnees'
  | 'backup.recoveryTitle'
  | 'backup.recoveryBody'
  | 'backup.recoveryRetry'
  | 'backup.recoveryBusy'
  | 'backup.invalidFile'
  | 'backup.progressCollect'
  | 'backup.progressEncode'
  | 'backup.progressWrite'
  | 'backup.progressValidate'
  | 'backup.progressSafety'
  | 'backup.progressApply'
  | 'backup.progressReload'
  | 'backup.folderCount'
  | 'backup.lineCount'
  | 'backup.sheetCount'
  | 'backup.attemptCount'
  | 'backup.gameCount'
  | 'backup.latestCard'
  | 'backup.previousCard'
  | 'backup.restoreThis'
  | 'backup.validityValid'
  | 'backup.validityInvalid'
  | 'backup.dateUnknown'
  | 'backup.inventoryUnavailable'
  | 'backup.libraryFolderCount'
  | 'backup.repertoireFolderCount'
  | 'backup.createSuccessAt'
  | 'backup.restoreSuccessAt'
  | 'backup.cloudTitle'
  | 'backup.cloudHint'
  | 'backup.cloudCreate'
  | 'backup.cloudEmpty'
  | 'backup.cloudSignIn'
  | 'backup.cloudUnavailable'
  | 'backup.cloudSessionExpired'
  | 'backup.cloudNetwork'
  | 'backup.cloudReconnect'
  | 'backup.cloudCreated'
  | 'backup.cloudDeduped'
  | 'backup.cloudFailed'
  | 'backup.cloudRestore'
  | 'backup.cloudRestoreWarning'
  | 'backup.cloudIntegrity'
  | 'backup.cloudAppNote'
  | 'backup.cloudStep'
  | 'backup.cloudCode'
  | 'backup.cloudWhen'
  | 'backup.cloudCopy'
  | 'backup.cloudCopied'
  | 'backup.cloudRetry'
  | 'backup.cloudJournalCopy'
  | 'backup.cloudJournalInterrupted'
  | 'backup.cloudStepConsultation'
  | 'backup.cloudStepPreparation'
  | 'backup.cloudStepTransfert'
  | 'backup.cloudStepValidation'
  | 'backup.cloudStepRestauration'
  | 'mesData.title'
  | 'mesData.subtitle'
  | 'mesData.syncSection'
  | 'mesData.synced'
  | 'mesData.scoreSynced'
  | 'mesData.syncMigration'
  | 'mesData.scoreSyncMigration'
  | 'mesData.scoreStoreUnavailable'
  | 'mesData.syncUnavailable'
  | 'mesData.syncSessionExpired'
  | 'mesData.syncConflict'
  | 'mesData.pending'
  | 'mesData.offline'
  | 'mesData.syncing'
  | 'mesData.error'
  | 'mesData.waitingWifi'
  | 'mesData.hold'
  | 'mesData.lastSync'
  | 'mesData.lastSyncNever'
  | 'mesData.syncNow'
  | 'mesData.cloudBackups'
  | 'mesData.cloudBackupsHint'
  | 'mesData.createCloudBackup'
  | 'mesData.cloudBackupEmpty'
  | 'mesData.cloudBackupUnavailable'
  | 'mesData.cloudBackupMigrationPending'
  | 'mesData.cloudBackupAccessDenied'
  | 'mesData.cloudBackupCreated'
  | 'mesData.cloudBackupFailed'
  | 'mesData.cloudBackupDeduped'
  | 'mesData.restoreCloud'
  | 'mesData.localBackupsLink'
  | 'mesData.prefsSection'
  | 'mesData.autoSync'
  | 'mesData.wifiOnly'
  | 'mesData.enabled'
  | 'mesData.disabled'
  | 'mesData.postRestoreTitle'
  | 'mesData.postRestoreBody'
  | 'mesData.keepLocal'
  | 'mesData.keepLocalUnavailable'
  | 'mesData.takeRemote'
  | 'mesData.defer'
  | 'mesData.localSummary'
  | 'mesData.remoteSummary'
  | 'mesData.identical'
  | 'mesData.quotaReached'
  | 'mesData.conflictsSection'
  | 'mesData.conflictsCount'
  | 'mesData.conflictsEmpty'
  | 'mesData.conflictKeepCurrent'
  | 'mesData.conflictKeepAlternate'
  | 'mesData.conflictKeepBoth'
  | 'mesData.conflictConfirm'
  | 'mesData.conflictShowFull'
  | 'mesData.conflictHideFull'
  | 'mesData.lastAutoBackup'
  | 'mesData.lastManualBackup'
  | 'mesData.backupAutomatic'
  | 'mesData.backupManual'
  | 'mesData.showAllBackups'
  | 'mesData.networkError'
  | 'community.title'
  | 'community.lead'
  | 'community.hubHint'
  | 'community.searchPlaceholder'
  | 'community.filterAll'
  | 'community.filterWhite'
  | 'community.filterBlack'
  | 'community.filterFrench'
  | 'community.sortPopular'
  | 'community.sortNewest'
  | 'community.sortUpdated'
  | 'community.myPublications'
  | 'community.byAuthorSide'
  | 'community.sideWhite'
  | 'community.sideBlack'
  | 'community.lineCount'
  | 'community.tagComments'
  | 'community.tagSheets'
  | 'community.explore'
  | 'community.mockNote'
  | 'community.loadError'
  | 'community.empty'
  | 'community.missing'
  | 'community.inventory'
  | 'community.treePreview'
  | 'community.sheetsPreview'
  | 'community.sheetForFolder'
  | 'community.download'
  | 'community.downloadHint'
  | 'community.downloadSuccess'
  | 'community.downloadSuccessBody'
  | 'community.downloadFailed'
  | 'community.openLocal'
  | 'community.signInToDownload'
  | 'community.signInRequired'
  | 'community.updatedSinceDownload'
  | 'community.updatedSinceDownloadHint'
  | 'community.previewTitle'
  | 'community.previewReadonly'
  | 'community.publishTitle'
  | 'community.updatePublication'
  | 'community.publishLead'
  | 'community.fieldTitle'
  | 'community.fieldDescription'
  | 'community.fieldAuthor'
  | 'community.fieldSide'
  | 'community.fieldLanguage'
  | 'community.publishPreviewStats'
  | 'community.publishExclusions'
  | 'community.rightsAttest'
  | 'community.publishConfirm'
  | 'community.publishSuccess'
  | 'community.publishSuccessBody'
  | 'community.publishFailed'
  | 'community.viewPublication'
  | 'community.mineEmpty'
  | 'community.withdraw'
  | 'community.withdrawConfirm'
  | 'community.withdrawn'
  | 'community.publishAction'
  | 'community.catalogNotSignedIn'
  | 'community.catalogUnconfigured'
  | 'community.catalogMigrationUnavailable'
  | 'community.catalogOffline'
  | 'community.metaUpdated'
  | 'community.commentCoverage'
  | 'community.selectItems'
  | 'community.selectItemsHint'
  | 'community.diffNew'
  | 'community.diffModified'
  | 'community.diffUnchanged'
  | 'community.diffRemoved'
  | 'community.removedItemsNote'
  | 'community.downloadSelected'
  | 'community.downloadSuccessPendingCount'
  | 'community.reportTitle'
  | 'community.reportConfirm'
  | 'community.reportReasonPlaceholder'
  | 'community.reportSubmit'
  | 'community.reportSent'
  | 'community.reportSentBody'
  | 'community.reportFailed'
  | 'settings.levelDecrease'
  | 'settings.levelIncrease'
  | 'settings.title'
  | 'settings.dictationPace'
  | 'settings.dictationPaceHint'
  | 'settings.dictationPaceDesc'
  | 'settings.paceSlow'
  | 'settings.paceQuiteSlow'
  | 'settings.paceMedium'
  | 'settings.paceQuiteFast'
  | 'settings.paceFast'
  // Modes
  | 'modes.classic.title'
  | 'modes.classic.description'
  | 'modes.openings.title'
  | 'modes.openings.description'
  | 'modes.blind.title'
  | 'modes.blind.description'
  | 'modes.puzzles.title'
  | 'modes.puzzles.description'
  | 'modes.visualisation.title'
  | 'modes.visualisation.description'
  | 'modes.quiz-ouverture.title'
  | 'modes.quiz-ouverture.description'
  | 'modes.parties.title'
  | 'modes.parties.description'
  | 'parties.title'
  | 'parties.subtitle'
  | 'parties.importPgn'
  | 'parties.importPgnFen'
  | 'parties.startFromInitial'
  | 'parties.createFolderFab'
  | 'parties.createFolderA11y'
  | 'parties.unfiledFolder'
  | 'parties.systemFolder'
  | 'parties.importFilePgn'
  | 'parties.importFileTab'
  | 'parties.pastePgn'
  | 'parties.pastePgnPlaceholder'
  | 'parties.importInProgress'
  | 'parties.importFailedStep'
  | 'parties.duplicateExistsTitle'
  | 'parties.duplicateExistsBody'
  | 'parties.importDiagnosticTitle'
  | 'parties.importDiagnosticCopy'
  | 'parties.importDiagnosticCopied'
  | 'parties.pasteFen'
  | 'parties.pasteFenPlaceholder'
  | 'parties.pgnInvalid'
  | 'parties.fenInvalid'
  | 'parties.saveAnalysis'
  | 'parties.savedToUnfiled'
  | 'parties.savedNamedToUnfiled'
  | 'parties.saveNameTitle'
  | 'parties.saveNameHint'
  | 'parties.alreadySaved'
  | 'parties.savedChanges'
  | 'parties.saveConflict'
  | 'parties.editComment'
  | 'parties.addComment'
  | 'parties.deleteComment'
  | 'parties.commentPlaceholder'
  | 'parties.importTitle'
  | 'parties.importLibraryNotice'
  | 'parties.fenNotForLibrary'
  | 'parties.libraryImportResult'
  | 'parties.platformSection'
  | 'parties.platformChessCom'
  | 'parties.platformChessComBody'
  | 'parties.platformLichess'
  | 'parties.platformLichessBody'
  | 'parties.platformOpen'
  | 'parties.platformOpenFailed'
  | 'parties.platformLichessApiNote'
  | 'parties.platformChessComApiNote'
  | 'parties.lichessFetchTitle'
  | 'parties.lichessFetchHint'
  | 'parties.lichessUsernamePlaceholder'
  | 'parties.lichessFetchAction'
  | 'parties.lichessFetch.network'
  | 'parties.lichessFetch.not-found'
  | 'parties.lichessFetch.rate-limit'
  | 'parties.lichessFetch.unsupported'
  | 'parties.lichessFetch.invalid-username'
  | 'parties.lichessFetch.no-games'
  | 'parties.lichessFetch.parse'
  | 'parties.lichessFetch.server'
  | 'parties.lichessFetch.cancelled'
  | 'parties.chesscomFetch.network'
  | 'parties.chesscomFetch.not-found'
  | 'parties.chesscomFetch.rate-limit'
  | 'parties.chesscomFetch.unsupported'
  | 'parties.chesscomFetch.invalid-username'
  | 'parties.chesscomFetch.no-games'
  | 'parties.chesscomFetch.parse'
  | 'parties.chesscomFetch.server'
  | 'parties.chesscomFetch.cancelled'
  | 'parties.platformUsernamePlaceholder'
  | 'parties.platformFetchAction'
  | 'parties.platformRetry'
  | 'parties.platformSelectTitle'
  | 'parties.platformSelectNew'
  | 'parties.platformAlreadyImported'
  | 'parties.platformOpenAnalysis'
  | 'parties.platformCompareRepertoire'
  | 'parties.platformFetch.cancelled'
  | 'parties.platformFetch.no-new'
  | 'parties.platformFetch.partial'
  | 'parties.openLibrary'
  | 'parties.repertoireAnalysisTitle'
  | 'parties.repertoireStudiedSide'
  | 'parties.repertoireChooseSide'
  | 'parties.repertoireChooseSideBody'
  | 'parties.repertoireSummary'
  | 'parties.repertoireCorrespondence'
  | 'parties.repertoireTimeline'
  | 'parties.repertoireDivergence'
  | 'parties.repertoireActions'
  | 'parties.repertoireConformingMoves'
  | 'parties.repertoireFirstExit'
  | 'parties.repertoireExitPersonal'
  | 'parties.repertoireExitOpponent'
  | 'parties.repertoireExitEnd'
  | 'parties.repertoireExitNone'
  | 'parties.repertoirePrepared'
  | 'parties.repertoireConsultCourse'
  | 'parties.repertoireRetrain'
  | 'parties.repertoireSeePgn'
  | 'parties.repertoireAnalyze'
  | 'parties.repertoireOpenTree'
  | 'parties.repertoireFolderSheet'
  | 'parties.repertoirePresent'
  | 'parties.repertoireAlternate'
  | 'parties.repertoireYouLeft'
  | 'parties.repertoireOpponentLeft'
  | 'parties.repertoireEndPrep'
  | 'parties.repertoireTranspose'
  | 'parties.repertoireOutOfBook'
  | 'parties.repertoireConformity'
  | 'parties.repertoireConformityUndefined'
  | 'parties.repertoireConformityExplained'
  | 'parties.repertoirePlayed'
  | 'parties.repertoireNotBad'
  | 'parties.repertoireRetrainFromStart'
  | 'parties.repertoireOpenCourse'
  | 'parties.repertoireUncovered'
  | 'parties.repertoireEmpty'
  | 'parties.repertoireInvalidFen'
  | 'parties.repertoirePickVariant'
  | 'parties.gameMissing'
  | 'parties.emptyFolder'
  | 'parties.moveGame'
  | 'parties.folderLocked'
  | 'parties.anyliseurProfileFastDesc'
  | 'parties.anyliseurProfileNormalDesc'
  | 'parties.anyliseurProfileDeepDesc'
  | 'parties.anyliseurProfileMetric'
  | 'parties.empty'
  | 'parties.noMeta'
  | 'parties.moveCount'
  | 'parties.importOk'
  | 'parties.importProgress'
  | 'parties.importRenameOffer'
  | 'parties.multiSelectTitle'
  | 'parties.multiSelectCount'
  | 'parties.gameSelectTitle'
  | 'parties.gameSelectFound'
  | 'parties.gameSelectSearch'
  | 'parties.gameSelectMax'
  | 'parties.gameSelectEmpty'
  | 'parties.gameSelectIndexed'
  | 'parties.importSelectedCount'
  | 'parties.newFolder'
  | 'parties.folderDeleteTitle'
  | 'parties.folderDeleteConfirm'
  | 'parties.folderDeleteAll'
  | 'parties.importDuplicates'
  | 'parties.importSkipped'
  | 'parties.importNone'
  | 'parties.importFailed'
  | 'parties.deleteTitle'
  | 'parties.deleteConfirmMessage'
  | 'parties.deleteConfirm'
  | 'parties.voiceCommands'
  | 'parties.nameRequired'
  | 'parties.importCancelled'
  | 'parties.importAction'
  | 'parties.gameNamePlaceholder'
  | 'parties.gameName'
  | 'parties.reader'
  | 'parties.play'
  | 'parties.pause'
  | 'parties.prev'
  | 'parties.next'
  | 'parties.start'
  | 'parties.end'
  | 'parties.repeat'
  | 'parties.hideMoves'
  | 'parties.showMoves'
  | 'parties.interval'
  | 'parties.progress'
  | 'parties.endOfGame'
  | 'parties.backToLibrary'
  | 'parties.notFound'
  | 'parties.loading'
  | 'parties.openAnalyzer'
  | 'parties.openWorkspace'
  | 'parties.workspace'
  | 'parties.workspaceSubtitle'
  | 'parties.parseError'
  | 'parties.parseErrorHint'
  | 'parties.analyzerLoad'
  | 'parties.analyzerPaste'
  | 'parties.analyzerEmpty'
  | 'parties.analyzerSubtitle'
  | 'parties.analyzer'
  | 'parties.flipBoard'
  | 'parties.anyliseurTabGame'
  | 'parties.anyliseurTabAnalysis'
  | 'parties.anyliseurProfileFast'
  | 'parties.anyliseurProfileNormal'
  | 'parties.anyliseurProfileDeep'
  | 'parties.anyliseurExport'
  | 'parties.anyliseurExportDone'
  | 'parties.anyliseurExportFail'
  | 'parties.anyliseurOpenReader'
  | 'parties.anyliseurArrowsOn'
  | 'parties.anyliseurArrowsOff'
  | 'parties.anyliseurUnavailable'
  | 'parties.anyliseurRetry'
  | 'parties.anyliseurInitializing'
  | 'parties.anyliseurAnalyzing'
  | 'parties.anyliseurReady'
  | 'parties.anyliseurProgress'
  | 'parties.anyliseurProgressMain'
  | 'parties.anyliseurProgressVariants'
  | 'parties.anyliseurPlayed'
  | 'parties.anyliseurBest'
  | 'parties.anyliseurBefore'
  | 'parties.anyliseurAfter'
  | 'parties.anyliseurBestMoves'
  | 'parties.anyliseurWaiting'
  | 'parties.anyliseurMore'
  | 'parties.anyliseurLess'
  | 'parties.anyliseurCurve'
  | 'parties.anyliseurPossibilities'
  | 'parties.anyliseurLiveMoves'
  | 'parties.anyliseurPerspective'
  | 'parties.anyliseurEvalMissing'
  | 'parties.anyliseurEvalIncomplete'
  | 'parties.anyliseurTerminal'
  | 'parties.anyliseurBestPreview'
  | 'parties.anyliseurScaleCapped'
  | 'parties.anyliseurBestUnavailable'
  | 'parties.anyliseurSelectMove'
  | 'parties.anyliseurAnalyzed'
  | 'parties.anyliseurReanalyze'
  | 'parties.anyliseurExportIncludeEvals'
  | 'parties.anyliseurExportCopyPgn'
  | 'parties.anyliseurExportDownloadPgn'
  | 'parties.anyliseurExportCopyFen'
  | 'parties.anyliseurExportDownloadFen'
  | 'parties.anyliseurImportFile'
  | 'parties.anyliseurImportPaste'
  | 'parties.anyliseurImportLibrary'
  | 'parties.anyliseurImportInvalid'
  | 'parties.anyliseurMultiGameChoice'
  | 'parties.anyliseurFenLoaded'
  | 'parties.anyliseurA11yFlip'
  | 'parties.anyliseurA11yFlipHint'
  | 'parties.anyliseurA11yArrowsHint'
  | 'parties.anyliseurA11yProfile'
  | 'parties.anyliseurA11yProfileHint'
  | 'parties.anyliseurA11yImport'
  | 'parties.anyliseurA11yImportHint'
  | 'parties.anyliseurA11yExportHint'
  | 'parties.anyliseurA11yOpenReaderHint'
  | 'parties.anyliseurA11yReturn'
  | 'parties.anyliseurA11yReturnHint'
  | 'parties.anyliseurProfileTitle'
  | 'parties.anyliseurProfileHint'
  | 'parties.anyliseurProfileClose'
  // Game shared
  | 'game.movesPlayed'
  | 'game.exportPgn'
  | 'game.export'
  | 'game.yourTurn'
  | 'game.opponentThinking'
  | 'game.opponentPreparing'
  | 'game.opponentFailed'
  | 'game.opponentRetry'
  | 'game.unrecognized'
  | 'game.ambiguous'
  | 'game.illegal'
  | 'game.heard'
  | 'game.configure'
  | 'game.composeOrDictate'
  | 'game.startsHere'
  | 'game.check'
  | 'game.checkmate'
  | 'game.stalemate'
  | 'game.draw'
  | 'game.drawRepetition'
  | 'game.drawMaterial'
  | 'game.gameOver'
  | 'game.timeoutWinWhite'
  | 'game.timeoutWinBlack'
  | 'game.timeoutDraw'
  | 'classic.timeControlSection'
  | 'classic.time.unlimited'
  | 'classic.time.bullet'
  | 'classic.time.blitz'
  | 'classic.time.rapid'
  | 'classic.timeUnlimitedDetail'
  | 'classic.timeBulletDetail'
  | 'classic.timeBlitzDetail'
  | 'classic.timeRapidDetail'
  | 'classic.assistanceSection'
  | 'classic.liveAnalysis'
  | 'classic.liveAnalysisHint'
  | 'classic.bestMoveArrow'
  | 'classic.bestMoveArrowHint'
  | 'classic.assistOn'
  | 'classic.assistOff'
  | 'classic.you'
  | 'classic.opponent'
  | 'game.undoToStartStatus'
  | 'game.undoToStartSpeak'
  | 'game.undoOpponentSpeak'
  | 'game.sideToMoveWhite'
  | 'game.sideToMoveBlack'
  | 'game.perspectiveWhite'
  | 'game.perspectiveBlack'
  | 'game.playAsWhite'
  | 'game.playAsBlack'
  | 'game.emptyHistory'
  | 'game.promotion'
  | 'keypad.showClassic'
  // Keypad
  | 'keypad.a11y'
  | 'keypad.clear'
  | 'keypad.show'
  | 'keypad.hide'
  | 'keypad.systemOn'
  | 'keypad.systemOff'
  // A11y
  | 'a11y.back'
  | 'a11y.voiceMute'
  | 'a11y.voiceUnmute'
  | 'a11y.boardHide'
  | 'a11y.boardShow'
  | 'a11y.coordsHide'
  | 'a11y.coordsShow'
  | 'a11y.boardHidden'
  | 'a11y.validateMove'
  | 'a11y.randomCamp'
  | 'a11y.moveRecognized'
  | 'a11y.listening'
  | 'a11y.speak'
  | 'a11y.fullMoves'
  | 'a11y.speed'
  | 'a11y.voiceSpeed'
  | 'a11y.pgnEnable'
  | 'a11y.pgnDisable'
  | 'a11y.questionCorrect'
  | 'a11y.questionIncorrect'
  | 'a11y.illustration'
  | 'a11y.errorDetails'
  | 'a11y.closeErrorDetails'
  // Errors / empty
  | 'errors.generic'
  | 'errors.tryAgain'
  | 'errors.notFoundTitle'
  | 'errors.notFoundBody'
  | 'errors.goHome'
  | 'errors.noPgn'
  | 'errors.noRecords'
  | 'errors.repertoireLoad'
  | 'errors.invalidMove'
  | 'errors.noPuzzle'
  | 'errors.micDenied'
  | 'errors.voiceUnavailable'
  | 'errors.folderNotFound'
  | 'errors.folderEmptyName'
  | 'errors.folderExists'
  | 'errors.pgnEmpty'
  | 'errors.pgnNotFound'
  | 'errors.filePgnNotFound'
  | 'errors.systemFolderProtected'
  | 'errors.folderNotEmpty'
  | 'errors.folderCycle'
  // Openings
  | 'openings.title'
  | 'openings.repertoires'
  | 'openings.new'
  | 'openings.deleteFolderTitle'
  | 'openings.deleteFolderBody'
  | 'openings.deleteEmptyFolderBody'
  | 'openings.deleteFolderKeepBody'
  | 'openings.deleteFolderKeepRootBody'
  | 'openings.keepContents'
  | 'openings.createSubfolder'
  | 'openings.moveFolder'
  | 'openings.moveToTitle'
  | 'openings.moveToRootWhite'
  | 'openings.moveToRootBlack'
  | 'openings.selectStudies'
  | 'openings.cancelSelection'
  | 'openings.moveSelection'
  | 'openings.selectAll'
  | 'openings.selectedCount'
  | 'openings.treeContents'
  | 'openings.subtreeLines'
  | 'openings.sortMenu'
  | 'openings.sortMenuHint'
  | 'openings.sortManual'
  | 'openings.sortNameAsc'
  | 'openings.sortNameDesc'
  | 'openings.sortCreatedAsc'
  | 'openings.sortCreatedDesc'
  | 'openings.sortUpdatedAsc'
  | 'openings.sortUpdatedDesc'
  | 'openings.reorderUp'
  | 'openings.reorderDown'
  | 'openings.dragHandle'
  | 'openings.breadcrumbRoot'
  | 'openings.learnSubtreeHint'
  | 'openings.accountRequiredTitle'
  | 'openings.accountRequiredBody'
  | 'openings.expandFolder'
  | 'openings.collapseFolder'
  | 'openings.deleteFileTitle'
  | 'openings.deleteFileBody'
  | 'openings.import'
  | 'openings.importDestination'
  | 'openings.replace'
  | 'openings.exercises'
  | 'openings.playVsRepertoire'
  | 'openings.continueLine'
  | 'openings.folderMissing'
  | 'openings.repertoire'
  | 'openings.theory'
  | 'openings.stockfish'
  | 'openings.viewTheoryLine'
  | 'openings.theoryDeviation'
  | 'openings.theoryComplete'
  | 'openings.leftTheory'
  | 'openings.endOfTheoreticalLine'
  | 'openings.restartLine'
  | 'openings.nextLine'
  | 'openings.continueVsStockfish'
  | 'openings.moreActions'
  | 'openings.wrongMoveShort'
  | 'openings.moveHistoryPlayer'
  | 'openings.moveHistoryOpponent'
  | 'openings.commentExpand'
  | 'openings.commentCollapse'
  | 'openings.positionView'
  | 'openings.undoThinkAgain'
  | 'openings.showExpectedMove'
  | 'openings.showFullLine'
  | 'openings.assistHint'
  | 'openings.assistRevealMove'
  | 'openings.assistRevealLine'
  | 'openings.assistHintTitle'
  | 'openings.assistRevealMoveTitle'
  | 'openings.assistRevealLineTitle'
  | 'openings.assistHintStatus'
  | 'openings.assistPreciseHint'
  | 'openings.assistPreciseHintStatus'
  | 'openings.assistPieceKing'
  | 'openings.assistPieceQueen'
  | 'openings.assistPieceRook'
  | 'openings.assistPieceBishop'
  | 'openings.assistPieceKnight'
  | 'openings.assistPiecePawn'
  | 'openings.assistPieceNameKing'
  | 'openings.assistPieceNameQueen'
  | 'openings.assistPieceNameRook'
  | 'openings.assistPieceNameBishop'
  | 'openings.assistPieceNameKnight'
  | 'openings.assistPieceNamePawn'
  | 'openings.variantSwitchAccepted'
  | 'openings.variantOffReviewProgramme'
  | 'openings.variantLeftTargetedScope'
  | 'openings.trainTitle'
  | 'openings.hubTrainHint'
  | 'openings.hubMyOpenings'
  | 'openings.hubReviewCta'
  | 'openings.hubReviewModes'
  | 'openings.hubLearnDiscover'
  | 'openings.hubProgressTitle'
  | 'openings.hubProgressHint'
  | 'openings.hubTreeExplore'
  | 'openings.hubMyRepertoire'
  | 'openings.hubMyRepertoireHint'
  | 'openings.hubAnalyzeGames'
  | 'openings.hubAnalyzeGamesHint'
  | 'openings.hubCommunityShared'
  | 'openings.strategyIntelligentShort'
  | 'openings.strategyManualShort'
  | 'openings.reviewLinesToWork'
  | 'openings.reviewSelectAtLeastOne'
  | 'openings.reviewShowAllLines'
  | 'openings.reviewReasonDue'
  | 'openings.reviewReasonConsolidate'
  | 'openings.reviewReasonFrequent'
  | 'openings.reviewReasonNew'
  | 'openings.reviewReasonManual'
  | 'openings.reviewReasonRandom'
  | 'openings.hubManageShort'
  | 'openings.hubManageHint'
  | 'openings.hubSummaryFolders'
  | 'openings.hubSummaryFiles'
  | 'openings.hubSummaryWhite'
  | 'openings.hubSummaryBlack'
  | 'openings.trainLead'
  | 'openings.trainProgrammeTitle'
  | 'openings.trainExclusiveHint'
  | 'openings.trainCounter.toReview'
  | 'openings.trainCounter.toConsolidate'
  | 'openings.trainCounter.frequentErrors'
  | 'openings.trainCounter.toLearnActivated'
  | 'openings.trainStartCta'
  | 'openings.trainBeginPlay'
  | 'openings.trainBeginRecite'
  | 'openings.trainStartPlay'
  | 'openings.trainStartRecite'
  | 'openings.trainModePlay'
  | 'openings.trainModeRecite'
  | 'openings.lot12dCompare'
  | 'openings.lot12dExact'
  | 'openings.lot12dSimilar'
  | 'openings.lot12dPosition'
  | 'openings.lot12dMoves'
  | 'openings.lot12dVariants'
  | 'openings.lot12dComments'
  | 'openings.lot12dAnnotations'
  | 'openings.lot12dSide'
  | 'openings.lot12dSame'
  | 'openings.lot12dDifferent'
  | 'openings.lot12dRename'
  | 'openings.lot12dKeepBoth'
  | 'openings.lot12dDuplicateError'
  | 'openings.lot12dDueCount'
  | 'openings.lot12dStart'
  | 'openings.lot12dMode'
  | 'openings.lot12dShared'
  | 'openings.lot12dProgress'
  | 'openings.lot12dHistory'
  | 'openings.lot12dActivity'
  | 'openings.lot12dFilter'
  | 'openings.lot12dCommunity'
  | 'openings.lot12dGames'
  | 'openings.lot12dGamesHint'
  | 'openings.lot12dLibrary'
  | 'openings.lot12dModeRates'
  | 'community.catalogExpired'
  | 'community.catalogAccount'
  | 'openings.trainModeHint'
  | 'openings.trainFolderAll'
  | 'openings.trainFolderRecursiveHint'
  | 'openings.trainFrequentErrorUnits'
  | 'openings.trainScheduleLegend'
  | 'openings.trainScheduleOverdue'
  | 'openings.trainLoadErrorTitle'
  | 'openings.trainRetry'
  | 'openings.trainOpenSheet'
  | 'openings.trainWhyTitle'
  | 'openings.trainScheduleTitle'
  | 'openings.trainLearningTitle'
  | 'openings.trainLearningBody'
  | 'openings.trainLearningCta'
  | 'openings.trainScopeAll'
  | 'openings.trainScopeWhite'
  | 'openings.trainScopeBlack'
  | 'openings.trainNoActivationTitle'
  | 'openings.trainNoActivationBody'
  | 'openings.trainNoDue'
  | 'openings.trainNoRecommendations'
  | 'openings.trainNoPick'
  | 'openings.trainReason.due-today'
  | 'openings.trainReason.overdue-days'
  | 'openings.trainReason.near-due'
  | 'openings.trainReason.fragile'
  | 'openings.trainReason.frequent-errors'
  | 'openings.trainReason.recent-reveal'
  | 'openings.trainReason.recent-assisted'
  | 'openings.trainReason.consolidate'
  | 'openings.trainReason.activated-never-evaluated'
  | 'openings.trainReason.new-line'
  | 'openings.trainReason.manual'
  | 'openings.trainReason.no-due-consolidate'
  | 'openings.trainReason.fallback'
  | 'openings.trainLearnKind.recent-folder'
  | 'openings.trainLearnKind.started-unacquired'
  | 'openings.trainLearnKind.unworked-in-folder'
  | 'openings.trainLearnKind.known-not-activated'
  | 'openings.viewCourse'
  | 'openings.replayLine'
  | 'openings.finishReview'
  | 'openings.tryOtherVariant'
  | 'openings.tryOtherOpenings'
  | 'openings.quitExercise'
  | 'openings.hideBoard'
  | 'openings.analyzeCourse'
  | 'openings.sessionLengthFreeNote'
  | 'records.opening.perfectStreak'
  | 'records.opening.sessionCount'
  | 'records.opening.bestFirstTry'
  | 'records.opening.play'
  | 'records.opening.recite'
  | 'records.opening.ambiguous'
  | 'openings.moveOr'
  | 'openings.expectedMove'
  | 'openings.theoryCompleteContinuing'
  | 'openings.theoryLineTitle'
  | 'openings.playedMoveHeading'
  | 'openings.availableTheoryMoves'
  | 'openings.close'
  | 'openings.theoryReport'
  | 'openings.theoryReportComplete'
  | 'openings.returnToRepertoire'
  | 'openings.yourTurnContinue'
  | 'openings.lineComplete'
  | 'openings.lineFinishedTitle'
  | 'openings.lineFinishedErrors'
  | 'openings.lineFinishedRevealed'
  | 'openings.lineFinishedLifetime'
  | 'openings.reviewMoveSingular'
  | 'openings.reviewMovePlural'
  | 'openings.reviewRevealedSingular'
  | 'openings.reviewRevealedPlural'
  | 'openings.pgnCommentHeading'
  | 'openings.seeFinalComment'
  | 'openings.finalCommentTitle'
  | 'openings.finalCommentExpand'
  | 'openings.finalCommentCollapse'
  | 'openings.voiceSpeed'
  | 'openings.startLine'
  | 'openings.positionReached'
  | 'openings.importPgn'
  | 'openings.importModalTitle'
  | 'openings.replaceModalTitle'
  | 'openings.pgnEvent'
  | 'openings.sidePickerTitle'
  // Blind / memorization
  | 'blind.title'
  | 'blind.listenReconstruct'
  | 'blind.listenReconstructDesc'
  | 'blind.watchRecite'
  | 'blind.watchReciteDesc'
  | 'blind.fullMoves'
  | 'blind.generate'
  | 'blind.recitation'
  | 'blind.reconstruction'
  | 'blind.recognized'
  | 'blind.skip'
  | 'blind.hint'
  | 'blind.recitePrompt'
  | 'blind.reconstructPrompt'
  | 'blind.moveSkipped'
  | 'blind.illegal'
  | 'blind.correct'
  | 'blind.moveError'
  | 'blind.expectedMove'
  | 'blind.hintUsed'
  | 'blind.recordListen'
  | 'blind.recordWatch'
  // Puzzles
  | 'puzzle.title'
  | 'puzzle.nextMove'
  | 'puzzle.nextMoveLabel'
  | 'puzzle.sideWhite'
  | 'puzzle.sideBlack'
  | 'puzzle.youPlayWhite'
  | 'puzzle.youPlayBlack'
  | 'puzzle.plyAnnounce'
  | 'puzzle.plyAnnounceNoReply'
  | 'puzzle.solution'
  | 'puzzle.solved'
  | 'puzzle.solvedWithHelp'
  | 'puzzle.illegal'
  | 'puzzle.incorrect'
  | 'puzzle.correct'
  | 'puzzle.repeated'
  | 'puzzle.unsolved'
  | 'puzzle.findMove'
  | 'puzzle.replaying'
  | 'puzzle.hubTitle'
  // Vision / mental
  | 'vision.title'
  | 'vision.subtitle'
  | 'vision.mental'
  | 'vision.mentalDesc'
  | 'vision.nommer'
  | 'vision.nommerDesc'
  | 'vision.jouer'
  | 'vision.jouerDesc'
  | 'vision.incorrectRetry'
  | 'vision.correct'
  | 'vision.records'
  | 'vision.fullMovesHint'
  | 'vision.perspective'
  | 'vision.dictate'
  | 'vision.showBoard'
  | 'vision.sequence'
  | 'vision.questionProgress'
  | 'vision.relisten'
  | 'vision.answerPlaceholder'
  | 'vision.finishedScore'
  | 'vision.helpUsed'
  | 'vision.yourAnswer'
  | 'vision.newSequence'
  | 'vision.nommerIntro'
  | 'vision.jouerIntro'
  | 'vision.lastMovePrompt'
  | 'vision.unrecognizedRetry'
  | 'vision.nommerPlaceholder'
  | 'vision.namedCorrect'
  | 'vision.playedCorrect'
  | 'vision.currentRecord'
  | 'vision.viewRecords'
  | 'vision.scoreLabel'
  | 'vision.scoreHeading'
  | 'vision.newRecord'
  | 'vision.wrongCount'
  | 'vision.recordValue'
  // Quiz
  | 'quiz.title'
  | 'quiz.subtitle'
  | 'quiz.quiz'
  | 'quiz.culture'
  | 'quiz.cultureDesc'
  | 'quiz.cultureMixed'
  | 'quiz.quelle'
  | 'quiz.quelleDesc'
  | 'quiz.quelleIntro'
  | 'quiz.quelleLevel.debutant'
  | 'quiz.quelleLevel.confirme'
  | 'quiz.quelleLevel.expert'
  | 'quiz.quelleLevel.grandMaitre'
  | 'quiz.defendsNulle'
  | 'quiz.defendsNullePageTitle'
  | 'quiz.defendsNulleDesc'
  | 'quiz.defendsNulleLead'
  | 'quiz.defendsNulleProgress'
  | 'quiz.defendsNulleThinking'
  | 'quiz.defendsNullePreparing'
  | 'quiz.defendsNulleReflecting'
  | 'quiz.defendsNulleLoading'
  | 'quiz.defendsNulleAgain'
  | 'quiz.defendsNulleNext'
  | 'quiz.defendsNulleContinue'
  | 'quiz.defendsNulleRestart'
  | 'quiz.defendsNulleAnother'
  | 'quiz.defendsNulleEngineUnavailable'
  | 'quiz.stockfishPreparing'
  | 'quiz.stockfishWebError'
  | 'quiz.stockfishNativeUnavailable'
  | 'quiz.stockfishRetry'
  | 'quiz.stockfishBack'
  | 'quiz.positionNotFound'
  | 'quiz.stockfishDevDetail'
  | 'quiz.endgameNewFinales'
  | 'quiz.endgameNewFinalesDesc'
  | 'quiz.endgameTryAgain'
  | 'quiz.endgameTryAgainDesc'
  | 'quiz.endgameTryAgainEmpty'
  | 'quiz.endgamePoolExhausted'
  | 'quiz.endgamePoolPreparing'
  | 'quiz.endgameMovesResisted'
  | 'quiz.endgameHideGauge'
  | 'quiz.endgameShowGauge'
  | 'quiz.endgameOffScore'
  | 'quiz.endgameVerifying'
  | 'quiz.endgameThisAttempt'
  | 'quiz.endgamePrevAttempt'
  | 'quiz.endgameBestAttempt'
  | 'quiz.endgameAnalyse'
  | 'quiz.analyseGame'
  | 'quiz.analysePosition'
  | 'quiz.endgameAddTryAgain'
  | 'quiz.endgameAddedTryAgain'
  | 'quiz.endgameRetry'
  | 'quiz.endgameContinuePosition'
  | 'quiz.endgameContinueOffScore'
  | 'quiz.endgameRemoveTryAgain'
  | 'quiz.endgameBackMenu'
  | 'quiz.ddNewFinale'
  | 'quiz.ddNewFinaleSubtitle'
  | 'quiz.ddReviewFinales'
  | 'quiz.ddReviewSubtitle'
  | 'quiz.ddHistory'
  | 'quiz.ddHistorySubtitle'
  | 'quiz.ddFavoritesEmpty'
  | 'quiz.ddHistoryEmpty'
  | 'quiz.ddDefendWithWhite'
  | 'quiz.ddDefendWithBlack'
  | 'quiz.ddResultDraw'
  | 'quiz.ddResultStalemate'
  | 'quiz.ddResultLoss'
  | 'quiz.ddResultWin'
  | 'quiz.ddResultInterrupted'
  | 'quiz.ddResultUnknown'
  | 'quiz.ddDecisiveMove'
  | 'quiz.ddAfterMove'
  | 'quiz.ddBeforeMove'
  | 'quiz.ddKeepDraw'
  | 'quiz.ddMoreAlternatives'
  | 'quiz.ddNoAlternatives'
  | 'quiz.ddDiagnosticUncertain'
  | 'quiz.ddEvalMissing'
  | 'quiz.ddEvalPerspective'
  | 'quiz.ddUnstarTitle'
  | 'quiz.ddUnstarConfirm'
  | 'quiz.ddStarAdd'
  | 'quiz.ddStarRemove'
  | 'quiz.endgameObjectiveWin'
  | 'quiz.endgameObjectiveDraw'
  | 'quiz.endgameOfferDraw'
  | 'quiz.endgameCopyFen'
  | 'quiz.endgameFenCopied'
  | 'quiz.endgameReplay'
  | 'quiz.theoreticalEndgameTitle'
  | 'quiz.theoreticalEndgameDesc'
  | 'quiz.theoreticalEndgameLead'
  | 'quiz.theoreticalRandom'
  | 'quiz.theoreticalViewList'
  | 'quiz.theoreticalViewCards'
  | 'quiz.theoreticalAllMastered'
  | 'quiz.theoreticalNoAttempts'
  | 'quiz.theoreticalCompleted'
  | 'quiz.theoreticalObjectiveWin'
  | 'quiz.theoreticalObjectiveDraw'
  | 'quiz.theoreticalObjectiveStopPawn'
  | 'quiz.theoreticalObjectivePromote'
  | 'quiz.theoreticalMovesPlayed'
  | 'quiz.theoreticalResultStats'
  | 'quiz.theoreticalLegacyBadge'
  | 'quiz.theoreticalOffScore'
  | 'quiz.theoreticalVerifying'
  | 'quiz.theoreticalAnalyse'
  | 'quiz.theoreticalRetry'
  | 'quiz.theoreticalNext'
  | 'quiz.theoreticalContinueOffScore'
  | 'quiz.theoreticalBackThemes'
  | 'quiz.theoreticalExitTitle'
  | 'quiz.theoreticalExitBody'
  | 'quiz.theoreticalExitContinue'
  | 'quiz.theoreticalExitConfirm'
  | 'quiz.theoreticalScoreOld'
  | 'quiz.theoreticalScoreNew'
  | 'quiz.theoreticalScoreAttempts'
  | 'quiz.theoreticalScorePending'
  | 'quiz.theoreticalRecalculate'
  | 'quiz.theoreticalEstimatedScore'
  | 'quiz.theoreticalAttemptWins'
  | 'quiz.theoreticalAttemptNote'
  | 'quiz.theoreticalAverage'
  | 'quiz.theoreticalResetTheme'
  | 'quiz.theoreticalResetAll'
  | 'quiz.theoreticalResetThemeTitle'
  | 'quiz.theoreticalResetThemeBody'
  | 'quiz.theoreticalResetAllTitle'
  | 'quiz.theoreticalResetAllBody'
  | 'quiz.theoreticalResetConfirm'
  | 'quiz.theoreticalThemeQueenMate'
  | 'quiz.theoreticalThemeRookMate'
  | 'quiz.theoreticalThemeTwoBishopsMate'
  | 'quiz.theoreticalThemePawnSquare'
  | 'quiz.theoreticalThemeOpposition'
  | 'quiz.theoreticalThemeKpVsK'
  | 'quiz.theoreticalThemePawnRace'
  | 'quiz.theoreticalThemePawnBreakthrough'
  | 'quiz.theoreticalThemeThreePawns'
  | 'quiz.theoreticalThemeLucena'
  | 'quiz.theoreticalThemePhilidor'
  | 'quiz.theoreticalThemeKeySquares'
  | 'quiz.theoreticalThemeRookPawn'
  | 'quiz.theoreticalThemeOutsidePassed'
  | 'quiz.theoreticalThemeTriangulation'
  | 'quiz.theoreticalThemeBadBishop'
  | 'quiz.theoreticalThemeQueenVsPawn'
  | 'quiz.theoreticalThemeLateralChecks'
  | 'quiz.theoreticalThemeVancura'
  | 'quiz.theoreticalExplainLink'
  | 'quiz.theoreticalExplainPrinciple'
  | 'quiz.theoreticalExplainSeek'
  | 'quiz.theoreticalExplainMethod'
  | 'quiz.theoreticalExplainAvoid'
  | 'quiz.theoreticalExplainPlay'
  | 'quiz.theoreticalExplainClose'
  | 'quiz.incorrect'
  | 'quiz.correct'
  | 'quiz.played'
  | 'quiz.expected'
  | 'quiz.goodAnswer'
  | 'quiz.badAnswer'
  | 'quiz.correctWas'
  | 'quiz.wasQuestionCorrect'
  | 'quiz.nextQuestion'
  | 'quiz.seeResults'
  | 'quiz.finished'
  | 'quiz.noQuestions'
  | 'quiz.score'
  | 'quiz.yourAnswers'
  | 'quiz.yourChoice'
  | 'quiz.seeExplanation'
  | 'quiz.hideExplanation'
  | 'quiz.correctAnswersCount'
  | 'quiz.incorrectAnswersCount'
  | 'quiz.replay'
  | 'quiz.backToHub'
  | 'quiz.identifyPrompt'
  | 'quiz.openingPlaceholder'
  | 'quiz.selectFamily'
  | 'quiz.selectVariation'
  | 'quiz.selectOpening'
  | 'quiz.stepFamily'
  | 'quiz.stepVariation'
  | 'quiz.correctExclaim'
  | 'quiz.correctFamily'
  | 'quiz.answerIs'
  | 'quiz.newOpening'
  | 'quiz.pickLevel'
  | 'quiz.notEnoughLines'
  | 'quiz.reviewQuestions'
  | 'quiz.changeLevel'
  | 'quiz.seeRecords'
  | 'quiz.replaySameLevel'
  | 'quiz.buildSubtitle'
  | 'quiz.opening'
  | 'quiz.variation'
  | 'quiz.change'
  | 'quiz.yourTurnRestart'
  | 'quiz.replaying'
  | 'quiz.dictatePlaceholder'
  | 'quiz.reviewOpening'
  | 'quiz.unrecognized'
  | 'quiz.ambiguous'
  | 'quiz.constructed'
  // Records
  | 'records.title'
  | 'records.resetTitle'
  | 'records.resetBody'
  | 'records.empty'
  | 'records.cat.tactics'
  | 'records.cat.naming'
  | 'records.cat.play'
  | 'records.cat.blind'
  | 'records.cat.culture'
  | 'records.cat.openingQuiz'
  | 'records.cat.tacticsDesc'
  | 'records.cat.namingDesc'
  | 'records.cat.playDesc'
  | 'records.cat.blindDesc'
  | 'records.cat.openingQuizDesc'
  | 'records.subtitle'
  | 'records.best60'
  | 'records.bestOutOfTen'
  | 'records.resetTactics'
  | 'records.emptyTactics'
  | 'records.emptyOpeningQuiz'
  | 'records.blindResetBody'
  | 'records.tacticsResetBody'
  | 'records.openingQuizResetBody'
  | 'records.sessionResetTitle'
  | 'records.sessionResetBody'
  | 'records.blindHint'
  | 'records.openingQuizHint'
  | 'records.puzzleSubtitle'
  | 'records.visionSubtitle'
  | 'records.visionResetTitle'
  | 'records.visionResetBody'
  | 'records.legacyNote'
  | 'openings.emptyTitle'
  | 'openings.emptyBody'
  | 'openings.emptyLead'
  | 'openings.emptySources'
  | 'openings.emptyPurpose'
  | 'openings.createFolder'
  | 'openings.pickFolderTitle'
  | 'openings.pickFolderHint'
  | 'openings.pickFolderEmpty'
  | 'openings.renameDisplayName'
  | 'openings.renameDisplayPlaceholder'
  | 'openings.moveToFolder'
  | 'openings.addToOpeningsFolder'
  | 'openings.addToOpeningsDone'
  | 'openings.addToOpeningsFail'
  | 'openings.noPgnInGame'
  | 'openings.importNeedsFolder'
  | 'openings.linesCount'
  | 'openings.sectionWhite'
  | 'openings.sectionBlack'
  | 'openings.sectionUnassigned'
  | 'openings.sectionUnassignedHint'
  | 'openings.newRepertoire'
  | 'openings.renameRepertoire'
  | 'openings.create'
  | 'openings.edit'
  | 'openings.namePlaceholder'
  | 'openings.renamePlaceholder'
  | 'openings.delete'
  | 'openings.remove'
  | 'openings.removeFileTitle'
  | 'openings.removeFileBody'
  | 'openings.folderHint'
  | 'openings.playVsDesc'
  | 'openings.continueLineDesc'
  | 'openings.managePgn'
  | 'openings.emptyPgnBody'
  | 'openings.filesCount'
  | 'openings.importSideRequired'
  | 'openings.fileReadError'
  | 'openings.preparing'
  | 'openings.preparingGame'
  | 'openings.loadingRepertoire'
  | 'openings.repertoireThinking'
  | 'openings.followsRepertoire'
  | 'openings.exportBody'
  | 'openings.exportBodyWithTheory'
  | 'openings.status'
  | 'openings.correctMoves'
  | 'openings.failed'
  | 'openings.fromStart'
  | 'openings.replaySameLine'
  | 'openings.newLine'
  | 'openings.voiceSpeedRange'
  | 'openings.slow'
  | 'openings.fast'
  | 'openings.filename'
  | 'openings.pgnContent'
  | 'openings.pickFile'
  | 'openings.importedSummary'
  | 'openings.noValidPositions'
  | 'openings.analyzing'
  | 'openings.disabled'
  | 'openings.importedOn'
  | 'openings.gamesCount'
  | 'openings.positionsCount'
  | 'openings.errorsCount'
  | 'openings.importPartial'
  | 'openings.importSuccess'
  | 'openings.importFailed'
  | 'openings.gamesChapters'
  | 'openings.positionsParsed'
  | 'openings.branches'
  | 'openings.importPartialDetail'
  | 'openings.errorsLabel'
  | 'openings.warningsLabel'
  | 'openings.movePlaceholder'
  | 'openings.folderIdMissing'
  | 'openings.folderSheet'
  | 'openings.folderSheetCreate'
  | 'openings.folderSheetEdit'
  | 'openings.folderSheetView'
  | 'openings.folderSheetEmpty'
  | 'openings.folderSheetEmptyHint'
  | 'openings.folderSheetSectionPresentation'
  | 'openings.folderSheetSectionObjectives'
  | 'openings.folderSheetSectionGeneral'
  | 'openings.folderSheetSectionPawnStructures'
  | 'openings.folderSheetSectionPiecePlacement'
  | 'openings.folderSheetSectionPawnBreaks'
  | 'openings.folderSheetSectionTactical'
  | 'openings.folderSheetSectionTraps'
  | 'openings.folderSheetSectionEndgames'
  | 'openings.folderSheetSectionKeyPositions'
  | 'openings.folderSheetSectionModelGames'
  | 'openings.folderSheetSectionFreeNotes'
  | 'openings.folderSheetSectionWhite'
  | 'openings.folderSheetSectionBlack'
  | 'openings.folderSheetSectionVigilance'
  | 'openings.folderSheetSectionModels'
  | 'openings.folderSheetSectionCustom'
  | 'openings.folderSheetAddSection'
  | 'openings.folderSheetAddBlock'
  | 'openings.folderSheetEditBlock'
  | 'openings.folderSheetDeleteBlock'
  | 'openings.folderSheetDeleteSection'
  | 'openings.folderSheetImportText'
  | 'openings.folderSheetImportFile'
  | 'openings.folderSheetExtractPgn'
  | 'openings.folderSheetPasteHint'
  | 'openings.folderSheetPreview'
  | 'openings.folderSheetSelectAll'
  | 'openings.folderSheetSelectNone'
  | 'openings.folderSheetAddSelected'
  | 'openings.folderSheetDedupeSkipped'
  | 'openings.folderSheetAddedCount'
  | 'openings.folderSheetReorderUp'
  | 'openings.folderSheetReorderDown'
  | 'openings.folderSheetExport'
  | 'openings.folderSheetExportJson'
  | 'openings.folderSheetOpenStudy'
  | 'openings.folderSheetModelFen'
  | 'openings.folderSheetModelFenHint'
  | 'openings.folderSheetModelNote'
  | 'openings.folderSheetAddModel'
  | 'openings.folderSheetInvalidFen'
  | 'openings.folderSheetSourceManual'
  | 'openings.folderSheetSourceText'
  | 'openings.folderSheetSourceFile'
  | 'openings.folderSheetSourcePgn'
  | 'openings.folderSheetLinkBroken'
  | 'openings.folderSheetSectionMissing'
  | 'openings.folderSheetBlockMissing'
  | 'openings.folderSheetFolderMismatch'
  | 'openings.folderSheetCustomTitle'
  | 'openings.folderSheetSave'
  | 'openings.folderSheetCancel'
  | 'openings.folderSheetNoPgnComments'
  | 'openings.folderSheetTargetSection'
  | 'openings.folderSheetDelete'
  | 'openings.folderSheetCompactCreate'
  | 'openings.folderSheetCompactOpen'
  | 'openings.folderSheetAddReference'
  | 'openings.folderSheetRefUrl'
  | 'openings.folderSheetRefCitation'
  | 'openings.folderSheetRefGame'
  | 'openings.folderSheetOrientationWhite'
  | 'openings.folderSheetOrientationBlack'
  | 'openings.folderSheetMarkdownHint'
  | 'openings.duplicateFolder'
  | 'openings.duplicateFolderBody'
  | 'openings.deleteFolderSubtree'
  | 'openings.deleteFolderSubtreeBody'
  | 'openings.folderSheetAddFromStudy'
  | 'openings.folderSheetAddedFromStudy'
  | 'openings.folderSheetPickGame'
  | 'openings.folderSheetNoGames'
  | 'openings.folderSheetRenameSection'
  | 'openings.folderSheetStudyGameUnsupported'
  | 'openings.folderSheetFlipOrientation'
  | 'openings.folderSheetUnfiledBlocked'
  | 'openings.folderSheetDuplicateSkipped'
  | 'openings.folderSheetOpen'
  | 'openings.addToReview'
  | 'openings.learnAnotherLine'
  | 'openings.returnToFolder'
  | 'openings.activatedInReview'
  | 'openings.activateInReview'
  | 'openings.deactivateFromReview'
  | 'openings.noActivatedLines'
  | 'openings.noActivatedLinesBody'
  | 'openings.discoverRepertoire'
  | 'openings.learningProgressTitle'
  | 'openings.linesActivatedCount'
  | 'openings.partitionToDiscover'
  | 'openings.partitionInLearning'
  | 'openings.partitionKnownInactive'
  | 'openings.partitionActivatedReview'
  | 'openings.filterAllLines'
  | 'openings.filterToDiscover'
  | 'openings.filterInLearning'
  | 'openings.filterKnown'
  | 'openings.filterActivated'
  | 'openings.filterNotActivated'
  | 'openings.continueLearning'
  | 'openings.manageActivations'
  | 'openings.activateLinesConfirm'
  | 'openings.repertoireNotFound'
  | 'openings.noSideAssigned'
  | 'openings.noPlayablePositions'
  | 'openings.noWhiteToReview'
  | 'openings.noBlackToReview'
  | 'openings.noToReview'
  | 'openings.mixedPickFailed'
  | 'openings.startFailed'
  | 'openings.ambiguousRetry'
  | 'openings.unrecognizedRetry'
  | 'openings.notPlayable'
  | 'openings.okMove'
  | 'openings.opening'
  | 'openings.playEmpty'
  | 'openings.yourMove'
  | 'openings.expectedOnLine'
  | 'openings.proposedContinuation'
  | 'openings.none'
  | 'openings.endOfLine'
  | 'openings.incorrectSpeak'
  | 'openings.continueSpeak'
  | 'openings.continueFromStartSpeak'
  | 'openings.reciteWrongRetry'
  | 'openings.reciteRevealAnswer'
  | 'openings.reciteRevealBoard'
  | 'openings.reciteHideBoard'
  | 'openings.reciteBoardHiddenHint'
  | 'openings.reciteBoardReviewHint'
  | 'openings.recitePrevPly'
  | 'openings.reciteNextPly'
  | 'openings.reciteErrorAtPly'
  | 'openings.reciteExpectedAtPly'
  | 'openings.reciteRevealedMove'
  | 'openings.reciteLastOpponent'
  | 'openings.reciteProgress'
  | 'openings.reciteExpectedMoveNumber'
  | 'openings.reciteHistory'
  | 'openings.reciteYourTurn'
  | 'openings.reciteExpectedMoves'
  | 'openings.reciteFirstTryCorrect'
  | 'openings.reciteTotalErrors'
  | 'openings.reciteRevealed'
  | 'openings.reciteFirstTryRate'
  | 'openings.reciteElapsed'
  | 'openings.reciteNoUserMoves'
  | 'openings.reciteQuit'
  | 'blind.hubLead'
  | 'blind.record'
  | 'blind.recordZero'
  | 'blind.perspective'
  | 'blind.perspectiveHint'
  | 'blind.fullMovesEq'
  | 'blind.maximum'
  | 'blind.speedLabel'
  | 'blind.slow'
  | 'blind.fast'
  | 'blind.speedSlowHint'
  | 'blind.speedFastHint'
  | 'blind.speedDefaultHint'
  | 'blind.oralDictation'
  | 'blind.visualObservation'
  | 'blind.moveProgress'
  | 'blind.dictation'
  | 'blind.dictationListen'
  | 'blind.dictationInProgress'
  | 'blind.dictationDone'
  | 'blind.dictationTtsFailed'
  | 'blind.dictationTtsRetry'
  | 'blind.yourTurn'
  | 'blind.replaySequence'
  | 'blind.startReconstruction'
  | 'blind.observation'
  | 'blind.observationHint'
  | 'blind.observationProgress'
  | 'blind.sequenceDone'
  | 'blind.yourTurnRecite'
  | 'blind.goToRecitation'
  | 'blind.result'
  | 'blind.withoutHelp'
  | 'blind.withError'
  | 'blind.succeeded'
  | 'blind.newRecord'
  | 'blind.recordLine'
  | 'blind.recordIneligible'
  | 'blind.replaying'
  | 'blind.finalPosition'
  | 'blind.detail'
  | 'blind.correctFirstTry'
  | 'blind.wrongPiece'
  | 'blind.wrongDestination'
  | 'blind.wrongOrder'
  | 'blind.helpsUsed'
  | 'blind.wrongMove'
  | 'blind.recognitionFailures'
  | 'blind.retrySame'
  | 'blind.reviewSequence'
  | 'blind.newSequence'
  | 'blind.exercisesMenu'
  | 'blind.movePlaceholder'
  | 'puzzle.hubLead'
  | 'puzzle.mode'
  | 'puzzle.visual'
  | 'puzzle.blind'
  | 'puzzle.difficulty'
  | 'puzzle.visualCardTitle'
  | 'puzzle.visualCardDesc'
  | 'puzzle.blindCardTitle'
  | 'puzzle.blindCardDesc'
  | 'puzzle.difficultyDefaultHint'
  | 'settings.problemDifficulty'
  | 'settings.visualProblemDifficulty'
  | 'settings.blindProblemDifficulty'
  | 'settings.engineStrength'
  | 'settings.stockfishStrength'
  | 'settings.stockfishStrengthHint'
  | 'settings.syncWifiOnly'
  | 'settings.translation'
  | 'settings.translateExistingPgn'
  | 'settings.translateImportedPgn'
  | 'settings.translationNone'
  | 'settings.translationProgress'
  | 'settings.translationProgressHint'
  | 'settings.translationPaused'
  | 'settings.translationComplete'
  | 'settings.translationRetry'
  | 'settings.translationDiagTitle'
  | 'settings.translationDiagCopy'
  | 'settings.translationDiagCopied'
  | 'settings.technicalDiagnostic'
  | 'settings.translationTimeout'
  | 'settings.translationRateLimited'
  | 'settings.translationCounts'
  | 'puzzle.randomAll'
  | 'puzzle.pieceCount'
  | 'puzzle.startBlind'
  | 'puzzle.startVisual'
  | 'puzzle.chooseMode'
  | 'puzzle.noMatch'
  | 'puzzle.noMatchBlind'
  | 'puzzle.meta'
  | 'puzzle.streak'
  | 'puzzle.whitePieces'
  | 'puzzle.blackPieces'
  | 'puzzle.repeat'
  | 'puzzle.soundOff'
  | 'puzzle.result'
  | 'puzzle.solutionConsulted'
  | 'puzzle.wrongMoves'
  | 'puzzle.recognitionErrors'
  | 'puzzle.hintsUsed'
  | 'puzzle.nextPuzzle'
  | 'puzzle.retryPuzzle'
  | 'puzzle.replaySolution'
  | 'puzzle.menu'
  | 'puzzle.persistFailed'
  | 'puzzle.retrySave'
  | 'puzzle.movePlaceholder'
  | 'puzzle.all'
  | 'activity.resumeTitle'
  | 'activity.resumeCta'
  | 'activity.discardPartieTitle'
  | 'activity.discardPartieBody'
  | 'activity.discardPartieConfirm'
  | 'activity.discardProblemeTitle'
  | 'activity.discardProblemeBody'
  | 'activity.discardProblemeConfirm'
  | 'activity.discardQuizTitle'
  | 'activity.discardQuizBody'
  | 'activity.discardQuizConfirm'
  | 'activity.discardCoursTitle'
  | 'activity.discardCoursBody'
  | 'activity.discardCoursConfirm'
  | 'activity.discardExerciceTitle'
  | 'activity.discardExerciceBody'
  | 'activity.discardExerciceConfirm'
  | 'activity.quitCta'
  | 'activity.endPartieTitle'
  | 'activity.endPartieBody'
  | 'activity.endExerciceTitle'
  | 'activity.endExerciceBody'
  | 'activity.endAnalyseTitle'
  | 'activity.endAnalyseBody'
  | 'activity.endQuizTitle'
  | 'activity.endQuizBody'
  | 'activity.endTrainingTitle'
  | 'activity.endTrainingBody'
  | 'activity.continueGame'
  | 'activity.continueExercise'
  | 'activity.continueTraining'
  | 'activity.abandonTitle'
  | 'activity.abandonBody'
  | 'activity.abandonConfirm'
  | 'activity.backPartieTitle'
  | 'activity.backExerciceTitle'
  | 'activity.backExerciceConfirm'
  | 'home.tagline'
  | 'board.gameContinues'
  | 'board.show'
  | 'campPicker.title'
  | 'campPicker.randomSide'
  | 'campPicker.hint'
  | 'exercise.referenceCopied'
  | 'exercise.tryAgainAlready'
  | 'exercise.tryAgainAddTitle'
  | 'review.bestMove'
  | 'review.returnToPosition'
  | 'review.finishGameTitle'
  | 'review.finishGameBody'
  | 'review.backToResult'
  | 'review.finishGame'
  | 'puzzle.bandRandomAll'
  | 'profil.eloUnrated'
  | 'openings.noPlayableLine'
  | 'vision.answerRecorded'
  | 'vision.insufficientQuestions'
  | 'endgame.drawStalemate'
  | 'endgame.drawThreefold'
  | 'endgame.drawInsufficient'
  | 'endgame.drawFifty'
  | 'endgame.drawDefended'
  | 'endgame.drawGeneric'
  | 'endgame.defendedThirty'
  | 'endgame.checkmateWin'
  | 'endgame.checkmateLoss'
  | 'endgame.positionWon'
  | 'endgame.drawAchieved'
  | 'endgame.illegalMove'
  | 'endgame.heldMoves'
  | 'endgame.evalChanged'
  | 'endgame.noReliableAlternative'
  | 'endgame.drawAltOne'
  | 'endgame.drawAltTwo'
  | 'endgame.drawAltThree'
  | 'endgame.drawAltThreeMore'
  | 'endgame.noMajorMistake'
  | 'endgame.firstTurn'
  | 'endgame.stockfishUnavailable'
  | 'endgame.engineError'
  | 'endgame.moveNotRecognized'
  | 'endgame.drawDefendedShort'
  | 'endgame.mateDefended'
  | 'theoretical.lostOnMove'
  | 'theoretical.gameOver'
  | 'theoretical.drawObtained'
  | 'errors.illegalSan'
  | 'errors.invalidStartFen'
  | 'errors.malformedPgn'
  | 'errors.noGamesFound'
  | 'openings.leftRepertoire'
  | 'openings.endOfTheory'
  | 'position.refPrefix'
  | 'quiz.defendsNulleDefendNext'
  | 'pgn.commentOriginal'
  | 'pgn.commentFrench'
  | 'pgn.translateComments'
  | 'pgn.completeTranslation'
  | 'pgn.retryTranslation'
  | 'pgn.translateSelection'
  | 'pgn.translateAllExisting'
  | 'pgn.translating'
  | 'pgn.translationPending'
  | 'pgn.translationPartial'
  | 'pgn.translationUnavailable'
  | 'pgn.translationQueued'
  | 'pgn.serviceNotConfigured'
  | 'pgn.translationQuota'
  | 'pgn.translationQuotaResume'
  | 'pgn.translationUsage'
  | 'pgn.translationFailed'
  | 'pgn.importNotice'
  | 'pgn.batchProgress'
  | 'pgn.exportOriginal'
  | 'pgn.exportFrench'
  | 'pgn.exportBilingual'
  | 'pgn.languageUnknown'
  | 'pgn.cancelBatch'
  | 'pgn.resumeBatch'
  | 'pgn.offlineQueued'
  | 'pgn.catchupHint'
  | 'pgn.alreadyFrench'
  | 'speech.micDenied'
  | 'speech.micUnavailable'
  | 'speech.unavailableBrowser'
  | 'speech.micDeniedBrowser'
  | 'speech.micUnavailableDevice'
  | 'speech.micPermissionFailed'
  | 'speech.startFailed'
  | 'speech.unsupported'
  | 'speech.micError'
  | 'speech.nothingRecognized'
  | 'speech.offlineEngineMissing'
  | 'speech.offlineEngineFailed'
  | 'speech.offlineModelNeeded'
  | 'speech.offlineModelRepairNeeded'
  | 'speech.offlineNoPosition'
  | 'speech.voskDiagTitle'
  | 'speech.voskDiagRun'
  | 'speech.voskDiagCopy'
  | 'speech.voskDiagCopied'
  | 'speech.voskDiagMissing'
  | 'speech.voskDiagBusy'
  | 'speech.voskDiagWipe'
  | 'speech.voskDiagWipeDone'
  | 'speech.voskDiagWipeFailed'
  | 'speech.offlineConflict'
  | 'speech.repeatMove'
  | 'speech.dictationLanguage'
  | 'speech.dictationLanguageHint'
  | 'speech.dictationActive'
  | 'speech.offlineDownloadTitle'
  | 'speech.offlinePrepareTitle'
  | 'speech.offlineDownloadBody'
  | 'speech.offlinePrepareBody'
  | 'speech.offlineRepairBody'
  | 'speech.offlineCellularTitle'
  | 'speech.offlineCellularBody'
  | 'speech.offlineWaitWifi'
  | 'speech.offlineWaiting'
  | 'speech.offlineDownload'
  | 'speech.offlineRepair'
  | 'speech.offlineCancel'
  | 'speech.offlineRetry'
  | 'speech.offlineProgress'
  | 'speech.offlineProgressIndeterminate'
  | 'speech.offlineVerifying'
  | 'speech.offlineInstalling'
  | 'speech.offlinePreparing'
  | 'speech.offlineReady'
  | 'speech.offlineFailedNetwork'
  | 'speech.offlineFailedSpace'
  | 'speech.offlineFailedIntegrity'
  | 'speech.offlineFailedLoad'
  | 'speech.offlineFailedOffline'
  | 'vision.answerUnrecognized'
  | 'errors.folderParentMissing'
  | 'errors.systemFolderDelete'
  | 'game.exportOrAnalyze'
  | 'game.exportNo'
  | 'game.exportYes'
  | 'blind.reciteSequence'
  | 'puzzle.illegalHere'
  | 'activity.openingTraining'

type Dict = Record<MessageKey, string>;

const fr: Dict = {
  "sync.allCategories": "Plusieurs catégories",
  "sync.audit": "Synchronisation : {{passes}} passes ; dernière passe : {{reads}} lectures distantes, {{pushes}} écritures distantes réussies, {{applies}} applications locales tentées.",
  "sync.auditReason": "Nouvelle passe — {{category}} : {{reason}}.",
  "sync.reason.local_mutation": "modification locale signalée pendant le transfert",
  "sync.reason.remote_differs": "contenu distant confirmé encore différent",
  "sync.reason.local_differs": "contenu local modifié avant application",
  "storage.incomplete": "Mesure partielle ou modifiée pendant la lecture ; attendre la fin des écritures puis relancer le diagnostic.",
  "storage.openings": "Répertoires PGN",
  "storage.games": "Analyses et parties",
  "storage.translations": "Traductions PGN",
  "storage.queue": "File de traduction",
  "storage.mastery": "Apprentissage des ouvertures",
  "storage.preferences": "Préférences",
  "storage.folderSheets": "Fiches pédagogiques",
  "storage.profile": "Profil",
  "storage.openingQuiz": "Quiz d’ouvertures",
  "storage.moveNaming": "Nommage des coups",
  "storage.playMove": "Jeu des coups",
  "storage.blind": "Mémoire à l’aveugle",
  "storage.puzzleHistory": "Historique tactique",
  "storage.puzzleStreaks": "Séries tactiques",
  "storage.cultureHistory": "Historique culture",
  "storage.cultureFeedback": "Retours culture",
  "storage.endgames": "Entraînement finales",
  "storage.theoretical": "Finales théoriques",
  "storage.continueLine": "Récite la ligne (anti-répétition)",
  "storage.enrichments": "Enrichissements d’ouvertures",
  "storage.reviewActivation": "Activation des lignes de révision",
  "storage.openingStats": "Statistiques d’ouvertures",
  "storage.communityDownloads": "Téléchargements communautaires",
  "storage.communityPendingDownloads": "Compteurs de téléchargement en attente",
  "storage.unmapped": "Catégorie non nommée",
  "storage.size": "{{value}} Kio",
  "storage.total": "Volume physique mesuré (approximatif) : {{size}}",
  "storage.shared": "Blocs compressés partagés : {{size}}",
  "storage.backups": "Sauvegardes : {{count}} ; métadonnées et anciens blocs dédiés : {{size}}",
  "storage.workspaces": "Espaces : {{count}} ; métadonnées et anciens blocs dédiés : {{size}}",
  "storage.blocks": "Blocs : {{count}} ; référencés : {{referenced}} ; candidats non référencés : {{candidates}}",
  "storage.integrity": "Lignes illisibles : {{unreadable}} ; racines invalides : {{invalid}}",
  "storage.categories": "Volumes logiques par catégorie (avant compression)",
  "storage.unreadable": "lecture impossible",
  "storage.avatars": "Caches et intentions avatar : {{size}}",
  "storage.guest": "Copie de récupération invitée : {{size}}",
  "storage.failure": "Dernière écriture refusée : {{stage}} ; {{kind}} ; {{category}} ; volume logique demandé : {{size}}",
  "storage.noFailure": "Aucune écriture refusée enregistrée depuis ce démarrage.",
  "storage.recovery": "sauvegarde ou espace",
  "storage.limits": "Lecture seule. Les volumes excluent les pages SQLite, index et journaux natifs ; la capacité libre réelle est inconnue. Les blocs sont partagés : ne pas les additionner plusieurs fois. Les candidats peuvent servir à une récupération interrompue : rien ne sera supprimé. L’étape d’échec est conservée en mémoire jusqu’au redémarrage.",
  "storage.title": "Diagnostic du stockage local",
  "storage.causeHypothesis": "Hypothèse (anonyme) : {{code}} ; occupation estimée vs plafond Preview 32 Mio : {{fill}}",
  "storage.causeBodies": "Fragments corps PGN (soft-shards) : {{count}} ; {{size}}",
  "storage.causeStatsBatches": "Lots de statistiques : {{count}} ; {{size}}",
  "storage.causeCandidates": "Blocs candidats non référencés : {{size}}",
  "storage.physicalSubtitle": "Mesure physique, lecture seule",
  "storage.physicalNote": "Ce diagnostic mesure les bases SQLite, les fichiers WAL et SHM, l’espace libre, l’inventaire, l’intégrité, les connexions et les sauvegardes. Une valeur illisible est indiquée comme indisponible. Rien n’est effacé.",
  "storage.runDiagnostic": "Lancer le diagnostic physique",
  "storage.copyReport": "Copier le rapport",
  "storage.copyConfirmed": "Rapport copié",
  "storage.exportReport": "Exporter le rapport anonymisé",

  "cloud.quotaPaused": "Stockage local saturé : les reprises automatiques sont suspendues. Les données sont conservées. Ne les efface pas ; après une récupération vérifiée, utilise Synchroniser pour réessayer.",
  "cloud.storageDiagnostics": "Diagnostic du stockage (lecture seule)",
  "cloud.storageDiagnosticsUnavailable": "Le diagnostic du stockage est incomplet ou indisponible. Aucune donnée n’a été effacée.",
  "cloud.errorLocalSize": "Le stockage Android ne peut pas lire un document local trop volumineux. Vos données sont conservées. La déconnexion reste bloquée tant que la copie locale ne peut pas être vérifiée.",
  "cloud.errorLocalQuota": "Le stockage local est plein ou sa limite est atteinte. Vos données sont conservées. Libère de l’espace sans effacer les données AnyChess, puis réessaie.",
  "cloud.errorLocalStorage": "Impossible de vérifier la sauvegarde locale. Vos données sont conservées. Réessaie ; ne réinitialise pas les données de l’application.",
  "cloud.errorRevisionSchema": "Le serveur de synchronisation ne possède pas encore la colonne de révision requise. Vos modifications restent locales. Une vérification du schéma serveur est nécessaire.",
  "cloud.errorRevisionConflict": "Les données ont changé sur le serveur pendant le transfert. Vos modifications locales sont conservées. Réessaie la synchronisation.",
  "cloud.errorRemotePermission": "Le serveur refuse l’accès aux documents de ce compte. Les données locales sont conservées. Vérifie la session et la configuration des droits.",
  "cloud.errorRemoteService": "Le service de synchronisation a échoué ou a renvoyé une réponse inattendue. Les données locales sont conservées. Réessaie plus tard.",
  'account.avatarChoose': 'Choisir un avatar',
  'account.avatarDragHint': 'Faites glisser la photo pour ajuster le cadrage, puis réglez le zoom.',
  'account.avatarResetCrop': 'Recentrer et réinitialiser le zoom',
  'account.avatarSaveFailed': 'L’avatar n’a pas pu être enregistré. Votre avatar précédent est conservé. Réessayez.',
  'profil.chessInformation': 'MON PROFIL ÉCHIQUÉEN',
  'profil.editIdentity': 'Modifier le pseudo',
  'profil.accountShortcut': 'Voir mon compte et ma synchronisation',
  'profil.accountHint': 'Retrouvez ici votre adresse e-mail, votre connexion, la synchronisation et les actions de votre compte.',
  'profil.notProvided': 'Non renseigné',
  'profil.yearsTwentyPlus': '20+',
  'profil.saveFailed': 'La modification n’a pas pu être enregistrée. Vos informations précédentes sont conservées.',
  'profil.avatarFor': 'Avatar de {{name}}',
  'account.avatarMoveLeft': 'Déplacer la photo vers la gauche',
  'account.avatarMoveRight': 'Déplacer la photo vers la droite',
  'account.avatarMoveUp': 'Déplacer la photo vers le haut',
  'account.avatarMoveDown': 'Déplacer la photo vers le bas',
  'account.avatarZoomOut': 'Dézoomer',
  'account.avatarZoomIn': 'Zoomer',
  'nav.generalMenu': 'Menu général',
  'nav.userSignIn': 'Utilisateur · Connexion',
  'nav.userAccount': 'Utilisateur · Mon compte',
  'nav.home': 'Accueil',
  'nav.records': 'Records',
  'nav.profil': 'Profil',
  'nav.utilisateur': 'Utilisateur',
  'nav.parametres': 'Paramètres',
  'common.back': 'Retour',
  'files.export': 'Export PGN / FEN',
  'files.chooseAction': 'Enregistrer un fichier, partager le texte ou copier le contenu. Le partage du texte ne garantit pas l’enregistrement d’un fichier.',
  'files.save': 'Enregistrer un fichier',
  'files.copy': 'Copier le contenu',
  'files.share': 'Partager le texte',
  'files.saved': 'Le fichier a été écrit dans le dossier choisi.',
  'files.downloadStarted': 'Téléchargement lancé. Vérifiez les téléchargements de votre navigateur.',
  'files.copied': 'Contenu copié.',
  'files.sharedText': 'Texte transmis au partage Android. Vérifiez sa réception dans l’application choisie ; aucun fichier enregistré n’est confirmé.',
  'files.unavailable': 'Cette action est indisponible dans ce client. Pour enregistrer un fichier Android, le module ExponentFileSystem et ses API SAF sont nécessaires. Vous pouvez réessayer, copier le contenu ou partager le texte.',
  'files.failed': 'L’opération a échoué. Vos données sont conservées. Réessayez ou choisissez une autre action.',
  'files.retry': 'Réessayer / autre action',
  'files.savePgn': 'Enregistrer le fichier PGN',
  'files.saveFen': 'Enregistrer le fichier FEN',
  'files.sharePgn': 'Partager le texte PGN',
  'files.shareFen': 'Partager le texte FEN',
  'files.tooLarge': 'Fichier trop volumineux (8 Mo par fichier, lot de 16 millions de caractères maximum).',
  'files.empty': 'Fichier vide.',
  'files.unreadable': 'Fichier illisible ou API de lecture absente. Réessayez depuis Téléchargements ou rendez le fichier disponible hors ligne.',
  'files.invalidPgn': 'Partie PGN invalide.',
  'files.fileLimit': 'Choisissez jusqu’à {{count}} fichiers ; aucun fichier n’est importé sans votre sélection.',
  'files.importSummary': 'Bilan de l’import',
  'files.imported': '{{count}} partie(s) chargée(s) ou importée(s), {{failed}} échec(s).',
  'files.duplicates': 'Dans les ouvertures, un nom existant reçoit un suffixe : aucun fichier précédent n’est remplacé.',
  'files.changeSelection': 'Modifier la sélection des parties',
  'common.close': 'Fermer',
  'common.cancel': 'Annuler',
  'common.continue': 'Continuer',
  'common.confirm': 'Confirmer',
  'common.validate': 'Valider',
  'common.reset': 'Réinitialiser',
  'common.erase': 'Effacer',
  'common.save': 'Enregistrer',
  'common.yes': 'Oui',
  'common.no': 'Non',
  'common.retry': 'Réessayer',
  'common.newGame': 'Nouvelle partie',
  'common.restart': 'Recommencer',
  'common.return': 'Retour',
  'common.loading': 'Chargement…',
  'common.error': 'Erreur',
  'common.correct': 'Correct',
  'common.incorrect': 'Incorrect',
  'common.white': 'Blancs',
  'common.black': 'Noirs',
  'common.whites': 'Blancs',
  'common.blacks': 'Noirs',
  'common.random': 'Aléatoire',
  'common.start': 'Commencer',
  'common.selectAll': 'Tout sélectionner',
  'difficulty.debutant': 'Débutant',
  'difficulty.confirme': 'Confirmé',
  'difficulty.expert': 'Expert',
  'difficulty.grandMaitre': 'Grand-Maître',
  'game.repeat': 'Répéter',
  'game.undoAction': 'Annuler',
  'game.summary': 'Résumé',
  'game.newShort': 'Nouvelle',
  'game.abandonShort': 'Abandonner',
  'game.quitExerciseShort': 'Quitter l’exercice',
  'game.quitTrainingShort': 'Quitter l’entraînement',
  'game.youPlay': 'Tu joues :',
  'openings.noPgnFiles': 'Aucun fichier PGN',
  'openings.pgnFileCount': '{{count}} fichier(s) PGN',
  'openings.mixedTitle': 'Répertoires à mélanger',
  'openings.launchGame': 'Lancer une partie',
  'openings.repertoireNamed': 'Répertoire : {{name}}',
  'openings.playModalHint':
    "L’échiquier s’oriente selon le côté enregistré pour ce répertoire.\n\nL’adversaire suit ton répertoire tant que tu restes dans la théorie. Dès que tu en sors, Stockfish prend le relais.",
  'openings.review': 'Réviser mon répertoire',
  'openings.reviewHint':
    'Récite la ligne sur un ou plusieurs répertoires — l’orientation suit le côté de chaque ligne.',
  'openings.reviewAll': 'Tout réviser',
  'openings.reviewWhite': 'Réviser Blancs',
  'openings.reviewBlack': 'Réviser Noirs',
  'openings.learn': 'Apprentissage',
  'openings.learnHint':
    'Étudie chaque ouverture séparément, avec commentaires et variantes.',
  'openings.managePgn': 'Importer / gérer mes PGN',
  'openings.manageTitle': 'Mes PGN d’ouverture',
  'openings.hubLead':
    'Travaille ton répertoire d’ouvertures, puis entraîne-toi à retrouver les bons coups.',
  'openings.hubLibraryLoading': 'Chargement du répertoire…',
  'openings.hubMyOpenings': 'Répertoire d’ouverture',
  'openings.hubReviewCta': 'Réviser le répertoire',
  'openings.hubReviewModes': 'Intelligent · Manuel · Aléatoire',
  'openings.hubLearnDiscover': 'Découvrir mes lignes',
  'openings.hubProgressTitle': 'Progression',
  'openings.hubProgressHint': 'Mes connaissances',
  'openings.hubTreeExplore': 'Explorer mes variantes',
  'openings.hubMyRepertoire': 'Mon répertoire',
  'openings.hubMyRepertoireHint': 'Gérer mes PGN',
  'openings.hubAnalyzeGames': 'Analyser mes parties',
  'openings.hubAnalyzeGamesHint': 'Comparer au répertoire',
  'openings.hubCommunityShared': 'Répertoires partagés',
  'openings.strategyIntelligentShort': 'Intelligent',
  'openings.strategyManualShort': 'Manuel',
  'openings.reviewLinesToWork': 'Lignes à travailler',
  'openings.reviewSelectAtLeastOne': 'Sélectionne au moins une ligne',
  'openings.reviewShowAllLines': 'Voir les {{count}} lignes',
  'openings.reviewReasonDue': 'Révision due',
  'openings.reviewReasonConsolidate': 'À consolider',
  'openings.reviewReasonFrequent': 'Erreur fréquente',
  'openings.reviewReasonNew': 'Nouvelle ligne activée',
  'openings.reviewReasonManual': 'Sélection manuelle',
  'openings.reviewReasonRandom': 'Tirage aléatoire',
  'openings.hubManageShort': 'Mes PGN',
  'openings.hubManageHint': 'Importe et organise',
  'openings.hubSummaryFolders': '{{count}} dossiers',
  'openings.hubSummaryFiles': '{{count}} fichiers',
  'openings.hubSummaryWhite': 'Blancs : {{count}}',
  'openings.hubSummaryBlack': 'Noirs : {{count}}',
  'openings.hubReviewHint': 'Retrouve les bons coups de ton répertoire.',
  'openings.strategyTitle': 'Comment choisir les lignes ?',
  'openings.strategyRandom': 'Aléatoire',
  'openings.strategyIntelligent': 'Intelligent',
  'openings.strategyFrequentErrors': 'Erreurs fréquentes',
  'openings.strategyManual': 'Manuel',
  'openings.strategyDescRandom':
    'Tire des lignes au hasard en équilibrant les dossiers du répertoire.',
  'openings.strategyDescIntelligent':
    'Revois en priorité les lignes dues ou fragiles et découvre quelques nouveautés.',
  'openings.strategyDescFrequentErrors':
    'Concentre-toi sur les lignes où tu fais le plus d’erreurs (ou encore fragiles si tu n’as pas encore d’historique).',
  'openings.strategyDescManual':
    'Choisis toi-même les lignes que tu souhaites travailler.',
  'openings.sessionLengthTitle': 'Longueur de session',
  'openings.sessionLengthN': '{{count}} lignes',
  'openings.sessionLengthFree': 'Libre',
  'openings.revisionNoneDue':
    'Tu es à jour ! Profite de cette session pour consolider tes ouvertures.',
  'openings.revisionAllNew':
    'Répertoire tout neuf — cette session commence par de nouvelles lignes.',
  'openings.revisionNoLines': 'Aucune ligne disponible pour cette stratégie.',
  'openings.revisionManualEmpty':
    'Sélectionne au moins une ligne dans la liste ci-dessous, puis relance.',
  'openings.revisionPlanReady': 'Session préparée : {{count}} / {{available}} lignes.',
  'openings.manualSelectHint': 'Coche les PGN à inclure, puis lance un exercice.',
  'openings.masteryStatusNew': 'Nouvelle',
  'openings.masteryStatusFragile': 'Fragile',
  'openings.masteryStatusLearning': 'En apprentissage',
  'openings.masteryStatusMastered': 'Maîtrisée',
  'openings.masteryStatusDue': 'À réviser',
  'openings.adaptiveMasteryMeta': '{{mode}} · {{status}} · {{percent}} %',
  'openings.masteryModeReview': 'Réviser',
  'openings.masteryModeRecite': 'Récite',
  'openings.masteryModePlay': 'Jouer',
  'openings.masteryUnevaluated': '{{mode}} · Nouvelle',
  'openings.statsTitle': 'Progression du répertoire',
  'openings.statsSubtitle': 'Connaissances, progression et points faibles',
  'openings.statsPeriod.7d': '7 jours',
  'openings.statsPeriod.30d': '30 jours',
  'openings.statsPeriod.90d': '90 jours',
  'openings.statsPeriod.all': 'Depuis le début',
  'openings.statsSide.all': 'Toutes couleurs',
  'openings.statsSide.white': 'Blancs',
  'openings.statsSide.black': 'Noirs',
  'openings.statsMode.all': 'Tous les modes',
  'openings.statsMode.play': 'Jouer',
  'openings.statsMode.recite-line': 'Récite',
  'openings.statsMode.review': 'Réviser',
  'openings.statsAllTags': 'Voir tous les tags',
  'openings.statsTagSearch': 'Rechercher un tag',
  'openings.statsScopeFavorites': 'Favoris',
  'openings.statsWorkDue': 'Réviser ({{count}})',
  'openings.statsWorkConsolidate': 'Consolider ({{count}})',
  'openings.statsShowPosition': 'Voir la position',
  'openings.statsWorkDifficulty': 'Retravailler une difficulté',
  'openings.statsWorkLearn': 'Continuer l’apprentissage',
  'openings.statsWorkDiscover': 'Découvrir une ligne',
  'openings.statsHistoricalMoves': 'Modalité inconnue pour {{count}} coups historiques.',
  'openings.statsLastDatedPoint': 'Dernier point daté · {{discovered}} découvertes · {{acquired}} acquises',
  'openings.statsUnknownModality': 'Modalité inconnue',
  'openings.statsAttemptPositions': 'Positions à revoir',
  'openings.statsRecentErrors': 'Dernières erreurs',
  'openings.statsSortMenu': 'Trier les lignes',
  'openings.statsAllStates': 'Tous les états',
  'openings.statsFiltersReset': 'Filtres par défaut',
  'openings.statsSectionOverview': 'Résumé',
  'openings.statsSectionProgress': 'Progression',
  'openings.statsSectionLines': 'Lignes du répertoire',
  'openings.statsSectionWeak': 'Difficultés',
  'openings.statsMasteryModeHint': 'Connaissances affichées pour : {{mode}}',
  'openings.statsMetricLines': 'Lignes',
  'openings.statsMetricWorked': 'Lignes distinctes travaillées',
  'openings.statsMetricNew': 'Jamais évaluées',
  'openings.statsMetricMastered': 'Maîtrisées',
  'openings.statsMetricLearning': 'En apprentissage',
  'openings.statsMetricFragile': 'Fragiles',
  'openings.statsMetricDue': 'À réviser',
  'openings.statsMetricSessions': 'Exercices terminés',
  'openings.statsMetricMoves': 'Coups évalués',
  'openings.statsMetricTime': 'Temps d’entraînement',
  'openings.statsMetricFirstTry': 'Réussite 1er essai',
  'openings.statsMetricAutonomous': 'Réussite autonome',
  'openings.statsResetTitle': 'Réinitialiser les statistiques ?',
  'openings.statsResetBody': 'Cette action concerne {{count}} ligne(s). La maîtrise et les échéances seront effacées. Les ouvertures, annotations, favoris et dossiers sont conservés. Irréversible.',
  'openings.statsResetAll': 'Réinitialiser toutes les stats d’ouvertures',
  'openings.statsResetLine': 'Réinitialiser cette ligne',
  'openings.statsResetFolder': 'Réinitialiser les stats de ce dossier',
  'openings.statsModeCompareTitle': 'Comparaison des modes',
  'openings.statsModeCompareMeta': '1er essai {{firstTry}} · autonome {{autonomous}} · {{sessions}} sessions · {{moves}} coups',
  'openings.statsChartAutonomous': 'Taux de réussite autonome',
  'openings.statsChartTime': 'Temps d’entraînement (minutes)',
  'openings.statsPeriodPerfHint': 'Taux et sessions : performances mesurées sur la période filtrée.',
  'openings.statsCurrentMasteryHint': 'Répartition de maîtrise : état actuel unifié du répertoire, indépendant de la période.',
  'openings.statsHistoryMasteryHint': 'Courbes de maîtrise reconstruites uniquement à partir des événements connus jusqu’à chaque date.',
  'openings.statsModeUnavailable': 'indisponible',
  'openings.statsFenBefore': 'Position : {{fen}}',
  'openings.statsFenUnavailable': 'Position non reconstructible.',
  'openings.statsHistoryMore': 'Charger plus ({{shown}}/{{total}})',
  'openings.statsEmptyRepertoire': 'Aucune ouverture dans ce périmètre.',
  'openings.statsEmptyTraining': 'Aucun entraînement sur la période sélectionnée.',
  'openings.statsEmptyBucketHint': 'Les jours sans entraînement laissent un trou dans le graphique (≠ 0 %).',
  'openings.statsNavSection': 'Navigation',
  'openings.statsPeriodSection': 'Période analysée',
  'openings.statsRepertoireSection': 'Filtres du répertoire',
  'openings.statsMasteryCurrent': 'Connaissances actuelles',
  'openings.statsPeriodPerformance': 'Performances sur la période',
  'openings.statsAllFolders': 'Tous les dossiers',
  'openings.statsTagsLabel': 'Tags',
  'openings.statsRefreshing': 'Mise à jour…',
  'openings.statsMetricMasteryScore': 'Score de maîtrise',
  'openings.statsMetricPeriodEvolution': 'Évolution 1er essai',
  'openings.statsBoardBlindTitle': 'Avec ou sans échiquier',
  'openings.statsBoardBlindHint': 'Comparaison du taux de réussite au premier essai entre Jouer (avec échiquier) et Réciter (sans échiquier).',
  'openings.statsBoardBlindWithBoard': 'Avec échiquier',
  'openings.statsBoardBlindWithoutBoard': 'Sans échiquier',
  'openings.statsBoardBlindVolume': '{{count}} coups',
  'openings.statsBoardBlindInsufficient': 'Pas assez de données pour comparer (minimum {{min}} coups évalués de chaque côté).',
  'openings.statsBoardBlindEmpty': 'Aucun coup classé avec ou sans échiquier pour cette période.',
  'openings.statsBoardBlindReviewUnclassified':
    '{{count}} coup(s) issus d’anciennes sessions « Réviser » ne peuvent pas être classés avec/sans échiquier. Les nouvelles sessions Jouer/Récite depuis Réviser sont correctement ventilées.',
  'openings.statsBoardBlindOneSided':
    'Données présentes d’un seul côté — la comparaison reste indisponible (minimum {{min}} coups de chaque côté).',
  'openings.statsBoardBlindUnclassifiedVolume': '{{count}} coup(s) historiques non classés (modalité inconnue)',
  'openings.statsMetricPeriodEvolutionHint':
    'Écart en points de pourcentage du 1er essai entre le premier et le dernier intervalle non vide de la période.',
  'openings.statsBoardBlindEqual': 'Ton taux de réussite est équivalent avec ou sans échiquier.',
  'openings.statsBoardBlindBoardHigher': 'Ton taux de réussite est supérieur de {{points}} points avec échiquier.',
  'openings.statsBoardBlindBlindHigher': 'Ton taux de réussite est supérieur de {{points}} points sans échiquier.',
  'openings.statsMyRepertoire': 'Mon répertoire',
  'openings.statsKnowledgeTitle': 'État de mes connaissances',
  'openings.statsKnowledgeHint': 'Répartition exclusive de toutes les lignes du périmètre — y compris désactivées en révision.',
  'openings.statsActivatedReview': 'Activées en révision',
  'openings.statsActivationVsKnowledge': 'L’activation en révision est indépendante des connaissances.',
  'openings.statsActivationUnavailable':
    'Activation indisponible — magasin non chargé ou non migré. Aucune ligne n’est comptée comme activée.',
  'openings.statsActivationUnavailableShort': 'activation indisponible',
  'openings.statsByOpening': 'Par ouverture',
  'openings.statsByOpeningHint':
    'Tous les dossiers et sous-dossiers du périmètre — déplie pour naviguer, touche pour filtrer les lignes.',
  'openings.statsByOpeningSeeAll': 'Voir toutes les lignes du répertoire',
  'openings.statsOpeningLineCount': '{{count}} lignes',
  'openings.statsOpeningAcquired': '{{count}} lignes acquises · {{percent}} %',
  'openings.statsOpeningActivated': '{{count}}/{{total}} activées',
  'openings.statsLastActivity': 'Dernière activité · {{when}}',
  'openings.statsLinkTraining': 'Voir Mon entraînement',
  'openings.statsWhatToWorkHint': 'Raccourcis vers des lignes à travailler — les recommandations détaillées restent dans Mon entraînement.',
  'openings.statsPerformancesTitle': 'Mes performances',
  'openings.statsPerformancesHint': 'Indicateurs de la période sélectionnée (numérateurs / dénominateurs).',
  'openings.statsModeComparison': 'Jouer et Réciter',
  'openings.statsModeComparisonHint': 'Réussite au premier essai par mode — les échéances SRS restent propres à chaque mode.',
  'openings.attemptBifurcationTitle': 'Variante et crédit',
  'openings.attemptCreditMode': 'Crédit pédagogique : {{mode}}',
  'openings.attemptCreditFull': 'Ligne entièrement évaluée.',
  'openings.attemptCreditPartial': 'Évaluation partielle après transposition.',
  'openings.attemptCreditPartialFromPly': 'Crédit à partir du demi-coup {{ply}}.',
  'openings.attemptCreditWithheld': 'Aucun crédit de révision.',
  'openings.attemptStartLine': 'Ligne de départ',
  'openings.attemptWorkedLine': 'Ligne effectivement travaillée',
  'openings.attemptVariantSwitches': 'Changements de variante',
  'openings.attemptVariantSwitchRow': 'Demi-coup {{ply}} · {{from}} → {{to}} ({{via}})',
  'openings.attemptViaTransposition': 'transposition',
  'openings.attemptViaContinuation': 'continuation',
  'openings.statsAcquiredHero': 'Répertoire acquis — {{acquired}}/{{total}} lignes',
  'openings.statsMetricAcquired': 'Acquises',
  'openings.statsMetricConsolidate': 'À consolider',
  'openings.statsMetricUnworked': 'Jamais travaillées',
  'openings.statsMetricPerfectAttempts': 'Exercices réussis sans erreur',
  'openings.statsNoDataYet': 'Pas encore de données',
  'openings.statsTodayWork': 'Que travailler maintenant ?',
  'openings.statsTodayWorkHint': 'Catégories indépendantes — ne les additionnez pas.',
  'openings.statsFrequentErrorsCurrent': 'Erreurs fréquentes',
  'openings.statsFrequentErrorsHint': 'Positions manquées sur au moins 3 présentations distinctes.',
  'openings.statsFrequentErrorMeta': '{{errors}} erreurs sur {{presentations}} présentations',
  'openings.statsFrequentErrorCurrent': 'Difficulté actuelle',
  'openings.statsFrequentErrorCorrected': 'Corrigée',
  'openings.statsFrequentErrorStale': 'Sans présentation récente',
  'openings.statsChartAcquisitions': 'Progression des acquisitions',
  'openings.statsChartPerfectAttempts': 'Exercices réussis sans erreur',
  'openings.statsAcquisitionProgressHint': 'Rejeu chronologique du ledger — sans extrapolation.',
  'openings.statsActivityUnitHint': 'Unité : sessions terminées par période.',
  'openings.statsHelpTitle': 'Comment sont calculées mes statistiques ?',
  'openings.statsHelpStates': 'Quatre états exclusifs : Non travaillée, En apprentissage, Acquise, À consolider.',
  'openings.statsHelpAcquire': 'Une ligne devient acquise après 3 réussites complètes autonomes espacées d’au moins 18 h, sans révélation ni assistance.',
  'openings.statsHelpLose': 'Une ligne acquise passe à consolider après au moins 2 présentations difficiles parmi ses 5 dernières. Une erreur isolée ne suffit pas. Un retard SRS ne fait pas perdre l’acquisition.',
  'openings.statsHelpReconsolidate': 'Après consolidation, une seule réussite complète autonome indépendante restaure Acquise et ouvre un nouveau cycle (sans oscillation sur les anciennes erreurs).',
  'openings.statsHelpDueVsAcquired': 'Acquise décrit la maîtrise pédagogique. À réviser (SRS) est orthogonal : une ligne acquise peut aussi être due.',
  'openings.statsHelpPerfectRate': 'Exercices réussis sans erreur = tentatives parfaites ÷ tentatives terminées évaluables (ex. 1/10 = 10 %).',
  'openings.statsHelpFirstTry': 'Coups corrects au premier essai : chaque position présentée compte une seule fois par présentation.',
  'openings.statsHelpFrequentErrors': 'Une difficulté fréquente exige ≥3 présentations avec erreur. Actuelle si une des deux dernières a échoué ; corrigée si les deux dernières sont propres.',
  'openings.statsHelpDiscovered': 'Les découvertes décrivent l’état actuel du répertoire. Les lignes travaillées sont celles où tu as joué des coups pendant la période choisie. Les découvertes anciennes sans date restent dans le total actuel.',
  'openings.statsHelpVisualHistory': 'L’historique montre les exercices terminés évaluables en quatre couleurs (parfaite, après correction, avec aide, avec révélation). Une case représente une tentative sur une ligne. Le symbole pause indique une interruption, et le point d’interrogation indique un résultat inconnu.',
  'openings.statsHelpPeriodCompare': 'La comparaison oppose la période choisie à la période précédente de même durée, avec les mêmes filtres. Les écarts de taux sont en points de pourcentage (50 % → 60 % = +10 points).',
  'openings.statsHelpActivityCalendar': 'La couleur dépend du nombre de sessions avec activité. Une session peut contenir plusieurs tentatives. Le temps de la session est compté une seule fois.',
  'openings.statsHelpLowSample': '« Peu de données » signale un volume trop faible pour interpréter un taux (<10 exercices pour la réussite intégrale, <30 positions pour le 1er essai). Ce n’est pas une garantie statistique.',
  'openings.statsDiscoveredHero': 'Répertoire découvert — {{discovered}}/{{total}} lignes',
  'openings.statsSoonAcquiredTitle': 'Lignes bientôt acquises',
  'openings.statsSoonAcquiredMeta': '{{count}} lignes bientôt acquises — une dernière validation nécessaire',
  'openings.statsSoonAcquiredEligible': '{{count}} validables maintenant',
  'openings.statsSoonAcquiredWaiting': '{{count}} en attente du délai de 18 h',
  'openings.statsVisualHistoryTitle': 'Mes dernières tentatives',
  'openings.lineVisualHistoryTitle': 'Dernières tentatives',
  'openings.statsVisualHistorySummary': '{{percent}} % — {{perfect}} exercices parfaits sur {{total}}',
  'openings.statsVisualHistoryScope': 'Exercices terminés évaluables du périmètre et de la période sélectionnés (du plus ancien au plus récent).',
  'openings.statsVisualCellPerfect': 'Exercice parfait (sans aide ni erreur)',
  'openings.statsVisualCellImperfect': 'Exercice terminé avec erreur, aide ou révélation',
  'openings.statsVisualOpenLine': 'Ouvrir la ligne',
  'openings.statsPeriodCompareTitle': 'Comparaison avec la période précédente',
  'openings.statsPeriodCompareHint': 'Même durée, mêmes filtres. Une baisse peut refléter des ouvertures plus difficiles.',
  'openings.statsDeltaPoints': '{{sign}}{{points}} points',
  'openings.statsDeltaCount': '{{sign}}{{count}}',
  'openings.statsPeriodCompareNone': 'Pas de période précédente comparable.',
  'openings.statsActivityCalendarTitle': 'Mon activité',
  'openings.statsActivityCalendarHint': 'Couleur selon le nombre de sessions avec activité.',
  'openings.statsActivityMonth': 'Mois',
  'openings.statsActivityYear': 'Année',
  'openings.statsActivityYesterday': 'Hier',
  'openings.statsActivityToday': 'Aujourd’hui',
  'openings.statsActivityMonthLabel': '{{month}}/{{year}}',
  'openings.statsActivityMonthSummary': '{{active}}/{{elapsed}} jours · {{exercises}} sessions · {{lines}} lignes',
  'openings.statsActivityYearSummary': '{{active}} jours actifs · {{exercises}} sessions',
  'openings.statsActivityLegendNone': '0',
  'openings.statsActivityLegendLow': '1–5',
  'openings.statsActivityLegendMid': '6–11',
  'openings.statsActivityLegendHigh': '12–19',
  'openings.statsActivityLegendMax': '20+',
  'openings.statsActivityFutureDay': 'Jour à venir',
  'openings.statsActivityEmptyDay': 'Pas d’entraînement ce jour-là.',
  'openings.statsActivityDayMeta': 'Sessions {{activity}} · Tentatives {{attempts}} · Exercices terminés {{completed}} · Interruptions {{interrupted}} · Parfaits {{perfect}} · Lignes {{lines}}',
  'openings.statsActivityOpenHistory': 'Voir l’historique détaillé',
  'openings.statsEmptyTrainingHint': 'Ton répertoire est prêt. Les quatre états se rempliront dès les premiers exercices.',
  'openings.statsEmptyStatesExplain': 'Non travaillée → En apprentissage (3 validations espacées de 18 h) → Acquise. À consolider apparaît seulement après acquisition.',
  'openings.lineValidationWaiting': 'Prochaine validation indépendante possible après {{when}} (délai de 18 h).',
  'openings.lineModalityUntrained': 'Non entraînée dans cette modalité',
  'openings.lineVisualHistoryScope': 'Sur les {{total}} dernières tentatives terminées évaluables de cette ligne.',
  'openings.linePerfectOnStrip': 'Réussite intégrale : {{perfect}}/{{total}} — {{percent}} %',
  'openings.lineFirstTryOnStrip': 'Coups corrects au 1er essai : {{num}}/{{den}}',
  'openings.statsFolderPedagogyTitle': 'Par ouverture / dossier',
  'openings.statsFolderPedagogyMeta': '{{acquired}}/{{total}} lignes acquises — {{percent}} %',
  'openings.statsLimitedHistoricalData': 'Données historiques limitées',
  'openings.statsModalityTitle': 'Avec et sans échiquier',
  'openings.statsModalityUnclassifiedSessions':
    '{{count}} entraînement(s) enregistré(s) — modalité inconnue.',
  'openings.linePerfTitle': 'Mes performances',
  'openings.linePerfFirstTry': 'Coups corrects au premier essai',
  'openings.linePerfPerfect': 'Exercices réussis intégralement',
  'openings.lineValidationExplain':
    'Trois réussites parfaites espacées d’au moins 18 heures.',
  'openings.lineValidationProgress': '{{count}}/{{needed}} validations indépendantes',
  'openings.lineAcquiredLabel': 'Acquise',
  'openings.lineFrequentEmpty': 'Aucune erreur fréquente identifiée pour le moment.',
  'openings.lineFrequentMeta':
    '{{errors}} présentation(s) en erreur sur {{presentations}} évaluables · dernière {{when}}',
  'openings.statsBeginnerAcquisitionHint':
    'Tes premières acquisitions nécessitent plusieurs entraînements espacés.',
  'openings.statsWhatToWorkNow': 'Que travailler maintenant ?',
  'openings.statsNoRevisionScheduled': 'Aucune révision planifiée pour le moment.',
  'openings.statsMetricDistinctLines': 'Lignes distinctes travaillées',
  'openings.statsMetricCompletedExercises': 'Exercices terminés',
  'openings.statsOpenByOpening': 'Voir les statistiques par ouverture',
  'openings.statsBoardBlindUnclassifiedSessions':
    '{{count}} entraînement(s) enregistré(s) — modalité inconnue.',
  'openings.exerciseResultPerfect': 'Parfaite',
  'openings.exerciseResultCorrected': 'Après correction',
  'openings.exerciseResultAssisted': 'Avec aide',
  'openings.exerciseResultRevealed': 'Avec révélation',
  'openings.exerciseResultInterrupted': 'Interrompue',
  'openings.statsModalityPartialSample': 'échantillon partiel (tentatives non terminées)',
  'openings.statsChartAcquisitionsHint': 'État historique connu du répertoire (pas d’extrapolation).',
  'openings.statsNoAcquiredYet': 'Aucune ligne acquise pour le moment.',
  'openings.statsProgressAxisHintLocal': 'Échelle 0–100 % · dates locales · absence = aucun entraînement',
  'openings.statsChartExerciseQuality': 'Qualité des exercices',
  'openings.statsChartExerciseQualityHint': 'Exercices terminés évaluables par catégorie (pas les interruptions).',
  'openings.statsMetricDiscoveredShort': 'Découvertes',
  'openings.statsRepertoireNowHint': 'État actuel du répertoire (indépendant de la période).',
  'openings.statsPeriodScopeHint': 'Performances sur la période sélectionnée.',
  'openings.statsCalendarActivityLabel': 'Entraînements avec activité',
  'openings.statsCalendarCompletedLabel': 'Exercices terminés évaluables',
  'openings.statsNoDifficultiesTitle': 'Aucune difficulté récurrente',
  'openings.statsNoDifficultiesHint':
    'Une difficulté apparaît après 3 présentations distinctes manquées sur la même position. Continue — les erreurs ponctuelles restent dans le détail des tentatives.',
  'openings.statsActivityDayDuration': 'Temps d’entraînement : {{duration}}',
  'openings.exerciseResultInsufficient': 'Données insuffisantes',
  'openings.exerciseHistoryOldest': 'Plus ancien',
  'openings.exerciseHistoryNewest': 'Plus récent',
  'openings.exerciseUnaidedRate': 'Terminés sans aide (parfait + après correction)',
  'openings.exercisePerfectRate': 'Exercices parfaits',
  'openings.exerciseFirstTryRate': 'Coups corrects au premier essai',
  'openings.exerciseCountsMoves': '{{num}}/{{den}} coups',
  'openings.exerciseCountsExercises': '{{num}}/{{den}} exercices',
  'openings.exerciseCountsPerfectLow': '{{num}} exercice(s) parfait(s) sur {{den}}',
  'openings.attemptDetailTitle': 'Détail de la tentative',
  'openings.attemptDetailUnavailable': 'Détail non disponible pour cet ancien exercice.',
  'openings.attemptYourMove': 'Ton coup : {{san}}',
  'openings.attemptExpectedMove': 'Coup attendu : {{san}}',
  'openings.attemptReviewErrors': 'Revoir mes {{count}} erreurs',
  'openings.attemptNoErrors': 'Aucune erreur enregistrée.',
  'openings.feelingPrompt': 'Comment as-tu vécu cette ligne ?',
  'openings.feelingHard': 'Difficile',
  'openings.feelingHesitant': 'Hésitant',
  'openings.feelingComfortable': 'À l’aise',
  'openings.feelingHint': 'Facultatif, sans incidence sur ta maîtrise.',
  'openings.feelingNone': 'Non renseigné',
  'openings.lineValidationsLeft': 'Encore une réussite parfaite pour acquérir cette ligne.',
  'openings.lineLastAttemptsTitle': 'Mes 10 dernières tentatives',
  'openings.lineDifficultiesTitle': 'Mes difficultés',
  'openings.lineMissedMeta': 'Manqué {{errors}} fois sur {{presentations}} présentations',
  'openings.statsHelpExerciseResults': 'Quatre résultats exclusifs : parfaite, après correction, avec aide, avec révélation (priorité révélation > aide > correction > parfaite).',
  'openings.statsHelpUnaidedRate': 'Exercices terminés sans indice ni révélation (parfaits + après correction) / exercices terminés évaluables.',
  'openings.wellPlayed': 'Bien joué !',
  'openings.continueTraining': 'Continuer l’entraînement',
  'openings.attemptErrorsLabel': 'Mauvais coups',
  'openings.attemptMissedPositionsLabel': 'Positions manquées',
  'openings.attemptHintsLabel': 'Indices',
  'openings.attemptRevealsLabel': 'Coups révélés',
  'openings.attemptFullSolutionYes': 'Solution complète demandée',
  'openings.attemptFullSolutionNo': 'Pas de solution complète demandée',
  'openings.attemptFullSolutionUnavailable': 'Solution complète · —',
  'openings.linePedagogyLearning':
    'En apprentissage — {{count}} réussites indépendantes sur {{needed}}.',
  'openings.linePedagogyAcquired': 'Acquise — prochaine révision {{when}}.',
  'openings.linePedagogyConsolidate': 'À consolider — difficultés répétées lors des dernières révisions.',
  'openings.linePedagogyUnworked': 'Non travaillée — aucune présentation pédagogique encore.',
  'openings.statsBoardBlindCommonLines': 'Comparaison limitée aux {{count}} lignes communes pour limiter les biais de difficulté.',
  'openings.statsProgressNotEnoughData': 'Pas encore assez de données',
  'openings.statsProgressAxisHint': 'Échelle 0–100 % · dates UTC · valeurs absentes = aucune activité',
  'openings.statsChartFirstTry': 'Taux de réussite au premier essai',
  'openings.statsChartSessions': 'Sessions terminées',
  'openings.statsChartMastery': 'Maîtrise moyenne (lignes évaluées)',
  'openings.statsSearchPlaceholder': 'Rechercher une ouverture…',
  'openings.statsSortName': 'Nom',
  'openings.statsSortMasteryAsc': 'Maîtrise ↑',
  'openings.statsSortMasteryDesc': 'Maîtrise ↓',
  'openings.statsSortErrors': 'Erreurs',
  'openings.statsSortLast': 'Dernier entraînement',
  'openings.statsSortDue': 'Prochaine échéance',
  'openings.statsSortSessions': 'Sessions',
  'openings.statsNoLines': 'Aucune ligne à afficher.',
  'openings.statsNoWeakPlies': 'Aucun coup faible documenté.',
  'openings.statsWeakMeta': '{{asked}} présentations · {{wrong}} erreurs · {{reveal}} révélations · fragilité {{fragility}} %',
  'openings.statsLowSample': 'Peu de données',
  'openings.statsTrainLine': 'Voir / entraîner la ligne',
  'openings.statsHistoryTitle': 'Sessions récentes',
  'openings.statsHistoryMeta': '{{wrong}} erreurs · {{hints}} indices · {{reveal}} révélations',
  'openings.statsSession.completed': 'Terminée',
  'openings.statsSession.abandoned': 'Abandonnée',
  'openings.statsSession.interrupted': 'Interrompue',
  'openings.statsBuiltIn': 'Calculé en {{ms}} ms',
  'openings.statsLineTitle': 'Détail de ligne',
  'openings.statsLineMissing': 'Ligne introuvable.',
  'openings.statsMasteryByMode': 'Connaissances par mode',
  'openings.statsForgottenPlies': 'Coups régulièrement oubliés',
  'openings.statsShortcuts': 'Raccourcis',
  'openings.statsShortcutStudy': 'Étudier cette ligne',
  'openings.statsShortcutPlay': 'Jouer cette ligne',
  'openings.statsShortcutRecite': 'Réciter cette ligne',
  'openings.statsNextDue': 'Prochaine révision : {{date}}',
  'openings.statsRecentTrained': 'Dernières lignes travaillées',
  'openings.statsRecentTrainedHint':
    'Tes dernières sessions — pas un classement de maîtrise.',
  'openings.statsRecentEmpty':
    'Aucune ligne travaillée sur la période ou le filtre choisi.',
  'openings.statsRecentFiltered':
    'Les filtres actifs masquent peut‑être des sessions récentes.',
  'openings.statsRecentSeeAll': 'Voir toutes les lignes travaillées',
  'openings.statsRecentToday': 'Aujourd’hui',
  'openings.statsRecentYesterday': 'Hier',
  'openings.statsRecentFirstTry': '{{percent}} % au premier essai',
  'openings.viewLineProgress': 'Voir les progrès de cette ligne',
  'openings.lineProgressNone': 'Tu n’as pas encore travaillé cette ligne.',
  'openings.lineProgressNoneCta':
    'Lance ton premier entraînement avec Jouer ou Récite ci‑dessous.',
  'openings.lineProgressFirst':
    'Premier entraînement enregistré : {{percent}} % de réussite au premier essai.',
  'openings.lineProgressFirstGeneric': 'Premier entraînement enregistré.',
  'openings.lineProgressUp':
    'Tu as progressé de {{points}} points depuis ton entraînement précédent.',
  'openings.lineProgressDown':
    'Tu as perdu {{points}} points depuis ton entraînement précédent — continue pour consolider.',
  'openings.lineProgressFlat': 'Résultat stable par rapport à la session précédente.',
  'openings.lineProgressTrend': 'Évolution sur tes dernières sessions.',
  'openings.lineProgressResults': 'Résultats',
  'openings.lineProgressMasteryVsSession':
    'La maîtrise durable (SRS) se distingue du score d’une session.',
  'openings.lineProgressLastFirstTry': 'Dernier 1er essai',
  'openings.lineProgressBestFirstTry': 'Meilleur 1er essai',
  'openings.lineProgressHistory': 'Historique des entraînements',
  'openings.lineProgressNoHistory': 'Pas encore de session enregistrée.',
  'openings.lineProgressWeakPlies': 'Coups à consolider',
  'openings.lineProgressHideBoard': 'Masquer l’échiquier',
  'openings.lineProgressRetrain': 'Retravailler cette ligne',
  'openings.lineProgressLength': '{{count}} demi‑coups',
  'openings.lineProgressLastSession': 'Dernière session : {{date}}',
  'openings.lineProgressStatus.completed': 'Terminée',
  'openings.lineProgressStatus.abandoned': 'Interrompue',
  'openings.lineProgressStatus.interrupted': 'Interrompue',
  'openings.lineProgressOpenStats': 'Stats',
  'openings.lineProgressSessionsHint': '{{count}} récentes',
  'openings.lineProgressErrorsTotal': 'Erreurs totales',
  'openings.lineProgressErrorsAvg': 'Moyenne / session',
  'openings.lineProgressDueNow': 'Révision intelligente due maintenant',
  'openings.lineProgressNoDue': 'Pas encore d’échéance de révision intelligente',
  'openings.hubStatsHint': 'Consulte tes connaissances, ta progression et tes difficultés.',
  'openings.treeTitle': 'Arbre du répertoire',
  'openings.treeSubtitle': 'Explorer, entraîner et prolonger le répertoire',
  'openings.hubTreeHint': 'Vue graphique et verticale de tes lignes.',
  'openings.treeViewVertical': 'Liste',
  'openings.treeViewGraphic': 'Arbre du répertoire',
  'openings.treeEmptyForFilters': 'Aucune ouverture pour ce camp avec les filtres actifs. Vérifiez le camp ou réinitialisez les filtres.',
  'openings.treeEmpty': 'Aucune ligne dans ce périmètre.',
  'openings.treeRoot': 'Départ',
  'openings.treeLines': 'Lignes',
  'openings.treeContinuations': 'Continuations',
  'openings.treeEnding': 'Fin de ligne',
  'openings.treeTransposition': 'transposition',
  'openings.treeTranspositions': 'Transpositions',
  'openings.treeUnevaluated': 'Non évaluée',
  'openings.treeSequence': 'Séquence',
  'openings.treeStats': 'Statistiques de branche',
  'openings.treeCreateVariant': 'Créer une variante',
  'openings.treeGotoPath': 'Autre chemin',
  'openings.treeBuiltIn': 'Arbre : {{nodes}} nœuds · {{ms}} ms',
  'openings.treePickLineTitle': 'Plusieurs lignes concernées',
  'openings.treePickLineBody': '{{count}} lignes passent par ce nœud. Choisis celles à utiliser.',
  'openings.treeSkipped': '{{count}} ligne(s) non représentable(s) dans l’arbre',
  'openings.treeWeakPlies': 'Coups faibles',
  'openings.treeEditLine': 'Modifier dans l’éditeur',
  'openings.treePrevNode': 'Nœud précédent',
  'openings.treeNextNode': 'Continuation',
  'openings.treeStrategyTitle': 'Sélection des lignes',
  'openings.treeStrategyBody':
    '{{count}} lignes sur cette branche. « Points faibles » cible cette branche, pas tout le répertoire.',
  'openings.treeStrategyManual': 'Manuelle',
  'openings.treeStrategyRandom': 'Aléatoire',
  'openings.treeStrategyIntelligent': 'Intelligente',
  'openings.treeStrategyWeak': 'Points faibles (branche)',
  'openings.treeLineSearch': 'Rechercher une ligne…',
  'openings.treeFolder': 'Dossier',
  'openings.treeDisplayType': 'Type d’affichage',
  'openings.treeExploration': 'Exploration',
  'openings.treeByBranch': 'Par branche',
  'openings.treeGlobalView': 'Vue globale',
  'openings.treeExploreByBranch': 'Explorer par branche',
  'openings.manageHealthSubtitle': 'Doublons et fichiers à vérifier',
  'openings.treeRepertoireSection': 'Répertoire affiché',
  'openings.treeAllFoldersSide': 'Tous les dossiers du camp',
  'openings.treeTags': 'Tags',
  'openings.treeTagSearch': 'Rechercher un tag…',
  'openings.treeReadingStandard': 'Standard',
  'openings.treeReadingKnowledge': 'Connaissances',
  'openings.treeReadingDifficulty': 'Difficultés',
  'openings.treeDifficultySolid': 'Réussites régulières',
  'openings.treeDifficultyCaution': 'Erreurs occasionnelles',
  'openings.treeDifficultyFrequent': 'Erreurs fréquentes',
  'openings.treeDifficultyUnknown': 'Jamais évaluée',
  'openings.treeFilterCamp': 'Camp',
  'openings.treeFilterReadingMode': 'Mode de lecture',
  'openings.treeFilterPedagogicalPerimeter': 'Périmètre pédagogique',
  'openings.treePerimeterAllLines': 'Toutes les lignes',
  'openings.treePerimeterActivatedReview': 'Activées en révision',
  'openings.treePerimeterNotActivated': 'Non activées',
  'openings.treePerimeterToDiscover': 'À découvrir',
  'openings.treePerimeterInLearning': 'En apprentissage',
  'openings.treePerimeterToConsolidate': 'À consolider',
  'openings.treePerimeterAcquired': 'Acquises',
  'openings.treePerimeterReviewDue': 'Révisions dues',
  'openings.treePerimeterFrequentErrors': 'Erreurs fréquentes',
  'openings.treePerimeterEmpty': 'Aucune ligne ne correspond à ce périmètre pédagogique.',
  'openings.treePerimeterAcquiredSummary': '{{acquired}}/{{total}} acquises',
  'openings.treeDifficultyFirstTryNone': '0 % erreur au 1er essai',
  'openings.treeDifficultyFirstTryLow': '1–24 % erreur au 1er essai',
  'openings.treeDifficultyFirstTryHigh': '≥ 25 % erreur au 1er essai',
  'openings.treeDifficultyFirstTryUnknown': 'Non évaluée',
  'openings.treeWorkBranch': 'Travailler cette branche',
  'openings.treeWorkBranchBody': '{{count}} ligne(s) dans le périmètre sélectionné.',
  'openings.treeWorkBranchEligible': 'Apprentissage : {{learn}} · Révision : {{review}}',
  'openings.treeTargetedLearn': 'Apprentissage ciblé',
  'openings.treeTargetedReview': 'Révision ciblée',
  'openings.treeTargetSelectionLabel': 'Sélection',
  'openings.treeTargetSelectionAll': 'Toutes les lignes',
  'openings.treeTargetSelectionConsolidate': 'À consolider',
  'openings.treeTargetSelectionFrequent': 'Erreurs fréquentes',
  'openings.treeTargetSelectionUnworked': 'Jamais travaillées',
  'openings.treeTargetModeLabel': 'Mode',
  'openings.treeTargetModePlay': 'Jouer',
  'openings.treeTargetModeRecite': 'Réciter',
  'openings.treeTargetStartsFromBeginning': 'L’exercice commence au début de chaque ligne (pas de crédit partiel depuis ce nœud).',
  'openings.treeSearchPlaceholder': 'Position, coups, variante ou FEN',
  'openings.treeSearchKindOpening': 'Nom d’ouverture',
  'openings.treeSearchKindFolder': 'Dossier',
  'openings.treeSearchKindSan': 'Séquence de coups',
  'openings.treeSearchKindFen': 'Position (FEN)',
  'openings.treeSearchKindComment': 'Commentaire',
  'openings.treeSearchAndMore': '… et {{count}} autre(s) résultat(s)',
  'openings.treeAcquiredOfTotal': '{{acquired}} / {{total}} acquises',
  'openings.treeComments': 'Commentaires',
  'openings.treeCommentBefore': 'Avant le coup',
  'openings.treeCommentAfter': 'Après le coup',
  'openings.treeOpenCommentSource': 'Ouvrir dans l’éditeur',
  'openings.treeMoveStats': 'Statistiques du coup',
  'openings.treePresentations': 'Présentations',
  'openings.treeFirstTry': 'Au premier essai',
  'openings.treeHealthOpen': 'Santé',
  'openings.treeHealthTitle': 'Santé du répertoire',
  'openings.treeHealthOk': 'Aucun problème détecté.',
  'openings.treeHealthMissingFolder': 'Fichier orphelin — dossier introuvable.',
  'openings.treeHealthEmptyPgn': 'PGN vide.',
  'openings.treeHealthUnreadablePgn': 'PGN illisible ou invalide.',
  'openings.treeHealthExactDuplicate': 'Doublon exact d’un autre PGN.',
  'openings.treeHealthInvalidFen': 'FEN de départ invalide.',
  'openings.treeHealthIllegalMove': 'Coup illégal dans une variante.',
  'openings.treeFit': 'Ajuster',
  'openings.treeRecenter': 'Recentrer',
  'openings.treeFullscreen': 'Plein écran',
  'openings.treeExitFullscreen': 'Quitter plein écran',
  'openings.treeZoomIn': 'Zoom +',
  'openings.treeZoomOut': 'Zoom −',
  'openings.treeGoRoot': 'Début de l’ouverture',
  'openings.treePosition': 'Position actuelle',
  'openings.treeNodeDetails': 'Détails du nœud',
  'openings.treeExpandBoard': 'Agrandir l’échiquier',
  'openings.treeShortPrev': 'Précédent',
  'openings.treeShortRoot': 'Début',
  'openings.treeFoldedContinuations': '{{count}} continuation(s) repliée(s)',
  'openings.treeCurrentMove': 'Coup actuel',
  'openings.treePickContinuation': 'Plusieurs continuations — choisis un coup',
  'records.cat.openingTraining': 'Répertoire (entraînement)',
  'records.cat.openingTrainingDesc': 'Statistiques de Jouer, Récite et Réviser',
  'openings.hubLearnHint':
    'Parcours tes ouvertures à ton rythme, coup par coup.',
  'openings.reviewPoolSummary': 'PGN actifs · {{files}} fichiers · {{lines}} lignes',
  'openings.activePgnList': 'PGN qui participent à la Révision',
  'openings.noActivePgn':
    'Aucun PGN actif. Active un dossier et au moins un PGN dans la gestion.',
  'openings.folderActive': 'Actif pour la Révision',
  'openings.folderInactive': 'Inactif pour la Révision',
  'openings.viewPgn': 'Voir / Étudier',
  'openings.changeSideConfirmTitle': 'Changer de camp ?',
  'openings.changeSideConfirmBody':
    'Ce PGN passera d’un dossier {{from}} à un dossier {{to}}. L’orientation d’entraînement suivra le nouveau dossier.',
  'openings.noComment': 'Aucun commentaire pour ce coup.',
  'openings.tabComments': 'Commentaires',
  'openings.tabNotation': 'Notation',
  'openings.annotatePgn': 'Annoter / éditer',
  'openings.annotateThisPgn': 'Annoter ce PGN',
  'openings.createPgn': 'Créer un PGN',
  'openings.importOpeningPgn': 'Importer un PGN d’ouverture',
  'openings.importTitle': 'Importer un PGN d’ouverture',
  'openings.importedToUnfiled': 'Importé dans « À classer ».',
  'openings.systemFolder': 'Dossier système',
  'openings.unfiledHint':
    'Destination par défaut. Déplace ensuite tes PGN vers un répertoire Blancs ou Noirs.',
  'openings.createOpeningPgn': 'Créer un PGN d’ouverture',
  'openings.editOpeningPgn': 'Éditer un PGN d’ouverture',
  'openings.createFolderFab': 'Dossier',
  'openings.createFolderA11y': 'Créer un nouveau dossier',
  'openings.saveToAnyChess': 'Sauvegarder dans AnyChess',
  'openings.exportPgn': 'Exporter en PGN',
  'openings.exportTitle': 'Exporter des ouvertures',
  'openings.exportSummary': '{{count}} ligne(s) seront exportées.',
  'openings.exportFormatIndependent': 'Lignes indépendantes',
  'openings.exportFormatIndependentHint':
    'Chaque ouverture devient une partie PGN distincte, avec son nom et ses métadonnées.',
  'openings.exportFormatMultivariant': 'PGN multivariantes',
  'openings.exportFormatMultivariantHint':
    'Regroupe les préfixes communs en variantes imbriquées lorsque c’est cohérent.',
  'openings.exportConfirm': 'Exporter',
  'openings.exportRepertoire': 'Exporter le répertoire',
  'openings.importConfirmTitle': 'Confirmer l’importation',
  'openings.importEditNames': 'Noms suggérés (modifiables)',
  'openings.importConfirmSummary':
    '{{games}} partie(s) · {{lines}} ligne(s) · {{duplicates}} doublon(s) · {{invalid}} invalide(s) → {{destination}}',
  'openings.importConfirmAction': 'Importer {{count}}',
  'openings.importDuplicatePolicy': 'Doublons détectés',
  'openings.importDuplicatesSkip': 'Ignorer les doublons (recommandé)',
  'openings.importDuplicatesImport': 'Importer malgré les doublons',
  'openings.importDuplicatesCancel': 'Annuler l’importation',
  'openings.importSubfolderPerGame': 'Créer un sous-dossier par partie PGN',
  'openings.importInvalidDetail': 'Branches invalides :',
  'openings.importInvalidLine':
    'Partie {{game}}, branche {{branch}}, coup « {{move}} » — {{message}}',
  'openings.importDuplicateHint': '{{count}} doublon(s) détecté(s) dans la destination ou le fichier.',
  'openings.importResultSummary':
    'Importées : {{imported}} · doublons ignorés : {{skipped}} · invalides : {{invalid}} → {{destination}}',
  'openings.importResultDetailed':
    '{{games}} partie(s) PGN analysée(s) — {{lines}} ligne(s) importée(s) — {{skipped}} doublon(s) ignoré(s) — {{invalid}} invalide(s) — {{failed}} échec(s) → {{destination}}',
  'openings.importNothingSaved':
    'Aucune ligne n’a été enregistrée. Vérifie le stockage local, puis réessaie.',
  'openings.importFailedTitle': 'Import impossible',
  'openings.importMultivariantHint':
    'Les variantes et sous-variantes du PGN sont importées automatiquement. Choisissez le dossier et la couleur avant confirmation.',
  'openings.importTooLarge':
    'Ce fichier dépasse la limite de sécurité d’importation. Réduisez-le ou importez-le en plusieurs fois.',
  'openings.importGameFolder': 'Partie {{index}}',
  'openings.importRestoreMetaTitle': 'Restaurer favoris et tags AnyChess ?',
  'openings.importRestoreMetaBody':
    'Le PGN contient des métadonnées AnyChess (favoris / tags). Les appliquer aux lignes importées ? Le dossier de destination choisi reste inchangé.',
  'openings.addComment': 'Ajouter un commentaire',
  'openings.editComment': 'Modifier le commentaire',
  'openings.deleteComment': 'Supprimer le commentaire',
  'openings.deleteVariation': 'Supprimer cette variante',
  'openings.goParentLine': 'Revenir à la ligne parente',
  'openings.addAnnotation': 'Ajouter une annotation',
  'openings.createVariationHint':
    'Joue un autre coup depuis cette position pour proposer une nouvelle variante.',
  'openings.confirmVariationTitle': 'Créer une variante ?',
  'openings.confirmVariationBody':
    'Le coup {{move}} n’est pas encore dans l’arbre. L’ajouter comme nouvelle variante ?',
  'openings.unsavedTitle': 'Des modifications ne sont pas sauvegardées.',
  'openings.unsavedBody':
    'Sauvegarder dans AnyChess, quitter sans sauvegarder, ou rester dans l’éditeur.',
  'openings.leaveWithoutSaving': 'Quitter sans sauvegarder',
  'openings.commentPlaceholder': 'Commentaire de ce coup',
  'openings.commentNeedMove': 'Joue un coup pour pouvoir le commenter.',
  'openings.newPgnName': 'Nom du PGN',
  'openings.newPgnNamePlaceholder': 'Nom affiché dans la bibliothèque',
  'openings.newStudyDefault': 'Nouvelle étude',
  'openings.undoEdit': 'Annuler',
  'openings.redoEdit': 'Rétablir',
  'openings.analyzeThisPosition': 'Analyser cette position',
  'openings.returnToEditor': 'Retourner à l’éditeur',
  'openings.addAnalyzedLine': 'Ajouter la ligne analysée au PGN',
  'openings.createStudyFromHere': 'Créer une étude d’ouverture depuis ici',
  'openings.createStudyScopeTitle': 'Contenu de l’étude',
  'openings.createStudyScopeBody':
    'Conserver les coups joués depuis le début de la partie, ou démarrer l’étude depuis la position actuelle ?',
  'openings.createStudyFromStart': 'Depuis le début de la partie',
  'openings.createStudyFromPosition': 'Depuis la position actuelle',
  'openings.createStudyNameTitle': 'Nom de l’étude',
  'openings.branchPickerTitle': 'Quelle continuation ?',
  'openings.mainLine': 'ligne principale',
  'openings.variation': 'variante',
  'openings.returnToCourse': '↩ Revenir au cours',
  'openings.returnToExercise': '↩ Revenir à l’exercice',
  'openings.playThisLine': 'Jouer cette ligne',
  'openings.continueThisLine': 'Réciter cette ligne',
  'openings.analyzeGame': 'Analyser la partie',
  'openings.studyThisOpening': 'Étudier cette ouverture',
  'openings.currentMove': 'Coup {{move}}',
  'openings.sideRequired': 'Choisis Blancs ou Noirs pour ce dossier.',
  'openings.learnFolders': 'Dossiers',
  'openings.learnPgns': 'PGN du dossier',
  'openings.linesShort': '{{count}} lignes',
  'openings.pgnMasteryMeta': '{{count}} lignes · {{percent}} % maîtrisé',
  'openings.filterUnmastered': 'Non maîtrisé',
  'openings.filterPartial': 'Partiel',
  'openings.filterMastered': 'Maîtrisé',
  'openings.filterPriority': 'Prioritaires',
  'openings.filterAll': 'Tous',
  'openings.lineMastered': '✓ Maîtrisée',
  'openings.lineToWork': 'À travailler',
  'openings.emptyFilterUnmastered': 'Aucun PGN dans cette catégorie.',
  'openings.emptyFilterPartial': 'Aucun PGN dans cette catégorie.',
  'openings.emptyFilterMastered': 'Aucun PGN maîtrisé pour le moment.',
  'openings.emptyFilterPriority': 'Aucun PGN prioritaire.',
  'openings.emptyFilterAll': 'Aucun PGN à afficher.',
  'openings.priorityA11yOn': 'Retirer le statut prioritaire',
  'openings.priorityA11yOff': 'Marquer comme prioritaire',
  'errors.tagEmptyName': 'Le nom du tag est vide.',
  'errors.tagExists': 'Le tag « {{name}} » existe déjà.',
  'errors.tagNotFound': 'Tag introuvable.',
  'openings.favoriteA11yOn': 'Retirer des favoris',
  'openings.favoriteA11yOff': 'Ajouter aux favoris',
  'openings.addFavorite': 'Ajouter aux favoris',
  'openings.removeFavorite': 'Retirer des favoris',
  'openings.filterFavorites': 'Favoris',
  'openings.filterClear': 'Effacer',
  'openings.filterSearchPlaceholder': 'Rechercher une ligne ou un tag',
  'openings.filterEmpty': 'Aucune ligne ne correspond aux filtres.',
  'openings.duplicateLine': 'Dupliquer',
  'openings.duplicateNameTitle': 'Nom de la copie',
  'openings.duplicateNameDefault': '{{name}} (copie)',
  'openings.createVariant': 'Créer une variante ici',
  'openings.createVariantTitle': 'Nom de la variante',
  'openings.createVariantNameDefault': '{{name}} (variante)',
  'openings.createVariantNeedsMainLine': 'Placez-vous sur un coup de la ligne principale.',
  'openings.tags': 'Tags',
  'openings.tagCreate': 'Créer un tag',
  'openings.tagRename': 'Renommer le tag',
  'openings.tagDelete': 'Supprimer le tag',
  'openings.tagDeleteBody': 'Le tag « {{name}} » sera retiré de toutes les lignes. Les lignes sont conservées.',
  'openings.tagNamePlaceholder': 'Nom du tag',
  'openings.tagsEmpty': 'Aucun tag pour le moment.',
  'openings.tagsAddToSelection': 'Ajouter à la sélection',
  'openings.tagsRemoveFromSelection': 'Retirer de la sélection',
  'openings.duplicatesTitle': 'Ligne en double',
  'openings.duplicatesFound': 'Une ligne identique existe déjà : {{names}}.',
  'openings.duplicatesConsult': 'Consulter',
  'openings.duplicatesSaveAnyway': 'Enregistrer quand même',
  'openings.duplicatesCancel': 'Annuler',
  'openings.annotationMode': 'Mode annotation',
  'openings.playMode': 'Mode jeu',
  'openings.annotationModeHint': 'Touchez deux cases pour une flèche, appui long pour colorier une case.',
  'openings.annotationToolArrow': 'Flèche',
  'openings.annotationToolSquare': 'Colorer une case',
  'openings.annotationArrowHint': 'Outil flèche : touchez la case de départ puis la case d’arrivée. Appui long = colorier.',
  'openings.annotationSquareHint': 'Outil couleur : touchez une case pour la colorier (retouche = enlever). Aucune pièce ni flèche.',
  'openings.clearPositionAnnotations': 'Effacer flèches et cases',
  'openings.clearPositionAnnotationsBody': 'Les flèches et cases colorées de cette position seront supprimées.',
  'openings.annotationsLostWarning': 'Les commentaires et flèches placés après le point de divergence seront retirés. Continuer ?',
  'openings.trainUnmastered': 'Entraîner les lignes à travailler',
  'openings.noUnmasteredLines': 'Toutes les lignes de ce PGN sont maîtrisées.',
  'openings.continueVsEngineShort': 'Continuer contre Stockfish',
  'openings.toggleReview': 'Révision',
  'openings.setSide': 'Camp du dossier',
  'openings.unassignedSideHint':
    'À classer — choisis Blancs ou Noirs. Tant qu’aucun camp n’est choisi, ce dossier reste hors Révision.',
  'openings.toClassify': 'À classer',
  'openings.chooseWhiteOrBlack': 'Choisir Blancs ou Noirs',
  'openings.customSelection': 'Sélection personnalisée…',
  'openings.sideTitle': 'Côté du répertoire',
  'openings.sidePrompt': 'De quel côté travaillez-vous « {{name}} » ?',
  'profil.title': 'Profil',
  'profil.localData': 'Compte AnyChess — données privées synchronisées',
  'profil.sectionProfile': 'PROFIL',
  'profil.sectionMyData': 'MES DONNÉES',
  'profil.sectionPreferences': 'PRÉFÉRENCES',
  'profil.sectionSave': 'SAUVEGARDE',
  'profil.username': 'Pseudo',
  'profil.usernamePlaceholder': 'Ton pseudo',
  'profil.rapid': 'Niveau Rapide',
  'profil.blitz': 'Niveau Blitz',
  'profil.bullet': 'Niveau Bullet',
  'profil.years': 'Années de pratique',
  'profil.pseudoUnset': 'Pseudo non renseigné',
  'profil.repertoires': 'Répertoires PGN',
  'profil.repertoiresNone': 'Aucun',
  'profil.repertoiresCount': '{{count}} répertoire(s)',
  'profil.records': 'Records',
  'profil.recordsSee': 'Voir mes records',
  'profil.language': "Langue de l'application",
  'profil.notation': 'Notation des échecs',
  'profil.notationFr': 'Française',
  'profil.notationEn': 'Anglaise / Internationale',
  'profil.voice': 'Voix / son',
  'profil.coordinates': 'Coordonnées',
  'profil.voiceSpeed': 'Vitesse de la voix',
  'profil.saveTitle': 'Sauvegarde et synchronisation',
  'profil.saveBody':
    'PGN, dossiers, traductions, révisions, historiques, statistiques et préférences restent utilisables hors ligne, puis se synchronisent.',
  'profil.saveTitleLocal': 'Sauvegarde locale',
  'profil.saveBodyLocal':
    'PGN, dossiers, traductions, révisions, historiques, statistiques et préférences restent sur cet appareil. La synchronisation métier est désactivée.',
  'profil.saveSoon': 'Une sauvegarde locale est créée avant chaque connexion.',
  'profil.resetPrefs': 'Réinitialiser les préférences',
  'profil.resetPrefsTitle': 'Réinitialiser les préférences ?',
  'profil.resetPrefsBody':
    "Les réglages de l'application seront restaurés par défaut. Votre profil, vos répertoires PGN et vos records seront conservés.",
  'profil.resetRecords': 'Réinitialiser les records',
  'profil.resetRecordsTitle': 'Réinitialiser les records ?',
  'profil.resetRecordsBody':
    'Cette action supprime vos records et séries enregistrés. Vos répertoires PGN, préférences et profil seront conservés.',
  'profil.cancel': 'Annuler',
  'profil.reset': 'Réinitialiser',
  'profil.erase': 'Effacer',
  'profil.save': 'Enregistrer',
  'profil.close': 'Fermer',
  'profil.langFr': 'Français',
  'profil.langEn': 'English',
  'utilisateur.title': 'Utilisateur',
  'guest.userPrompt':
    'Connecte-toi pour gérer ton profil, personnaliser l’application et retrouver tes données sur tes appareils.',
  'guest.settingsNotice':
    'Tes réglages sont enregistrés sur cet appareil. Connecte-toi pour les retrouver sur tes autres appareils.',
  'guest.restoring': 'Chargement…',
  'guest.translationNeedsAccount': 'Connecte-toi pour traduire les commentaires.',
  'cloud.section': 'COMPTE',
  'cloud.email': 'E-mail',
  'cloud.password': 'Mot de passe',
  'cloud.signIn': 'Se connecter',
  'cloud.signUp': 'Créer un compte',
  'cloud.signOut': 'Déconnexion',
  'cloud.signOutTitle': 'Se déconnecter ?',
  'cloud.signOutBody':
    'La bibliothèque d’ouvertures de ce compte est masquée tout de suite et n’est pas visible en invité. Tes parties, tes scores et tes autres données restent sur cet appareil. Elles ne seront pas envoyées au prochain compte.',
  'cloud.signOutFailed': 'La déconnexion n’a pas abouti. Réessaie.',
  'cloud.importGuest': 'Importer les données invitées',
  'cloud.importGuestTitle': 'Importer les données de l’invité ?',
  'cloud.importGuestBody':
    'Les études PGN enregistrées sans compte seront copiées dans ce compte après vérification dans Supabase. La copie sur cet appareil est conservée. Les données d’un autre compte ne sont pas importées.',
  'cloud.importGuestUnverified':
    'Supabase n’a pas confirmé ces études. Rien n’a été effacé sur cet appareil. Réessaie une fois en ligne.',
  'cloud.recover': 'Mot de passe oublié',
  'cloud.recoverSent': 'Si cette adresse correspond à un compte, tu recevras un lien pour choisir un nouveau mot de passe.',
  'cloud.lastSyncedAt': 'Dernière synchronisation réussie : {{date}}',
  'cloud.statusSynced': 'Synchronisé',
  'cloud.statusPending': 'En attente',
  'cloud.statusSyncing': 'Synchronisation en cours',
  'cloud.statusError': 'Erreur',
  'cloud.localSaveFailed': 'La sauvegarde sur cet appareil a échoué.',
  'cloud.profileLoading': 'Chargement du profil…',
  'cloud.localSaveSaving': 'Enregistrement local en cours',
  'cloud.localSaveSaved': 'Enregistrement local réussi',
  'cloud.localSaveFailedStatus': 'Enregistrement local échoué',
  'cloud.localSaveIdle': 'Enregistrement local en attente',
  'cloud.remoteSyncDisabled': 'Synchronisation distante désactivée',
  'cloud.statusOffline': 'En attente — hors connexion',
  'cloud.statusWaitingWifi': 'En attente — Wi-Fi uniquement',
  'cloud.statusSignedOut': 'Non connecté',
  'cloud.statusUnconfigured': 'Connexion au compte temporairement indisponible.',
  'cloud.syncNow': 'Synchroniser',
  'cloud.syncOnCellularTitle': 'Synchroniser en données mobiles ?',
  'cloud.syncOnCellularBody':
    'Les modifications restent sur cet appareil jusqu’au Wi-Fi. Synchroniser maintenant quand même ?',
  'cloud.syncOnCellularConfirm': 'Synchroniser maintenant',
  'cloud.unconfiguredHint': 'Connexion au compte temporairement indisponible.',
  'cloud.signedInAs': 'Connecté : {{email}}',
  'cloud.errorInvalid': 'E-mail ou mot de passe incorrect.',
  'cloud.errorTaken':
    'Un compte utilise déjà cette adresse. Connecte-toi ou réinitialise ton mot de passe.',
  'cloud.errorWeak': 'Mot de passe trop court (6 caractères minimum).',
  'cloud.errorConfirmEmail': 'Confirmez votre e-mail, puis reconnectez-vous.',
  'cloud.errorOffline': 'Problème de réseau. Vérifie ta connexion, puis réessaie.',
  'cloud.errorRejected': 'La demande a été refusée.',
  'cloud.errorEmailNotConfirmed':
    'Ton adresse n’est pas encore confirmée. Ouvre l’e-mail reçu, puis reviens te connecter.',
  'cloud.errorEmailInvalid': 'Cette adresse e-mail n’est pas acceptée.',
  'cloud.errorRateLimit': 'Trop de tentatives. Patiente un moment avant de réessayer.',
  'cloud.errorUnexpected': 'La demande n’a pas abouti. Réessaie dans un instant.',
  'cloud.signupDraftFailed': 'Le brouillon d’inscription n’a pas pu être enregistré sur cet appareil. Le compte distant existe déjà. Réessaie l’enregistrement sans recréer le compte.',
  'cloud.signupDraftRetry': 'Réessayer l’enregistrement du brouillon',
  'cloud.signupAmbiguous':
    'Cette adresse peut déjà être utilisée. Aucun compte supplémentaire n’est créé. Tu peux te connecter, ou demander un e-mail pour choisir un nouveau mot de passe.',
  'cloud.signInBusy': 'Connexion en cours…',
  'cloud.errorService': 'Le service est temporairement indisponible. Réessaie plus tard.',
  'cloud.errorSession': 'La session doit être renouvelée. Tes données locales sont conservées ; reconnecte-toi si nécessaire.',
  'account.deleteUncertain': 'Le serveur n’a pas confirmé le résultat de la suppression. Les données locales sont conservées pendant la vérification. Réessaie une fois en ligne.',
  'cloud.signOutPending': 'Des modifications ne sont pas encore synchronisées. Elles resteront enregistrées pour ce compte sur cet appareil. Reconnecte-toi à ce compte pour reprendre leur transfert.',
  'cloud.signInTimeout': 'La connexion prend trop de temps. Vérifie le réseau, puis réessaie.',
  'cloud.rememberEmail': 'Mémoriser mon adresse e-mail',
  'cloud.rateLimitWait': 'Trop de tentatives. Réessaie dans {{seconds}} s.',
  'cloud.confirmSent':
    'La demande de confirmation a été enregistrée. Si un e-mail arrive, ouvre-le pour activer le compte, puis reviens te connecter. Sinon, vérifie les indésirables ou renvoie l’e-mail.',
  'cloud.resendEmail': 'Renvoyer l’e-mail',
  'cloud.resendWait': 'Renvoyer l’e-mail ({{seconds}} s)',
  'cloud.resendSent': 'Si une confirmation est en attente pour cette adresse, un nouveau message sera envoyé.',
  'cloud.backToSignIn': 'Revenir à la connexion',
  'cloud.pendingConfirmationEmail': 'Adresse concernée : {{email}}',
  'cloud.backupLabel': 'SAUVEGARDE',
  'account.createTitle': 'Créer mon compte',
  'account.createSubmit': 'Créer mon compte',
  'account.alreadyHave': 'J’ai déjà un compte — Se connecter',
  'account.showPassword': 'Afficher le mot de passe',
  'account.hidePassword': 'Masquer le mot de passe',
  'account.confirmPassword': 'Confirmer le mot de passe',
  'account.passwordMismatch': 'Les deux mots de passe ne correspondent pas.',
  'account.avatarAdd': 'Choisir un avatar',
  'account.avatarChoiceTitle': 'Choisir un avatar',
  'account.chooseMascot': 'Choisir une mascotte AnyChess',
  'account.importImage': 'Importer une image',
  'account.mascotTitle': 'Mascottes AnyChess',
  'account.mascotConfirm': 'Utiliser cette mascotte',
  // Intentional line breaks keep picker labels readable in a 3-column grid.
  'account.mascotPicker.classic': 'Partie\nclassique',
  'account.mascotPicker.openings': 'Répertoire\nd’ouvertures',
  'account.mascotPicker.blind': 'Mémorisation',
  'account.mascotPicker.puzzles': 'Entraînement\ntactique',
  'account.mascotPicker.visualisation': 'Vision de\nl’échiquier',
  'account.mascotPicker.quiz': 'Culture\ngénérale',
  'account.mascotPicker.parties': 'Analyses de\nparties',
  'account.avatarChange': 'Modifier la photo',
  'account.avatarRemove': 'Supprimer la photo',
  'account.avatarCrop': 'Recadrer',
  'account.avatarUseFull': 'Cadrage large',
  'account.avatarZoom': 'Zoom',
  'account.avatarUnsupported':
    'Ce format ne peut pas être recadré sur cette version. L’ancienne photo est conservée.',
  'account.avatarCropFailed':
    'Le recadrage n’a pas abouti. Tu peux réessayer ou annuler. L’ancienne photo est conservée.',
  'account.avatarCropUnavailable':
    'Ce format ne peut pas être recadré sur cette version de l’application. L’ancienne photo est conservée.',
  'account.avatarSaving': 'Enregistrement…',
  'account.avatarSyncFailed':
    'La photo est enregistrée sur cet appareil. L’envoi vers le compte n’a pas abouti.',
  'account.usernameRequired': 'Indique un pseudo.',
  'account.delete': 'Supprimer mon compte',
  'account.deleteTitle': 'Supprimer le compte ?',
  'account.deleteBody':
    'Cette action supprime définitivement ton compte AnyChess et ses données : PGN, dossiers, traductions, historiques, statistiques et préférences cloud.',
  'account.deleteExport': 'Exporter les PGN',
  'account.deleteReauth': 'Confirme avec ton mot de passe',
  'account.deleteConfirm': 'Supprimer définitivement',
  'account.deleteReauthFailed': 'Mot de passe incorrect. Le compte n’a pas été supprimé.',
  'account.deleteFailed': 'La suppression n’a pas abouti. Tes données sont toujours là.',
  'account.deleteOffline':
    'Internet est nécessaire pour supprimer le compte. Rien n’a été mis en attente.',
  'account.deleteUnavailable':
    'La suppression du compte n’est pas disponible pour le moment. Ton compte et tes données n’ont pas été supprimés.',
  'account.deleteSession':
    'Ta session a expiré. Reconnecte-toi, puis réessaie. Le compte n’a pas été supprimé.',
  'account.deleteDone': 'Ton compte a été supprimé.',
  'cloud.errorSchema':
    'Exécutez supabase/user_documents.sql dans l’éditeur SQL du projet (table absente).',
  'settings.languageNotation': 'Langue et notation',
  'settings.languageUnifiedHint': 'Ce choix s’applique à l’interface, aux pièces affichées, à la dictée et à la voix. Les fichiers PGN conservent la notation standard anglaise.',
  'settings.boardDisplay': 'Échiquier et affichage',
  'settings.voiceDictation': 'Voix, dictée et rythme',
  'settings.testVoice': 'Tester la voix',
  'settings.testVoiceOk': 'Voix OK',
  'settings.testVoiceFail': 'Synthèse vocale indisponible',
  'settings.testVoicePhrase': 'AnyChess. La voix fonctionne.',
  'settings.defaultDifficulties': 'Difficultés par défaut',
  'settings.sessionDifficultyHint': 'Ces niveaux sont proposés pour les nouvelles activités. Un choix ponctuel ne change pas vos préférences ni une session en cours.',
  'settings.resetSection': 'Réinitialisation des préférences',
  'settings.backupSection': 'Sauvegardes et restauration',
  'settings.previewSqliteSection': 'Bibliothèque SQLite (Preview)',
  'settings.previewSqliteHint': 'Désactivé. L’activation SQLite attend un GO distinct. Les drapeaux de compilation restent faux.',
  'settings.previewSqliteMigrateOff': 'Migration SQLite désarmée',
  'settings.previewSqliteMigrateArmed': 'Migration SQLite armée — redémarrage requis',
  'settings.previewSqliteArmMigrate': 'Armer la migration SQLite',
  'settings.previewSqliteArmMigrateTitle': 'Armer SQLite sur cette Preview ?',
  'settings.previewSqliteArmMigrateBody': 'Au prochain démarrage, la bibliothèque locale sera migrée vers SQLite. Faites d’abord une sauvegarde personnelle. Aucune publication distante n’est déclenchée.',
  'settings.previewSqliteDisarm': 'Désarmer la migration SQLite',
  'settings.previewSqliteRestart': 'Fermez complètement l’application, puis rouvrez-la pour appliquer ce changement.',
  'backup.title': 'Mes sauvegardes',
  'backup.subtitle': 'Sauvegardes et restauration',
  'backup.statusOk': 'Tes données sont sauvegardées',
  'backup.statusNone': 'Aucune sauvegarde fichier pour l’instant',
  'backup.lastBackup': 'Dernière sauvegarde : {when}',
  'backup.lastBackupNever': 'Crée une sauvegarde pour protéger ton travail.',
  'backup.contentTitle': 'CONTENU DE TA SAUVEGARDE',
  'backup.takeRemoteScoreWarning': 'Les données distantes remplaceront le journal local, y compris les révisions en attente. Une copie du journal local sera gardée sur cet appareil.',
  'backup.scoreFileIncluded': 'Le fichier inclut le journal du score confirmé.',
  'backup.scoreAccountMismatch': 'Cette sauvegarde de score appartient à un autre compte.',
  'backup.scoreBackupTooLarge': 'Le journal du score dépasse la limite de taille de cette sauvegarde.',
  'backup.scoreInventory': '{count} événements de score',
  'backup.scoreRestoreCount': 'Le journal du score sera remplacé par celui du fichier ({count} événements). Une copie du journal actuel sera gardée sur cet appareil.',
  'backup.scoreRestoreKeep': 'Le score actuel sera conservé.',
  'backup.folders': 'Répertoires',
  'backup.libraryFolders': 'Dossiers de bibliothèque',
  'backup.repertoireFolders': 'Dossiers de répertoire',
  'backup.lines': 'Variantes d’ouverture',
  'backup.openingLines': 'Lignes d’ouverture',
  'backup.sheets': 'Fiches pédagogiques',
  'backup.attempts': 'Historique d’entraînement',
  'backup.games': 'Parties personnelles',
  'backup.preferences': 'Préférences',
  'backup.preferencesIncluded': 'Incluses',
  'backup.fileSize': 'Taille du fichier : {size}',
  'backup.create': 'Créer une sauvegarde',
  'backup.restore': 'Restaurer une sauvegarde',
  'backup.creating': 'Création de la sauvegarde…',
  'backup.restoring': 'Restauration en cours…',
  'backup.createSuccess': 'Sauvegarde créée : {filename}',
  'backup.downloadStarted':
    'Téléchargement démarré ({filename}). Ce n’est pas une confirmation d’enregistrement sur le disque.',
  'backup.savedToFolder':
    'Fichier enregistré et relu dans le dossier choisi : {filename}.',
  'backup.sharedFile':
    'Fichier {filename} proposé au partage Android. Ce n’est pas une preuve d’enregistrement dans Drive ou le dossier choisi.',
  'backup.createFailed': 'La sauvegarde n’a pas pu être créée.',
  'backup.metadataWarning': 'Le fichier est prêt, mais l’historique local n’a pas pu être enregistré.',
  'backup.recoverExport': 'Exporter le dernier fichier validé',
  'backup.recoverMissing': 'Aucun fichier de sauvegarde validé n’est disponible pour ce compte.',
  'backup.accountChanged': 'Le compte a changé pendant le transfert. Aucun fichier n’a été remis.',
  'backup.sessionUnknown': 'Le compte actif n’a pas pu être confirmé. Aucun fichier n’a été remis.',
  'backup.restorePreviewTitle': 'Aperçu de la sauvegarde',
  'backup.restoreWarning':
    'La restauration remplace les données locales de ce compte. Les historiques et SRS ne seront pas fusionnés. Continuer ?',
  'backup.restoreConfirm': 'Remplacer mes données',
  'backup.restoreCancel': 'Annuler',
  'backup.restoreSuccess': 'Restauration terminée.',
  'backup.restoreFailed': 'Restauration impossible.',
  'backup.cloudAppliedReopen': 'Copie restaurée. Le rechargement a échoué. Redémarrez AnyChess sans relancer la restauration.',
  'backup.cloudPending': 'Restauration interrompue. Redémarrez AnyChess pour reprendre. Ne désinstallez pas l’application.',
  'backup.restoreFailedVerified':
    'Restauration impossible. La génération précédente a été vérifiée et reste active.',
  'backup.restoreFailedUnconfirmed':
    'Restauration interrompue. L’état des données précédentes n’a pas pu être confirmé.',
  'backup.accountMismatch':
    'Cette sauvegarde appartient à un autre espace compte. Confirme explicitement pour l’appliquer ici.',
  'backup.acceptMismatch': 'Restaurer dans mon espace actuel',
  'backup.privacyNote':
    'Une sauvegarde contient tes répertoires, tes connaissances, tes statistiques et tes préférences. Conserve-la dans un endroit sûr.',
  'backup.notEncrypted':
    'Ce fichier n’est pas chiffré : il contient tes données personnelles en clair.',
  'backup.syncHoldNote':
    'La synchronisation cloud est en pause après restauration (stratégie lot 10).',
  'backup.syncHoldSuspended':
    'Synchronisation suspendue après restauration. Ouvre Mes données pour choisir local, cloud ou reporter.',
  'backup.releaseSyncHold': 'Autoriser à nouveau la sync cloud',
  'backup.releaseSyncHoldBlocked':
    'Impossible de reprendre la sync tant qu’une récupération de sauvegarde n’est pas résolue.',
  'backup.resumeOnMesDonnees': 'Ouvrir Mes données (choix A / B / C)',
  'backup.recoveryTitle': 'Récupération de sauvegarde',
  'backup.recoveryBody':
    'Une restauration a été interrompue. Aucune conservation ni restauration n’est affirmée sans vérification. Réessaie la récupération avant d’utiliser l’application.',
  'backup.recoveryRetry': 'Réessayer la récupération',
  'backup.recoveryBusy': 'Récupération…',
  'backup.invalidFile': 'Fichier de sauvegarde invalide ou incompatible.',
  'backup.progressCollect': 'Collecte des données…',
  'backup.progressEncode': 'Encodage…',
  'backup.progressWrite': 'Écriture du fichier…',
  'backup.progressValidate': 'Validation…',
  'backup.progressSafety': 'Copie de sécurité…',
  'backup.progressApply': 'Application…',
  'backup.progressReload': 'Rechargement…',
  'backup.folderCount': '{count} dossiers',
  'backup.lineCount': '{count} lignes',
  'backup.sheetCount': '{count} fiches',
  'backup.attemptCount': '{count} tentatives',
  'backup.gameCount': '{count} parties',
  'backup.latestCard': 'Dernière sauvegarde',
  'backup.previousCard': 'Sauvegarde précédente',
  'backup.restoreThis': 'Restaurer cette sauvegarde',
  'backup.validityValid': 'Sauvegarde valide',
  'backup.validityInvalid': 'Sauvegarde invalide',
  'backup.dateUnknown': 'Date indisponible',
  'backup.inventoryUnavailable': 'Contenu indisponible',
  'backup.libraryFolderCount': '{count} dossiers de parties',
  'backup.repertoireFolderCount': '{count} dossiers d’ouverture',
  'backup.createSuccessAt': 'Sauvegarde créée le {when}.',
  'backup.restoreSuccessAt': 'Restauration terminée. Sauvegarde du {when}.',
  'backup.cloudTitle': 'Sauvegarde cloud',
  'backup.cloudHint':
    'Copie du compte connecté, propre à cette application. Preview et Dev restent séparés. Ce n’est pas une synchronisation.',
  'backup.cloudCreate': 'Créer une sauvegarde cloud',
  'backup.cloudEmpty': 'Aucune sauvegarde cloud pour ce compte dans cette application',
  'backup.cloudSignIn': 'Connecte-toi pour créer ou restaurer une sauvegarde cloud.',
  'backup.cloudUnavailable': 'La sauvegarde cloud est indisponible pour le moment.',
  'backup.cloudSessionExpired': 'La session a expiré. Reconnecte-toi pour continuer. Les données locales sont conservées.',
  'backup.cloudNetwork': 'Le réseau est indisponible. Les données locales sont conservées.',
  'backup.cloudReconnect': 'Reconnecte-toi pour utiliser la sauvegarde cloud.',
  'backup.cloudCreated': 'Sauvegarde cloud créée et vérifiée.',
  'backup.cloudDeduped': 'Une sauvegarde identique existe déjà.',
  'backup.cloudFailed': 'La sauvegarde cloud n’a pas pu être terminée.',
  'backup.cloudRestore': 'Restaurer cette sauvegarde cloud',
  'backup.cloudRestoreWarning':
    'La restauration remplace les données locales de ce compte. Une copie locale est conservée avant le remplacement. Continuer ?',
  'backup.cloudIntegrity': 'La copie cloud ne correspond pas à son empreinte. Les données locales sont inchangées.',
  'backup.cloudAppNote': 'Seules les sauvegardes de cette application sont proposées.',
  'backup.cloudStep': 'Étape',
  'backup.cloudCode': 'Code',
  'backup.cloudWhen': 'Date et heure',
  'backup.cloudCopy': 'Copier le diagnostic',
  'backup.cloudCopied': 'Diagnostic copié',
  'backup.cloudRetry': 'Réessayer',
  'backup.cloudJournalCopy': 'Copier le diagnostic de la dernière opération',
  'backup.cloudJournalInterrupted': 'Une opération cloud précédente s’est arrêtée avant la fin. Ce journal n’est pas une preuve de crash.',
  'backup.cloudStepConsultation': 'Consultation des sauvegardes',
  'backup.cloudStepPreparation': 'Préparation de l’archive',
  'backup.cloudStepTransfert': 'Transfert',
  'backup.cloudStepValidation': 'Validation distante',
  'backup.cloudStepRestauration': 'Restauration',
  'mesData.title': 'Mes données',
  'mesData.subtitle': 'Synchronisation et sauvegardes',
  'mesData.syncSection': 'Synchronisation',
  'mesData.synced': 'Tout est synchronisé',
  'mesData.scoreSynced': 'Données et score synchronisés',
  'mesData.syncMigration': 'Le service de synchronisation doit être mis à jour',
  'mesData.scoreSyncMigration':
    'Les documents sont synchronisés. Le score cloud attend la migration distante.',
  'mesData.scoreStoreUnavailable':
    'Les documents sont synchronisés. Le journal de score local est indisponible.',
  'mesData.syncUnavailable': 'Service de synchronisation indisponible',
  'mesData.syncSessionExpired': 'Session expirée. Reconnecte-toi pour reprendre.',
  'mesData.syncConflict': 'Conflit de synchronisation. Consulte les diagnostics.',
  'mesData.pending': 'Modifications en attente',
  'mesData.offline': 'Hors ligne — les changements restent sur cet appareil',
  'mesData.syncing': 'Synchronisation en cours…',
  'mesData.error': 'Erreur récupérable — réessaie la synchronisation',
  'mesData.waitingWifi': 'En attente du Wi‑Fi',
  'mesData.hold': 'Synchronisation suspendue après restauration',
  'mesData.lastSync': 'Dernière synchronisation : {when}',
  'mesData.lastSyncNever': 'Aucune synchronisation réussie pour l’instant',
  'mesData.syncNow': 'Synchroniser maintenant',
  'mesData.cloudBackups': 'Sauvegardes cloud',
  'mesData.cloudBackupsHint': 'Copies indépendantes de tes données',
  'mesData.createCloudBackup': 'Créer une sauvegarde maintenant',
  'mesData.cloudBackupEmpty': 'Aucune sauvegarde cloud pour l’instant',
  'mesData.cloudBackupUnavailable':
    'Sauvegardes cloud indisponibles (migration distante non appliquée ou hors ligne).',
  'mesData.cloudBackupMigrationPending':
    'Migration cloud non appliquée. Les sauvegardes privées restent indisponibles.',
  'mesData.cloudBackupAccessDenied':
    'Accès cloud refusé. Vérifie la session ou les droits du compte.',
  'mesData.cloudBackupCreated': 'Sauvegarde cloud créée.',
  'mesData.cloudBackupFailed': 'Impossible de créer la sauvegarde cloud.',
  'mesData.cloudBackupDeduped': 'Une sauvegarde identique existe déjà.',
  'mesData.restoreCloud': 'Restaurer',
  'mesData.localBackupsLink': 'Sauvegardes fichier (appareil)',
  'mesData.prefsSection': 'Préférences',
  'mesData.autoSync': 'Synchronisation automatique',
  'mesData.wifiOnly': 'Synchronisation automatique en Wi‑Fi uniquement',
  'mesData.enabled': 'Activée',
  'mesData.disabled': 'Désactivée',
  'mesData.postRestoreTitle': 'Reprise après restauration',
  'mesData.postRestoreBody':
    'Compare l’état local restauré et le cloud avant de reprendre la synchronisation.',
  'mesData.keepLocal': 'Conserver la version locale (nouvelle référence cloud)',
  'mesData.keepLocalUnavailable':
    'Remplacement cloud atomique indisponible tant que la migration serveur n’est pas appliquée. Utilise « Prendre le cloud » ou reporte.',
  'mesData.takeRemote': 'Récupérer la version cloud (copie de sécurité locale)',
  'mesData.defer': 'Reporter et rester hors ligne',
  'mesData.localSummary': 'Local — {folders} dossiers, {lines} lignes, {attempts} tentatives',
  'mesData.remoteSummary': 'Cloud — {folders} dossiers, {lines} lignes, {attempts} tentatives',
  'mesData.identical': 'Local et cloud sont identiques.',
  'mesData.quotaReached': 'Quota cloud atteint. Libère de l’espace ou reporte.',
  'mesData.conflictsSection': 'Conflits de synchronisation',
  'mesData.conflictsCount': '{count} conflit(s) non résolu(s)',
  'mesData.conflictsEmpty': 'Aucun conflit en attente.',
  'mesData.conflictKeepCurrent': 'Conserver la version actuelle',
  'mesData.conflictKeepAlternate': 'Conserver la version alternative',
  'mesData.conflictKeepBoth': 'Conserver les deux',
  'mesData.conflictConfirm': 'Confirmer ce choix',
  'mesData.conflictShowFull': 'Voir le contenu complet',
  'mesData.conflictHideFull': 'Réduire l’aperçu',
  'mesData.lastAutoBackup': 'Dernière sauvegarde auto : {when}',
  'mesData.lastManualBackup': 'Dernière sauvegarde manuelle : {when}',
  'mesData.backupAutomatic': 'Automatique',
  'mesData.backupManual': 'Manuelle',
  'mesData.showAllBackups': 'Afficher toutes les sauvegardes ({count})',
  'mesData.networkError': 'Erreur réseau. Réessaie plus tard.',
  'community.title': 'Répertoires de la communauté',
  'community.lead': 'Trouvez votre prochain répertoire d’ouvertures.',
  'community.hubHint': 'Explore et télécharge des répertoires partagés.',
  'community.searchPlaceholder': 'Rechercher une ouverture…',
  'community.filterAll': 'Tous',
  'community.filterWhite': 'Blancs',
  'community.filterBlack': 'Noirs',
  'community.filterFrench': 'Français',
  'community.sortPopular': 'Popularité',
  'community.sortNewest': 'Nouveautés',
  'community.sortUpdated': 'Mises à jour',
  'community.myPublications': 'Mes publications',
  'community.byAuthorSide': 'Par {author} · {side}',
  'community.sideWhite': 'Blancs',
  'community.sideBlack': 'Noirs',
  'community.lineCount': '{count} lignes',
  'community.tagComments': 'PGN commentés',
  'community.tagSheets': 'Fiches',
  'community.explore': 'Explorer le répertoire',
  'community.mockNote':
    'Design catalogue à finaliser au lot 12.',
  'community.loadError': 'Impossible de charger le catalogue.',
  'community.empty': 'Aucun répertoire ne correspond à ta recherche.',
  'community.missing': 'Publication introuvable ou retirée.',
  'community.inventory':
    '{lines} lignes · {files} PGN · {sheets} fiches · {downloads} téléchargements · v{version}',
  'community.treePreview': 'Arborescence',
  'community.sheetsPreview': 'Fiches pédagogiques',
  'community.sheetForFolder': 'Fiche ({folderId})',
  'community.download': 'Télécharger une copie personnelle',
  'community.downloadHint':
    'La copie est indépendante, modifiable, et n’écrase jamais ton répertoire. Les lignes restent inactives en révision.',
  'community.downloadSuccess': 'Téléchargement terminé',
  'community.downloadSuccessBody':
    'Une copie personnelle a été créée. Tes stats et connaissances restent inchangées.',
  'community.downloadFailed': 'Téléchargement impossible',
  'community.openLocal': 'Ouvrir la copie',
  'community.signInToDownload': 'Connecte-toi pour télécharger',
  'community.signInRequired': 'Connecte-toi pour gérer tes publications.',
  'community.updatedSinceDownload': 'Mis à jour depuis votre téléchargement',
  'community.updatedSinceDownloadHint':
    'Consulte la nouvelle version puis importe manuellement ce dont tu as besoin. Aucune mise à jour automatique.',
  'community.previewTitle': 'Aperçu PGN',
  'community.previewReadonly': 'Consultation publique en lecture seule.',
  'community.publishTitle': 'Publier mon répertoire',
  'community.updatePublication': 'Mettre à jour la publication',
  'community.publishLead':
    'Seuls les dossiers, PGN et fiches sélectionnés sont partagés.',
  'community.fieldTitle': 'Titre',
  'community.fieldDescription': 'Description',
  'community.fieldAuthor': 'Nom d’auteur public',
  'community.fieldSide': 'Camp',
  'community.fieldLanguage': 'Langue',
  'community.publishPreviewStats':
    'Aperçu exact : {folders} dossiers · {files} PGN · {sheets} fiches · {lines} lignes · commentaires {comments}% · {bytes} octets UTF-8',
  'community.publishExclusions':
    'Exclus : stats, connaissances, activations, parties, préférences, sauvegardes.',
  'community.rightsAttest':
    'Je confirme disposer des droits nécessaires pour partager ce contenu.',
  'community.publishConfirm': 'Publier',
  'community.publishSuccess': 'Publication réussie',
  'community.publishSuccessBody': 'Ton répertoire est visible dans le catalogue.',
  'community.publishFailed': 'Publication impossible',
  'community.viewPublication': 'Voir la fiche',
  'community.mineEmpty': 'Tu n’as pas encore de publication.',
  'community.withdraw': 'Retirer',
  'community.withdrawConfirm':
    'Retirer cette publication du catalogue ? Les copies déjà téléchargées restent chez leurs propriétaires.',
  'community.withdrawn': 'retirée',
  'community.publishAction': 'Publier mon répertoire',
  'community.catalogNotSignedIn': 'Connecte-toi pour parcourir le catalogue communautaire.',
  'community.catalogUnconfigured': 'Cloud non configuré sur cet appareil.',
  'community.catalogMigrationUnavailable': 'Catalogue cloud indisponible (migration non appliquée).',
  'community.catalogOffline': 'Hors ligne — impossible de charger le catalogue.',
  'community.metaUpdated': 'v{version} · maj {date}',
  'community.commentCoverage': 'commentaires ~{pct}%',
  'community.selectItems': 'Éléments à récupérer',
  'community.selectItemsHint': 'Les fichiers déjà présents chez toi ne sont jamais écrasés : une copie supplémentaire est créée.',
  'community.diffNew': 'Nouveau',
  'community.diffModified': 'Modifié par l’auteur',
  'community.diffUnchanged': 'Déjà téléchargé',
  'community.diffRemoved': 'Retiré de la publication',
  'community.removedItemsNote': '{count} élément(s) retirés côté auteur — tes copies locales sont conservées.',
  'community.downloadSelected': 'Télécharger la sélection',
  'community.downloadSuccessPendingCount': 'Copie créée. Le compteur de téléchargements sera confirmé dès que le réseau le permettra.',
  'community.reportTitle': 'Signaler cette publication',
  'community.reportConfirm': 'Envoyer ce signalement aux modérateurs ?',
  'community.reportReasonPlaceholder': 'Motif (spam, droits, contenu inapproprié…)',
  'community.reportSubmit': 'Envoyer le signalement',
  'community.reportSent': 'Signalement envoyé',
  'community.reportSentBody': 'Merci. L’équipe examinera cette publication.',
  'community.reportFailed': 'Signalement impossible',
  'settings.levelDecrease': 'Diminuer le niveau',
  'settings.levelIncrease': 'Augmenter le niveau',
  'settings.title': 'Paramètres',
  'settings.dictationPace': "Rythme d'énonciation des coups",
  'settings.dictationPaceHint':
    "Le rythme d'énonciation peut être modifié dans Paramètres.",
  'settings.dictationPaceDesc':
    "Définit le temps d'attente entre deux coups annoncés.",
  'settings.paceSlow': 'Lent — 5 s',
  'settings.paceQuiteSlow': 'Assez lent — 4 s',
  'settings.paceMedium': 'Moyen — 3 s',
  'settings.paceQuiteFast': 'Assez rapide — 2 s',
  'settings.paceFast': 'Rapide — 1 s',
  'modes.classic.title': 'Partie classique',
  'modes.classic.description':
    'Joue aux échecs sur l’échiquier ou à la voix.',
  'modes.openings.title': 'Répertoire d’ouvertures',
  'modes.openings.description':
    'Travaille ton répertoire d’ouvertures et entraîne-toi à le rejouer.',
  'modes.blind.title': 'Mémorisation',
  'modes.blind.description':
    'Retiens des suites de coups en les écoutant ou en les regardant.',
  'modes.puzzles.title': 'Entraînement tactique',
  'modes.puzzles.description': 'Résous des problèmes et entraîne tes finales.',
  'modes.visualisation.title': 'Vision de l’échiquier',
  'modes.visualisation.description':
    'Suis les coups mentalement et repère-les sur l’échiquier.',
  'modes.quiz-ouverture.title': 'Culture générale',
  'modes.quiz-ouverture.description':
    'Reconnais les ouvertures et teste tes connaissances.',
  'modes.parties.title': 'Analyses de parties',
  'modes.parties.description':
    'Classe tes parties, rejoue-les et analyse les positions qui t’intéressent.',
  'parties.title': 'Analyses de parties',
  'parties.subtitle':
    'Classe tes parties, rejoue-les et analyse les positions qui t’intéressent.',
  'parties.importPgn': 'Importer un PGN / FEN',
  'parties.importPgnFen': 'Importer un PGN / FEN',
  'parties.startFromInitial': 'Analyse depuis la position de départ',
  'parties.createFolderFab': 'Dossier',
  'parties.createFolderA11y': 'Créer un dossier',
  'parties.unfiledFolder': 'À classer',
  'parties.systemFolder': 'Dossier système',
  'parties.importFilePgn': 'Importer un fichier PGN',
  'parties.importFileTab': 'Fichier',
  'parties.pastePgn': 'Coller un PGN',
  'parties.pastePgnPlaceholder': 'Colle un PGN ici…',
  'parties.importInProgress': 'Import déjà en cours',
  'parties.importFailedStep': 'Échec à l’étape : {step}',
  'parties.duplicateExistsTitle': 'Partie déjà importée',
  'parties.duplicateExistsBody':
    'Cette partie est déjà dans ta bibliothèque. Tu peux l’ouvrir directement.',
  'parties.importDiagnosticTitle': 'Diagnostic d’importation (Preview)',
  'parties.importDiagnosticCopy': 'Copier le rapport',
  'parties.importDiagnosticCopied': 'Rapport copié',
  'parties.pasteFen': 'Coller un FEN',
  'parties.pasteFenPlaceholder': 'Colle une position FEN ici…',
  'parties.pgnInvalid': 'PGN invalide ou incomplet.',
  'parties.fenInvalid': 'FEN invalide. Vérifie la position saisie.',
  'parties.saveAnalysis': 'Sauvegarder',
  'parties.savedToUnfiled': 'Enregistrée dans « À classer ».',
  'parties.savedNamedToUnfiled': '« {name} » enregistrée dans « À classer ».',
  'parties.saveNameTitle': 'Nommer la partie',
  'parties.saveNameHint': 'Choisis un nom avant l’enregistrement. Sans nom utilisable, la bibliothèque affiche « ? – ? ».',
  'parties.alreadySaved': 'Cette analyse est déjà enregistrée.',
  'parties.savedChanges': 'Modifications de « {name} » enregistrées.',
  'parties.saveConflict': 'Cette partie a été modifiée ailleurs. Vos modifications ne l’ont pas remplacée.',
  'parties.editComment': 'Modifier le commentaire',
  'parties.addComment': 'Ajouter un commentaire',
  'parties.deleteComment': 'Supprimer le commentaire',
  'parties.commentPlaceholder': 'Commentaire sur ce coup',
  'parties.importTitle': 'Importer mes parties',
  'parties.importLibraryNotice':
    'Les parties importées rejoignent ta bibliothèque de parties — jamais le répertoire d’ouvertures.',
  'parties.fenNotForLibrary': 'Une FEN seule s’ouvre dans l’analyseur, pas dans la bibliothèque.',
  'parties.libraryImportResult':
    '{{imported}} importée(s) · {{duplicates}} doublon(s) · {{invalid}} invalide(s)',
  'parties.platformSection': 'Récupérer mes parties',
  'parties.platformChessCom': 'Chess.com',
  'parties.platformChessComBody': 'Récupérer mes parties publiques récentes',
  'parties.platformLichess': 'Lichess',
  'parties.platformLichessBody': 'Récupérer mes parties publiques récentes',
  'parties.platformOpen': 'Ouvrir',
  'parties.platformOpenFailed': 'Impossible d’ouvrir le lien.',
  'parties.platformLichessApiNote':
    'API publique Lichess (PGN, sans OAuth) — import ponctuel ; pas de sync auto.',
  'parties.platformChessComApiNote':
    'API publique Chess.com (archives mensuelles JSON+PGN) — import ponctuel ; pas de sync auto.',
  'parties.lichessFetchTitle': 'Lichess — import public ponctuel',
  'parties.lichessFetchHint':
    'Récupère des parties publiques récentes (API officielle, sans compte lié). Pas de synchronisation automatique.',
  'parties.lichessUsernamePlaceholder': 'Pseudo Lichess public',
  'parties.lichessFetchAction': 'Importer depuis Lichess',
  'parties.lichessFetch.network': 'Connexion Internet indisponible ou erreur réseau.',
  'parties.lichessFetch.not-found': 'Pseudo introuvable sur Lichess.',
  'parties.lichessFetch.rate-limit': 'Limitation temporaire de l’API — réessaie plus tard.',
  'parties.lichessFetch.unsupported': 'Non supporté.',
  'parties.lichessFetch.invalid-username': 'Pseudo invalide.',
  'parties.lichessFetch.no-games': 'Aucune partie publique disponible.',
  'parties.lichessFetch.parse': 'Erreur de lecture du PGN récupéré.',
  'parties.lichessFetch.server': 'Erreur serveur Lichess — réessaie plus tard.',
  'parties.lichessFetch.cancelled': 'Récupération annulée.',
  'parties.chesscomFetch.network': 'Connexion Internet indisponible ou erreur réseau.',
  'parties.chesscomFetch.not-found': 'Pseudo introuvable sur Chess.com.',
  'parties.chesscomFetch.rate-limit': 'Limitation temporaire de l’API — réessaie plus tard.',
  'parties.chesscomFetch.unsupported': 'Non supporté.',
  'parties.chesscomFetch.invalid-username': 'Pseudo invalide.',
  'parties.chesscomFetch.no-games': 'Aucune partie publique disponible.',
  'parties.chesscomFetch.parse': 'Erreur de lecture du PGN récupéré.',
  'parties.chesscomFetch.server': 'Erreur serveur Chess.com — réessaie plus tard.',
  'parties.chesscomFetch.cancelled': 'Récupération annulée.',
  'parties.platformUsernamePlaceholder': 'Pseudo public',
  'parties.platformFetchAction': 'Récupérer mes parties',
  'parties.platformRetry': 'Réessayer',
  'parties.platformSelectTitle': '{{count}} parties récupérées',
  'parties.platformSelectNew': 'Toutes les nouvelles',
  'parties.platformAlreadyImported': 'Déjà importée',
  'parties.platformOpenAnalysis': 'Analyser la partie importée',
  'parties.platformCompareRepertoire': 'Comparer avec mon répertoire',
  'parties.platformFetch.cancelled': 'Récupération annulée.',
  'parties.platformFetch.no-new': 'Aucune nouvelle partie à importer.',
  'parties.platformFetch.partial':
    'Résultats partiels — certaines archives n’étaient pas disponibles.',
  'parties.openLibrary': 'Voir dans ma bibliothèque',
  'parties.repertoireAnalysisTitle': 'Analyse du répertoire',
  'parties.repertoireStudiedSide': 'Camp étudié',
  'parties.repertoireChooseSide': 'Quel camp as-tu joué ?',
  'parties.repertoireChooseSideBody':
    'Choisis ton camp pour comparer la partie à ton répertoire — jamais celui de l’adversaire.',
  'parties.repertoireSummary': 'Résumé',
  'parties.repertoireCorrespondence': 'Correspondance avec ton répertoire',
  'parties.repertoireTimeline': 'Déroulement de l’ouverture',
  'parties.repertoireDivergence': 'À retenir de cette partie',
  'parties.repertoireActions': 'Actions',
  'parties.repertoireConformingMoves': 'Coups personnels conformes',
  'parties.repertoireFirstExit': 'Premier coup hors répertoire',
  'parties.repertoireExitPersonal': 'Sortie personnelle',
  'parties.repertoireExitOpponent': 'Sortie adverse',
  'parties.repertoireExitEnd': 'Fin de préparation',
  'parties.repertoireExitNone': 'Toujours dans la préparation',
  'parties.repertoirePrepared': 'Dans cette position, ton répertoire prévoyait :',
  'parties.repertoireConsultCourse':
    'Consulte ton cours pour comparer la continuation préparée et celle que tu as jouée.',
  'parties.repertoireRetrain': 'Retravailler cette variante',
  'parties.repertoireSeePgn': 'Voir mon PGN',
  'parties.repertoireAnalyze': 'Analyser la position',
  'parties.repertoireOpenTree': 'Voir dans l’arbre',
  'parties.repertoireFolderSheet': 'Voir le cours',
  'parties.repertoirePresent': 'Présent dans ton répertoire',
  'parties.repertoireAlternate': 'Variante alternative reconnue',
  'parties.repertoireYouLeft': 'Tu es sorti de ta préparation',
  'parties.repertoireOpponentLeft': 'Sortie provoquée par l’adversaire',
  'parties.repertoireEndPrep': 'Fin de préparation',
  'parties.repertoireTranspose': 'Transposition / retour connu',
  'parties.repertoireOutOfBook': 'Hors préparation',
  'parties.repertoireConformity': 'Taux de conformité',
  'parties.repertoireConformityUndefined': 'Pas assez de coups personnels en préparation pour un taux.',
  'parties.repertoireConformityExplained':
    'Coups personnels conformes / (conformes + sorties personnelles). Fin de préparation et sortie adverse n’entrent pas au dénominateur.',
  'parties.repertoirePlayed': 'Coup joué :',
  'parties.repertoireNotBad':
    'Ce coup n’est pas présent dans ton répertoire. Cela ne signifie pas qu’il est mauvais.',
  'parties.repertoireRetrainFromStart': 'Depuis le début de la ligne',
  'parties.repertoireOpenCourse': 'Voir le cours',
  'parties.repertoireUncovered': 'Non couvert par ton répertoire',
  'parties.repertoireEmpty': 'Aucun répertoire pour ce camp.',
  'parties.repertoireInvalidFen': 'FEN initiale invalide — analyse impossible.',
  'parties.repertoirePickVariant': 'Variante à retravailler',
  'parties.gameMissing': 'Partie introuvable dans la bibliothèque.',
  'parties.emptyFolder': 'Aucune analyse dans ce dossier.',
  'parties.moveGame': 'Déplacer vers un dossier',
  'parties.folderLocked': 'Dossier système — non supprimable',
  'parties.anyliseurProfileFastDesc':
    'Analyse quasi immédiate pour naviguer rapidement dans la partie.',
  'parties.anyliseurProfileNormalDesc':
    'Analyse plus précise, avec un temps d’attente modéré.',
  'parties.anyliseurProfileDeepDesc':
    'Analyse approfondie, plus lente.',
  'parties.anyliseurProfileMetric': '~{{ms}} ms · profondeur {{depth}}',
  'parties.empty':
    'Aucune analyse enregistrée. Importe un PGN ou lance une analyse depuis la position de départ, puis sauvegarde.',
  'parties.noMeta': 'Métadonnées indisponibles',
  'parties.moveCount': '{{count}} demi-coups',
  'parties.importOk': '{{count}} partie(s) importée(s)',
  'parties.importProgress': 'Import {{done}} / {{total}}',
  'parties.importRenameOffer':
    'Fichier « {{file}} » importé.\nRenommer ?',
  'parties.multiSelectTitle': 'Sélectionne jusqu’à 10 fichiers PGN à importer.',
  'parties.multiSelectCount': '{{selected}} / {{max}} sélectionnées',
  'parties.gameSelectTitle': 'Sélectionne jusqu’à {{count}} parties à importer.',
  'parties.gameSelectFound': '{{count}} parties trouvées',
  'parties.gameSelectSearch': 'Rechercher (joueur, événement, date…)',
  'parties.gameSelectMax': 'Maximum {{count}} parties par import.',
  'parties.gameSelectEmpty': 'Aucune partie ne correspond.',
  'parties.gameSelectIndexed': 'Indexé {{count}} parties en {{ms}} ms',
  'parties.importSelectedCount': 'Importer {{count}} parties',
  'parties.newFolder': 'Nouveau dossier',
  'parties.folderDeleteTitle': 'Supprimer le dossier ?',
  'parties.folderDeleteConfirm':
    'Ce dossier contient {{games}} partie(s) et {{folders}} sous-dossier(s).',
  'parties.folderDeleteAll': 'Supprimer le dossier et son contenu',
  'parties.importDuplicates': '{{count}} déjà présente(s)',
  'parties.importSkipped': '{{count}} ignorée(s)',
  'parties.importNone': 'Aucune nouvelle partie importée',
  'parties.importFailed': 'Échec de l’import PGN',
  'parties.deleteTitle': 'Supprimer la partie ?',
  'parties.deleteConfirm': 'Supprimer',
  'parties.voiceCommands': 'Commandes vocales',
  'parties.nameRequired': 'Le nom ne peut pas être vide.',
  'parties.importCancelled': 'Import annulé',
  'parties.importAction': 'Importer',
  'parties.gameNamePlaceholder': 'Ex. Morphy – Duke of Brunswick',
  'parties.gameName': 'Nom de la partie',
  'parties.deleteConfirmMessage': 'Supprimer cette partie ?',
  'parties.reader': 'Lecteur de Parties',
  'parties.play': 'Lecture',
  'parties.pause': 'Pause',
  'parties.prev': 'Précédent',
  'parties.next': 'Suivant',
  'parties.start': 'Début',
  'parties.end': 'Fin',
  'parties.repeat': 'Répéter le dernier coup',
  'parties.hideMoves': 'Masquer la notation',
  'parties.showMoves': 'Afficher la notation',
  'parties.interval': 'Intervalle',
  'parties.progress': '{{label}} · {{ply}} / {{total}}',
  'parties.endOfGame': 'Fin de la partie · {{result}}',
  'parties.backToLibrary': 'Retour à la bibliothèque',
  'parties.notFound': 'Partie introuvable',
  'parties.loading': 'Chargement…',
  'parties.flipBoard': 'Retourner l’échiquier',
  'parties.anyliseurTabGame': 'Partie',
  'parties.anyliseurTabAnalysis': 'Analyse',
  'parties.anyliseurProfileFast': 'Rapide',
  'parties.anyliseurProfileNormal': 'Moyenne',
  'parties.anyliseurProfileDeep': 'Forte',
  'parties.anyliseurExport': 'Export',
  'parties.anyliseurExportDone': 'PGN enrichi copié.',
  'parties.anyliseurExportFail': 'Impossible de copier le PGN.',
  'parties.anyliseurOpenReader': 'Lecteur',
  'parties.anyliseurArrowsOn': 'Flèche on',
  'parties.anyliseurArrowsOff': 'Flèche off',
  'parties.anyliseurUnavailable': "Le moteur d'analyse n'est pas disponible.",
  'parties.anyliseurRetry': 'Réessayer',
  'parties.anyliseurInitializing': 'Initialisation du moteur…',
  'parties.anyliseurAnalyzing': 'Analyse en cours…',
  'parties.anyliseurReady': 'Moteur prêt',
  'parties.anyliseurProgress': 'Analyse {{done}} / {{total}}',
  'parties.anyliseurProgressMain': 'Analyse ligne principale {{done}} / {{total}}',
  'parties.anyliseurProgressVariants': 'Analyse variantes {{done}} / {{total}}',
  'parties.anyliseurPlayed': 'Joué',
  'parties.anyliseurBest': 'Meilleur',
  'parties.anyliseurBefore': 'Avant',
  'parties.anyliseurAfter': 'Après',
  'parties.anyliseurBestMoves': 'Meilleurs coups',
  'parties.anyliseurWaiting': 'En attente de lignes…',
  'parties.anyliseurMore': 'Plus de détails',
  'parties.anyliseurLess': 'Moins',
  'parties.anyliseurCurve': "Courbe d'évaluation",
  'parties.anyliseurPossibilities': 'Possibilités à ce moment-là',
  'parties.anyliseurLiveMoves': 'Coups dans cette position',
  'parties.anyliseurPerspective': 'Du point de vue des Blancs',
  'parties.anyliseurEvalMissing': 'Indisponible',
  'parties.anyliseurEvalIncomplete': 'Analyse incomplète',
  'parties.anyliseurTerminal': 'Position terminale',
  'parties.anyliseurBestPreview': 'Aperçu : position avant {{move}}',
  'parties.anyliseurScaleCapped': 'Échelle plafonnée',
  'parties.anyliseurBestUnavailable': 'Meilleur coup indisponible',
  'parties.anyliseurSelectMove': 'Sélectionne un coup pour voir son diagnostic.',
  'parties.anyliseurAnalyzed': 'Analysée',
  'parties.anyliseurReanalyze': 'Ré-analyser',
  'parties.anyliseurExportIncludeEvals': 'Inclure les évaluations',
  'parties.anyliseurExportCopyPgn': 'Copier le PGN',
  'parties.anyliseurExportDownloadPgn': 'Télécharger le PGN',
  'parties.anyliseurExportCopyFen': 'Copier la FEN',
  'parties.anyliseurExportDownloadFen': 'Télécharger la FEN',
  'parties.anyliseurImportFile': 'Importer un fichier PGN',
  'parties.anyliseurImportPaste': 'Coller un PGN ou une FEN',
  'parties.anyliseurImportLibrary': 'Choisir dans la bibliothèque',
  'parties.anyliseurImportInvalid': 'Import invalide — la partie actuelle est conservée.',
  'parties.anyliseurMultiGameChoice': 'Plusieurs parties détectées — choisissez-en une.',
  'parties.anyliseurFenLoaded': 'Position FEN chargée.',
  'parties.anyliseurA11yFlip': 'Retourner l’échiquier',
  'parties.anyliseurA11yFlipHint': 'Inverse la vue des camps blanc et noir',
  'parties.anyliseurA11yArrowsHint': 'Affiche ou masque la flèche du meilleur coup',
  'parties.anyliseurA11yProfile': 'Profil d’analyse',
  'parties.anyliseurA11yProfileHint': 'Choisir le temps de calcul du moteur',
  'parties.anyliseurA11yImport': 'Importer un PGN',
  'parties.anyliseurA11yImportHint': 'Charger une nouvelle partie depuis un PGN',
  'parties.anyliseurA11yExportHint': 'Copier le PGN enrichi dans le presse-papiers',
  'parties.anyliseurA11yOpenReaderHint': 'Ouvrir la même position dans le Lecteur',
  'parties.anyliseurA11yReturn': 'Revenir à l’origine d’exploration',
  'parties.anyliseurA11yReturnHint': 'Retourne au point avant les coups d’exploration',
  'parties.anyliseurProfileTitle': 'Profil d’analyse',
  'parties.anyliseurProfileHint':
    'Ces modes règlent le temps de recherche et la profondeur maximale du moteur, pas la difficulté.',
  'parties.anyliseurProfileClose': 'Fermer le profil d’analyse',
  'parties.analyzer': 'AnyLyseur',
  'parties.analyzerSubtitle': 'Analyse de partie et de position',
  'parties.analyzerEmpty': 'Colle un PGN pour démarrer AnyLyseur.',
  'parties.analyzerPaste': 'Colle un PGN ici…',
  'parties.analyzerLoad': 'Charger',
  'parties.parseError': 'Impossible de lire cette partie.',
  'parties.parseErrorHint': 'Vérifie le PGN (coups, en-têtes) puis réessaie.',
  'parties.openAnalyzer': 'Ouvrir AnyLyseur',
  'parties.openWorkspace': 'Analyse depuis la position de départ',
  'parties.workspace': 'Analyse de partie',
  'parties.workspaceSubtitle': 'Partie et analyse — un seul état',
  'game.movesPlayed': 'Coups joués',
  'game.exportPgn': 'Exporter en PGN',
  'game.export': 'Exporter',
  'game.yourTurn': 'À toi de jouer.',
  'game.timeoutWinWhite': 'Temps écoulé — les Blancs gagnent.',
  'game.timeoutWinBlack': 'Temps écoulé — les Noirs gagnent.',
  'game.timeoutDraw': 'Temps écoulé — partie nulle (matériel insuffisant).',
  'classic.timeControlSection': 'Cadence de jeu',
  'classic.time.unlimited': 'Libre',
  'classic.time.bullet': 'Bullet',
  'classic.time.blitz': 'Blitz',
  'classic.time.rapid': 'Rapide',
  'classic.timeUnlimitedDetail': 'Sans limite de temps',
  'classic.timeBulletDetail': '1 min + 1 s / coup',
  'classic.timeBlitzDetail': '3 min + 2 s / coup',
  'classic.timeRapidDetail': '10 min + 2 s / coup',
  'classic.assistanceSection': 'Assistance de jeu',
  'classic.liveAnalysis': 'Analyse en direct',
  'classic.liveAnalysisHint': 'Barre d’évaluation pendant la partie',
  'classic.bestMoveArrow': 'Flèche du meilleur coup',
  'classic.bestMoveArrowHint': 'Conseil orange à ton tour seulement',
  'classic.assistOn': 'Oui',
  'classic.assistOff': 'Non',
  'classic.you': 'Toi',
  'classic.opponent': 'Ordinateur',
  'game.opponentThinking': "L'adversaire réfléchit…",
  'game.opponentPreparing': "L'adversaire prépare son coup…",
  'game.opponentFailed': "Le moteur n'a pas pu jouer ce coup.",
  'game.opponentRetry': 'Réessayer',
  'game.unrecognized': 'Coup non reconnu. Répète.',
  'game.ambiguous': 'Coup ambigu. Précise la case de départ.',
  'game.illegal': 'Coup illégal. Répète.',
  'game.heard': 'Entendu : {{text}}',
  'game.configure': 'Configure la partie',
  'game.composeOrDictate': 'Compose ou dicte le coup',
  'game.startsHere': 'La partie commence ici',
  'game.check': 'Échec.',
  'game.checkmate': 'Échec et mat. Partie terminée.',
  'game.stalemate': 'Pat. Partie nulle.',
  'game.draw': 'Partie nulle.',
  'game.drawRepetition': 'Partie nulle par répétition.',
  'game.drawMaterial': 'Partie nulle, matériel insuffisant.',
  'game.gameOver': 'Partie terminée.',
  'game.undoToStartStatus': 'À toi de jouer.',
  'game.undoToStartSpeak': 'Coup annulé. Début de la partie.',
  'game.undoOpponentSpeak':
    "Coup annulé. Dernier coup de l'adversaire : {{move}}",
  'game.sideToMoveWhite': 'Trait aux Blancs',
  'game.sideToMoveBlack': 'Trait aux Noirs',
  'game.perspectiveWhite': 'Vision côté Blancs',
  'game.perspectiveBlack': 'Vision côté Noirs',
  'game.playAsWhite': 'Je joue Blancs',
  'game.playAsBlack': 'Je joue Noirs',
  'game.emptyHistory': 'Aucun coup joué pour le moment.',
  'game.promotion': 'Promotion',
  'keypad.showClassic': 'Mode classique / manuel',
  'keypad.a11y': 'Clavier coups d’échecs',
  'keypad.clear': 'Eff',
  'keypad.show': 'Afficher le clavier coups d’échecs',
  'keypad.hide': 'Masquer le clavier coups d’échecs',
  'keypad.systemOn': 'Revenir au clavier coups d’échecs',
  'keypad.systemOff': 'Utiliser le clavier système',
  'a11y.back': 'Retour',
  'a11y.voiceMute': 'Couper la voix',
  'a11y.voiceUnmute': 'Activer la voix',
  'a11y.boardHide': 'Masquer l’échiquier',
  'a11y.boardShow': 'Afficher l’échiquier',
  'a11y.coordsHide': 'Masquer les coordonnées',
  'a11y.coordsShow': 'Afficher les coordonnées',
  'a11y.boardHidden': 'Échiquier masqué',
  'a11y.validateMove': 'Valider le coup',
  'a11y.randomCamp': 'Camp aléatoire',
  'a11y.moveRecognized': 'Coup reconnu',
  'a11y.listening': 'Écoute…',
  'a11y.speak': 'Parler',
  'a11y.fullMoves': 'Coups complets',
  'a11y.speed': 'Vitesse',
  'a11y.voiceSpeed': 'Vitesse de la voix',
  'a11y.pgnEnable': 'Activer ce PGN',
  'a11y.pgnDisable': 'Désactiver ce PGN',
  'a11y.questionCorrect': 'Question correcte',
  'a11y.questionIncorrect': 'Question incorrecte',
  'a11y.illustration': 'Illustration',
  'a11y.errorDetails': 'Voir les détails de l’erreur',
  'a11y.closeErrorDetails': 'Fermer les détails de l’erreur',
  'errors.generic': 'Une erreur est survenue',
  'errors.tryAgain': 'Réessayer',
  'errors.notFoundTitle': 'Oups !',
  'errors.notFoundBody': 'Cet écran n’existe pas.',
  'errors.goHome': 'Retour à l’accueil',
  'errors.noPgn': 'Aucun PGN importé',
  'errors.noRecords': 'Aucun record pour le moment',
  'errors.repertoireLoad': 'Impossible de charger le répertoire',
  'errors.invalidMove': 'Coup invalide',
  'errors.noPuzzle': 'Aucun problème disponible',
  'errors.micDenied': 'Permission micro refusée',
  'errors.voiceUnavailable': 'Reconnaissance vocale indisponible',
  'errors.folderNotFound': 'Dossier introuvable.',
  'errors.folderEmptyName': 'Le nom du dossier ne peut pas être vide.',
  'errors.folderExists': 'Un dossier nommé « {{name}} » existe déjà à cet emplacement.',
  'errors.folderNotEmpty':
    'Ce dossier contient encore des éléments. Confirmez leur conservation avant de le supprimer.',
  'errors.folderCycle':
    'Impossible de déplacer un dossier dans lui-même ou dans un de ses sous-dossiers.',
  'errors.pgnEmpty': 'Le contenu PGN est vide.',
  'errors.pgnNotFound': 'Fichier PGN introuvable.',
  'errors.filePgnNotFound': 'Fichier PGN introuvable.',
  'errors.systemFolderProtected': 'Ce dossier système ne peut pas être modifié.',
  'openings.title': 'Répertoire d’ouvertures',
  'openings.repertoires': 'Répertoires PGN',
  'openings.new': 'Nouveau',
  'openings.deleteFolderTitle': 'Supprimer le dossier',
  'openings.deleteFolderBody':
    'Supprimer « {{name}} » et tous les PGN qu’il contient ?',
  'openings.deleteEmptyFolderBody': 'Supprimer le dossier vide « {{name}} » ?',
  'openings.deleteFolderKeepBody':
    '« {{name}} » contient des dossiers ou des études. Ils seront déplacés dans « {{parent}} ». Aucune étude ne sera supprimée.',
  'openings.deleteFolderKeepRootBody':
    '« {{name}} » est à la racine. Ses sous-dossiers resteront dans la même couleur, et ses études iront dans À classer. Aucune étude ne sera supprimée.',
  'openings.keepContents': 'Conserver le contenu',
  'openings.createSubfolder': 'Nouveau sous-dossier',
  'openings.moveFolder': 'Déplacer le dossier',
  'openings.moveToTitle': 'Déplacer vers…',
  'openings.moveToRootWhite': 'Racine — Blancs',
  'openings.moveToRootBlack': 'Racine — Noirs',
  'openings.selectStudies': 'Sélectionner',
  'openings.cancelSelection': 'Annuler la sélection',
  'openings.moveSelection': 'Déplacer ({{count}})',
  'openings.selectAll': 'Tout sélectionner',
  'openings.selectedCount': '{{count}} élément(s) sélectionné(s)',
  'openings.treeContents': '{{folders}} dossier(s) · {{files}} étude(s)',
  'openings.subtreeLines': '{{count}} ligne(s)',
  'openings.sortMenu': 'Trier',
  'openings.sortMenuHint':
    'Le tri automatique n’efface pas le classement manuel enregistré.',
  'openings.sortManual': 'Classement manuel',
  'openings.sortNameAsc': 'Nom A → Z',
  'openings.sortNameDesc': 'Nom Z → A',
  'openings.sortCreatedAsc': 'Date de création ↑',
  'openings.sortCreatedDesc': 'Date de création ↓',
  'openings.sortUpdatedAsc': 'Date de modification ↑',
  'openings.sortUpdatedDesc': 'Date de modification ↓',
  'openings.reorderUp': 'Monter',
  'openings.reorderDown': 'Descendre',
  'openings.dragHandle': 'Poignée de classement — faites glisser pour réordonner',
  'openings.breadcrumbRoot': 'Racine du répertoire',
  'openings.learnSubtreeHint': 'Les études des sous-dossiers sont incluses.',
  'openings.accountRequiredTitle': 'Tes études sont liées à ton compte',
  'openings.accountRequiredBody':
    'Une installation neuve ne contient aucune étude personnelle. Connecte-toi ou crée un compte pour importer, modifier et retrouver tes PGN. Le mode invité reste vide.',
  'openings.expandFolder': 'Déplier {{name}}',
  'openings.collapseFolder': 'Replier {{name}}',
  'openings.deleteFileTitle': 'Supprimer le fichier',
  'openings.deleteFileBody': 'Supprimer « {{name}} » ?',
  'openings.import': 'Importer',
  'openings.importDestination': 'Dossier de destination',
  'openings.replace': 'Remplacer',
  'openings.exercises': 'Exercices',
  'openings.playVsRepertoire': 'Jouer contre le répertoire',
  'openings.continueLine': 'Récite la ligne',
  'openings.folderMissing': 'Dossier introuvable',
  'openings.repertoire': 'Répertoire',
  'openings.theory': 'Théorie',
  'openings.stockfish': 'Stockfish',
  'openings.viewTheoryLine': 'Voir la ligne théorique',
  'openings.theoryDeviation':
    'Vous êtes sorti de la théorie avec {{move}}.',
  'openings.theoryComplete': 'Ligne théorique complète.',
  'openings.leftTheory': 'Vous êtes sorti de la théorie.',
  'openings.endOfTheoreticalLine': 'Fin de cette ligne théorique',
  'openings.restartLine': 'Recommencer la même ligne',
  'openings.nextLine': 'Ligne suivante',
  'openings.continueVsStockfish': 'Continuer vs Stockfish · {{level}}',
  'openings.moreActions': 'Autres actions',
  'openings.wrongMoveShort': '{{move}} sort de la ligne',
  'openings.moveHistoryPlayer': 'Tes coups',
  'openings.moveHistoryOpponent': 'Réponses',
  'openings.commentExpand': 'Lire la suite',
  'openings.commentCollapse': 'Réduire',
  'openings.positionView': 'Voir la position',
  'openings.undoThinkAgain': 'Annuler mon dernier coup et réfléchir',
  'openings.showExpectedMove': 'Voir le coup attendu',
  'openings.showFullLine': 'Voir la ligne complète',
  'openings.assistHint': 'Indice',
  'openings.assistRevealMove': 'Révéler le coup',
  'openings.assistRevealLine': 'Révéler toute la ligne',
  'openings.assistHintTitle': 'Indice',
  'openings.assistRevealMoveTitle': 'Coup attendu',
  'openings.assistRevealLineTitle': 'Continuation complète',
  'openings.assistHintStatus': 'Indice : {{cue}}',
  'openings.assistPreciseHint': 'Indice précis',
  'openings.assistPreciseHintStatus': '{{piece}} vers {{square}}',
  'openings.assistPieceKing': 'Tu dois jouer le roi.',
  'openings.assistPieceQueen': 'Tu dois jouer la dame.',
  'openings.assistPieceRook': 'Tu dois jouer une tour.',
  'openings.assistPieceBishop': 'Tu dois jouer un fou.',
  'openings.assistPieceKnight': 'Tu dois jouer un cavalier.',
  'openings.assistPiecePawn': 'Tu dois jouer un pion.',
  'openings.assistPieceNameKing': 'Roi',
  'openings.assistPieceNameQueen': 'Dame',
  'openings.assistPieceNameRook': 'Tour',
  'openings.assistPieceNameBishop': 'Fou',
  'openings.assistPieceNameKnight': 'Cavalier',
  'openings.assistPieceNamePawn': 'Pion',
  'openings.variantSwitchAccepted': 'Coup présent dans ton répertoire. Continuation : {{name}}.',
  'openings.variantOffReviewProgramme': 'Variante hors programme de révision : {{name}}. Poursuite en apprentissage.',
  'openings.variantLeftTargetedScope': 'Continuation hors du périmètre ciblé : {{name}}.',
  'openings.trainTitle': 'Mon entraînement',
  'openings.hubTrainHint': 'Programme du jour, raisons et prochaines échéances.',
  'openings.trainLead': 'Travaille les bonnes lignes au bon moment.',
  'openings.trainProgrammeTitle': 'Programme du jour',
  'openings.trainExclusiveHint': 'Compteurs exclusifs — ne les additionnez pas aux indicateurs qui se chevauchent.',
  'openings.trainCounter.toReview': 'À réviser',
  'openings.trainCounter.toConsolidate': 'À consolider',
  'openings.trainCounter.frequentErrors': 'Erreurs fréquentes',
  'openings.trainCounter.toLearnActivated': 'À apprendre',
  'openings.trainStartCta': 'Commencer la révision intelligente',
  'openings.trainBeginPlay': 'Commencer — Jouer',
  'openings.trainBeginRecite': 'Commencer — Réciter',
  'openings.trainStartPlay': 'Jouer',
  'openings.trainStartRecite': 'Réciter',
  'openings.trainModePlay': 'Jouer',
  'openings.trainModeRecite': 'Réciter',
  'openings.lot12dCompare': 'Comparer',
  'openings.lot12dExact': 'Doublon exact',
  'openings.lot12dSimilar': 'PGN similaires',
  'openings.lot12dPosition': 'Position initiale',
  'openings.lot12dMoves': 'Suite de coups',
  'openings.lot12dVariants': 'Variantes',
  'openings.lot12dComments': 'Commentaires',
  'openings.lot12dAnnotations': 'Annotations PGN',
  'openings.lot12dSide': 'Camp',
  'openings.lot12dSame': 'Identique',
  'openings.lot12dDifferent': 'Différent',
  'openings.lot12dRename': 'Renommer',
  'openings.lot12dKeepBoth': 'Conserver les fichiers',
  'openings.lot12dDuplicateError': 'Modification impossible. Réessaie.',
  'openings.lot12dDueCount': 'Lignes à réviser · {{count}}',
  'openings.lot12dStart': 'Commencer mon entraînement',
  'openings.lot12dMode': 'Comment veux-tu t’entraîner ?',
  'openings.lot12dShared': 'Même programme, deux façons de pratiquer.',
  'openings.lot12dProgress': 'Ma progression',
  'openings.lot12dHistory': 'Historique',
  'openings.lot12dActivity': 'Mon activité',
  'openings.lot12dFilter': 'Filtrer les lignes',
  'openings.lot12dCommunity': 'Communauté',
  'openings.lot12dGames': 'Analyser mes parties',
  'openings.lot12dGamesHint': 'Importer et comparer à mon répertoire',
  'openings.lot12dLibrary': 'Bibliothèque de parties personnelles',
  'openings.lot12dModeRates': 'Réussite par mode',
  'community.catalogExpired': 'Ta session AnyChess a expiré. Reconnecte-toi pour continuer.',
  'community.catalogAccount': 'Compte AnyChess connecté',
  'openings.trainModeHint': 'Les connaissances générales sont partagées ; les échéances SRS restent propres à chaque mode.',
  'openings.trainFolderAll': 'Tous les dossiers',
  'openings.trainFolderRecursiveHint': 'Inclut les sous-dossiers',
  'openings.trainFrequentErrorUnits': '{{lines}} ligne(s) · {{positions}} position(s) problématique(s)',
  'openings.trainScheduleLegend': 'Échéances actuellement connues (pas une prédiction certaine). Les retards sont inclus dans aujourd’hui.',
  'openings.trainScheduleOverdue': '{{count}} révision(s) en retard intégrée(s) à aujourd’hui',
  'openings.trainLoadErrorTitle': 'Impossible de charger le programme',
  'openings.trainRetry': 'Réessayer',
  'openings.trainOpenSheet': 'Fiche pédagogique',
  'openings.trainWhyTitle': 'Pourquoi ces lignes ?',
  'openings.trainScheduleTitle': 'Prochaines révisions',
  'openings.trainLearningTitle': 'Continuer à apprendre',
  'openings.trainLearningBody': 'Tu peux enrichir ton programme en apprenant progressivement les lignes de ton répertoire.',
  'openings.trainLearningCta': 'Découvrir mes prochaines lignes',
  'openings.trainScopeAll': 'Tout',
  'openings.trainScopeWhite': 'Blancs',
  'openings.trainScopeBlack': 'Noirs',
  'openings.trainNoActivationTitle': 'Aucune ligne activée',
  'openings.trainNoActivationBody': 'Active des lignes dans Apprendre pour constituer ton programme de révision. Rien n’est activé automatiquement.',
  'openings.trainNoDue': 'Aucune révision due pour l’instant — consolidation ou apprentissage volontaire possibles.',
  'openings.trainNoRecommendations': 'Pas encore de recommandation dans ce périmètre.',
  'openings.trainNoPick': 'Impossible de lancer une ligne dans ce périmètre.',
  'openings.trainReason.due-today': 'Révision prévue aujourd’hui',
  'openings.trainReason.overdue-days': 'Révision en retard de {{days}} jour(s)',
  'openings.trainReason.near-due': 'Révision proche',
  'openings.trainReason.fragile': 'Ligne fragile à consolider',
  'openings.trainReason.frequent-errors': '{{count}} erreurs sur le même coup',
  'openings.trainReason.recent-reveal': 'Dernière tentative avec révélation',
  'openings.trainReason.recent-assisted': 'Dernière tentative avec assistance',
  'openings.trainReason.consolidate': 'Connaissances à consolider',
  'openings.trainReason.activated-never-evaluated': 'Ligne activée jamais évaluée',
  'openings.trainReason.new-line': 'Nouvelle ligne du programme',
  'openings.trainReason.manual': 'Sélection manuelle',
  'openings.trainReason.no-due-consolidate': 'Pas de révision due — consolidation proposée',
  'openings.trainReason.fallback': 'Complément du programme intelligent',
  'openings.trainLearnKind.recent-folder': 'Dossier récent',
  'openings.trainLearnKind.started-unacquired': 'Commencée, non acquise',
  'openings.trainLearnKind.unworked-in-folder': 'Pas encore travaillée',
  'openings.trainLearnKind.known-not-activated': 'Connue, non activée',
  'openings.viewCourse': 'Voir le cours',
  'openings.replayLine': 'Rejouer la ligne',
  'openings.finishReview': 'Terminer la révision',
  'openings.tryOtherVariant': 'Tester une autre variante',
  'openings.tryOtherOpenings': 'Tester d\'autres lignes',
  'openings.quitExercise': 'Quitter',
  'openings.hideBoard': 'Masquer l\'échiquier',
  'openings.analyzeCourse': 'Analyser',
  'openings.sessionLengthFreeNote': 'Mode libre : vous décidez quand arrêter. Aucune limite de lignes.',
  'records.opening.perfectStreak': 'Lignes parfaites de suite',
  'records.opening.sessionCount': 'Tentatives enregistrées',
  'records.opening.bestFirstTry': 'Meilleure réussite au premier essai',
  'records.opening.play': 'Jouer l\'ouverture',
  'records.opening.recite': 'Réciter la ligne',
  'records.opening.ambiguous': 'Historique non attribuable',
  'openings.moveOr': ' ou ',
  'openings.expectedMove': 'Coup attendu : {{move}}',
  'openings.theoryCompleteContinuing': 'Théorie terminée · Suite vs Stockfish',
  'openings.theoryLineTitle': 'Ligne théorique',
  'openings.playedMoveHeading': 'Votre coup',
  'openings.availableTheoryMoves': 'Coups théoriques disponibles',
  'openings.close': 'Fermer',
  'openings.theoryReport': 'Rapport : {{message}}',
  'openings.theoryReportComplete':
    'Rapport : ligne théorique importée suivie jusqu’à son terme.',
  'openings.returnToRepertoire': 'Retour au répertoire',
  'openings.yourTurnContinue': 'À toi de réciter',
  'openings.lineComplete': 'Ligne complète',
  'openings.lineFinishedTitle': 'Ligne terminée',
  'openings.lineFinishedErrors':
    '{{errors}} {{errorWord}} avec erreur sur {{moves}} {{moveWord}} à trouver',
  'openings.lineFinishedRevealed': '{{count}} {{moveWord}} {{revealed}}',
  'openings.lineFinishedLifetime':
    'Cette ligne : {{completed}} révisions terminées · {{successes}} réussites',
  'openings.reviewMoveSingular': 'coup',
  'openings.reviewMovePlural': 'coups',
  'openings.reviewRevealedSingular': 'révélé',
  'openings.reviewRevealedPlural': 'révélés',
  'openings.pgnCommentHeading': 'Commentaire du PGN',
  'openings.seeFinalComment': 'Voir le commentaire final',
  'openings.finalCommentTitle': 'Commentaire final',
  'openings.finalCommentExpand': 'Lire la suite',
  'openings.finalCommentCollapse': 'Réduire',
  'openings.voiceSpeed': 'Vitesse de la voix',
  'openings.startLine': 'Ligne de départ',
  'openings.positionReached': 'Position atteinte',
  'openings.importPgn': 'Importer un PGN',
  'openings.importModalTitle': 'Importer un PGN',
  'openings.replaceModalTitle': 'Remplacer le PGN',
  'openings.pgnEvent': 'AnyChess — Répertoire d’ouvertures',
  'openings.sidePickerTitle': 'Quel camp joues-tu ?',
  'blind.title': 'Mémorisation',
  'blind.listenReconstruct': 'Écouter puis reconstruire',
  'blind.listenReconstructDesc':
    'Écoute des coups, puis rejoue-les dans le bon ordre.',
  'blind.watchRecite': 'Regarder puis réciter',
  'blind.watchReciteDesc':
    'Regarde des coups, puis récite-les à voix haute.',
  'blind.fullMoves': 'Coups complets',
  'blind.generate': 'Générer la séquence',
  'blind.recitation': 'Récitation',
  'blind.reconstruction': 'Reconstruction',
  'blind.recognized': 'Reconnu : {{san}}',
  'blind.skip': 'Passer',
  'blind.hint': 'Aide',
  'blind.recitePrompt': 'Dis le prochain coup à voix haute.',
  'blind.reconstructPrompt': 'Reproduis le prochain coup.',
  'blind.moveSkipped': 'Coup passé.',
  'blind.illegal': 'Coup illégal.',
  'blind.correct': 'Correct.',
  'blind.moveError': 'Erreur de coup',
  'blind.expectedMove': 'Coup attendu : {{move}}',
  'blind.hintUsed': 'Aide utilisée',
  'blind.recordListen': 'Record écoute/reconstruction',
  'blind.recordWatch': 'Record vision/récitation',
  'puzzle.title': 'Entraînement tactique',
  'puzzle.nextMove': 'Coup suivant : {{san}}',
  'puzzle.nextMoveLabel': 'Coup suivant',
  'puzzle.sideWhite': 'Trait aux Blancs.',
  'puzzle.sideBlack': 'Trait aux Noirs.',
  'puzzle.youPlayWhite': 'Vous jouez les Blancs',
  'puzzle.youPlayBlack': 'Vous jouez les Noirs',
  'puzzle.plyAnnounce': '{{user}} joué. L’adversaire joue {{opponent}}.',
  'puzzle.plyAnnounceNoReply': '{{user}} joué.',
  'puzzle.solution': 'Solution',
  'puzzle.solved': 'Problème résolu',
  'puzzle.solvedWithHelp': 'Problème résolu avec aide',
  'puzzle.illegal': 'Coup illégal.',
  'puzzle.incorrect': 'Coup incorrect. Réessaie.',
  'puzzle.correct': 'Correct.',
  'puzzle.repeated': 'Position répétée.',
  'puzzle.unsolved': 'Problème non résolu',
  'puzzle.findMove': 'À toi de trouver le coup.',
  'puzzle.replaying': 'Relecture…',
  'puzzle.hubTitle': 'Entraînement tactique',
  'vision.title': 'Vision de l’échiquier',
  'vision.subtitle':
    'Exerce-toi à suivre les coups et à visualiser les positions.',
  'vision.mental': 'Suivi mental de position',
  'vision.mentalDesc':
    'Suis les coups de tête, puis retrouve la position.',
  'vision.nommer': 'Nommer le coup',
  'vision.nommerDesc': 'Regarde un coup et donne son nom.',
  'vision.jouer': 'Jouer le coup',
  'vision.jouerDesc': 'Lis un coup et joue-le sur l’échiquier.',
  'vision.incorrectRetry': 'Incorrect — réessaie',
  'vision.correct': 'Correct',
  'vision.records': 'Records',
  'vision.fullMovesHint': '{{full}} coups complets = {{half}} demi-coups',
  'vision.perspective': 'PERSPECTIVE',
  'vision.dictate': 'Dicter la séquence',
  'vision.showBoard': 'Afficher l’échiquier pendant la séquence',
  'vision.sequence': 'Séquence',
  'vision.questionProgress': 'Question {{current}} / {{total}}',
  'vision.relisten': 'Réécouter la séquence',
  'vision.answerPlaceholder': 'Réponse écrite…',
  'vision.finishedScore': 'Terminé — score {{score}}/{{total}}',
  'vision.helpUsed': ' · aide utilisée',
  'vision.yourAnswer': 'Ta réponse : {{answer}}',
  'vision.newSequence': 'Nouvelle séquence',
  'vision.nommerIntro':
    'Identifie autant de coups que possible en 60 secondes. Pas de limite de temps par question.',
  'vision.jouerIntro':
    'Joue le coup demandé sur l’échiquier, le plus rapidement possible, pendant 60 secondes.',
  'vision.lastMovePrompt': 'Quel était le dernier coup ?',
  'vision.unrecognizedRetry': 'Coup non reconnu — réessaie',
  'vision.nommerPlaceholder': 'ex. Cavalier prend e5',
  'vision.namedCorrect': 'Coups correctement nommés',
  'vision.playedCorrect': 'Coups correctement joués',
  'vision.currentRecord': 'Record actuel : {{record}}',
  'vision.viewRecords': 'Voir les records',
  'vision.scoreLabel': 'Score : {{score}}',
  'vision.scoreHeading': 'SCORE',
  'vision.newRecord': 'Nouveau record !',
  'vision.wrongCount': 'Incorrect : {{count}}',
  'vision.recordValue': 'Record : {{record}}',
  'quiz.title': 'Culture générale',
  'quiz.subtitle':
    'Découvre les ouvertures et teste tes connaissances sur les échecs.',
  'quiz.quiz': 'Quiz',
  'quiz.culture': 'Culture échiquéenne',
  'quiz.cultureDesc':
    'Réponds à des questions sur le monde des échecs.',
  'quiz.cultureMixed': 'Culture échiquéenne — 10 questions mixtes',
  'quiz.quelle': 'Quelle ouverture ?',
  'quiz.quelleDesc':
    'Devine l’ouverture à partir des coups joués.',
  'quiz.quelleIntro':
    'Retrouve le nom de l’ouverture dans un test de {{count}} questions. Choisis le niveau qui correspond à tes connaissances.',
  'quiz.quelleLevel.debutant':
    'Je joue aux échecs, mais je connais encore peu les noms des ouvertures.',
  'quiz.quelleLevel.confirme':
    'Je reconnais quelques ouvertures et je commence à distinguer leurs variantes.',
  'quiz.quelleLevel.expert':
    'Je reconnais les grandes ouvertures, mais j’hésite entre leurs variantes.',
  'quiz.quelleLevel.grandMaitre':
    'Je connais de nombreuses variantes et je veux les nommer sans propositions.',
  'quiz.defendsNulle': 'Défends la nulle !',
  'quiz.defendsNullePageTitle': 'Entraînement aux Finales',
  'quiz.defendsNulleDesc':
    'Tiens une position égale face à Stockfish.',
  'quiz.defendsNulleLead': 'Choisis une finale.',
  'quiz.defendsNulleProgress': 'Coups joués : {{current}}',
  'quiz.defendsNulleThinking': 'Stockfish analyse…',
  'quiz.defendsNullePreparing': 'Préparation de Stockfish…',
  'quiz.defendsNulleReflecting': 'Stockfish réfléchit…',
  'quiz.defendsNulleLoading': 'Chargement…',
  'quiz.defendsNulleAgain': 'Nouvelle position',
  'quiz.defendsNulleNext': 'Position suivante',
  'quiz.defendsNulleContinue': 'Continuer',
  'quiz.defendsNulleRestart': 'Recommencer',
  'quiz.defendsNulleAnother': 'Jouer une autre finale',
  'quiz.defendsNulleEngineUnavailable':
    'Stockfish n’est pas disponible sur cette version de l’application.',
  'quiz.stockfishPreparing': 'Préparation de Stockfish…',
  'quiz.stockfishWebError':
    'Stockfish n’a pas pu démarrer dans ce navigateur.',
  'quiz.stockfishNativeUnavailable':
    'Stockfish n’est pas encore disponible sur cette plateforme mobile.',
  'quiz.stockfishRetry': 'Réessayer',
  'quiz.stockfishBack': 'Retour',
  'quiz.positionNotFound': 'Cette position est introuvable.',
  'quiz.stockfishDevDetail':
    'Statut : {{status}}\nErreur : {{error}}\nWorker : {{worker}}',
  'quiz.endgameNewFinales': 'Nouvelles Finales !',
  'quiz.endgameNewFinalesDesc':
    'Une position aléatoire et variée que tu n’as jamais terminée.',
  'quiz.endgameTryAgain': 'Finales à revoir',
  'quiz.endgameTryAgainDesc': 'Positions marquées d’une étoile.',
  'quiz.endgameTryAgainEmpty':
    'Aucune finale à revoir. Une étoile ajoute une finale.',
  'quiz.endgamePoolExhausted':
    'Tu as terminé toutes les nouvelles positions disponibles.',
  'quiz.endgamePoolPreparing':
    'De nouvelles finales sont en préparation.',
  'quiz.endgameMovesResisted': 'Coups résistés : {{count}}',
  'quiz.endgameHideGauge': 'Masquer la jauge',
  'quiz.endgameShowGauge': 'Afficher la jauge',
  'quiz.endgameOffScore': 'Suite hors score',
  'quiz.endgameVerifying': 'Vérification…',
  'quiz.endgameThisAttempt': 'Cette tentative : {{count}} coups',
  'quiz.endgamePrevAttempt': 'Tentative précédente : {{count}} coups',
  'quiz.endgameBestAttempt': 'Meilleure tentative : {{count}} coups',
  'quiz.endgameAnalyse': 'Analyse !',
  'quiz.analyseGame': 'Analyser la partie',
  'quiz.analysePosition': 'Analyser la position',
  'quiz.endgameAddTryAgain': 'Ajouter aux finales à revoir',
  'quiz.endgameAddedTryAgain': 'Ajoutée aux finales à revoir',
  'quiz.endgameRetry': 'Retenter',
  'quiz.endgameContinuePosition': 'Continuer la position',
  'quiz.endgameContinueOffScore': 'Continuer hors score',
  'quiz.endgameRemoveTryAgain': 'Retirer des finales à revoir',
  'quiz.endgameBackMenu': 'Retour au menu',
  'quiz.ddNewFinale': 'Nouvelle finale',
  'quiz.ddNewFinaleSubtitle': 'Entraînez-vous sur une nouvelle position.',
  'quiz.ddReviewFinales': 'Finales à revoir',
  'quiz.ddReviewSubtitle': 'Mes positions à retravailler',
  'quiz.ddHistory': 'Historique',
  'quiz.ddHistorySubtitle': 'Mes finales jouées',
  'quiz.ddFavoritesEmpty': 'Aucune finale à revoir. Une étoile ajoute une finale.',
  'quiz.ddHistoryEmpty': 'Aucune tentative. Les dernières apparaîtront ici.',
  'quiz.ddDefendWithWhite': 'Défends la nulle avec les Blancs',
  'quiz.ddDefendWithBlack': 'Défends la nulle avec les Noirs',
  'quiz.ddResultDraw': 'Nulle obtenue — Bien joué !',
  'quiz.ddResultStalemate': 'Nulle obtenue par pat',
  'quiz.ddResultLoss': 'Nulle perdue',
  'quiz.ddResultWin': 'Position gagnée — Bien joué !',
  'quiz.ddResultInterrupted': 'Tentative interrompue',
  'quiz.ddResultUnknown': 'Résultat indisponible',
  'quiz.ddDecisiveMove': 'Le coup décisif',
  'quiz.ddAfterMove': 'Après ce coup',
  'quiz.ddBeforeMove': 'Avant ce coup',
  'quiz.ddKeepDraw': 'Pour conserver la nulle',
  'quiz.ddMoreAlternatives': 'D’autres coups convenaient aussi.',
  'quiz.ddNoAlternatives': 'Aucun autre coup confirmé.',
  'quiz.ddDiagnosticUncertain': 'Le diagnostic de ce coup n’est pas disponible.',
  'quiz.ddEvalMissing': 'Évaluation indisponible',
  'quiz.ddEvalPerspective': 'Évaluation du camp que tu défends.',
  'quiz.ddUnstarTitle': 'Retirer cette finale des finales à revoir ?',
  'quiz.ddUnstarConfirm': 'Retirer',
  'quiz.ddStarAdd': 'Ajouter aux finales à revoir',
  'quiz.ddStarRemove': 'Retirer des finales à revoir',
  'quiz.endgameObjectiveWin': 'Objectif : gagne cette finale',
  'quiz.endgameObjectiveDraw': 'Objectif : sauve la nulle',
  'quiz.endgameOfferDraw': 'Proposer la nulle',
  'quiz.endgameCopyFen': 'Copier le FEN',
  'quiz.endgameFenCopied': 'FEN copié !',
  'quiz.endgameReplay': 'Rejouer la finale',
  'quiz.theoreticalEndgameTitle': 'Finales théoriques',
  'quiz.theoreticalEndgameDesc':
    'Choisis une finale et entraîne-toi à la jouer.',
  'quiz.theoreticalEndgameLead': 'Travaille les finales essentielles par répétition.',
  'quiz.theoreticalRandom': 'Aléatoire',
  'quiz.theoreticalViewList': 'Liste',
  'quiz.theoreticalViewCards': 'Cartes',
  'quiz.theoreticalAllMastered': 'Tous les thèmes sont maîtrisés — position aléatoire du pool.',
  'quiz.theoreticalNoAttempts': '—/5',
  'quiz.theoreticalCompleted': 'Terminé',
  'quiz.theoreticalObjectiveWin': 'Gagne la position',
  'quiz.theoreticalObjectiveDraw': 'Obtiens au moins la nulle',
  'quiz.theoreticalObjectiveStopPawn': 'Arrêter le pion',
  'quiz.theoreticalObjectivePromote': 'Promouvoir le pion et gagner',
  'quiz.theoreticalMovesPlayed': 'Coups joués : {{count}}',
  'quiz.theoreticalResultStats': '{{moves}} coups · {{time}}',
  'quiz.theoreticalLegacyBadge': 'Ancien barème : {{score}}',
  'quiz.theoreticalOffScore': 'Suite hors score',
  'quiz.theoreticalVerifying': 'Vérification…',
  'quiz.theoreticalAnalyse': 'Analyser',
  'quiz.theoreticalRetry': 'Recommencer',
  'quiz.theoreticalNext': 'Nouvelle position',
  'quiz.theoreticalContinueOffScore': 'Continuer hors score',
  'quiz.theoreticalBackThemes': 'Retour aux thèmes',
  'quiz.theoreticalExitTitle': 'Quitter cette finale ?',
  'quiz.theoreticalExitBody':
    'Cette tentative sera abandonnée et ne modifiera pas ta note.',
  'quiz.theoreticalExitContinue': 'Continuer la finale',
  'quiz.theoreticalExitConfirm': 'Quitter',
  'quiz.theoreticalScoreOld': 'Ancienne note : {{score}}',
  'quiz.theoreticalScoreNew': 'Nouvelle note : {{score}}',
  'quiz.theoreticalScoreAttempts': '{{count}} tentative(s) comptabilisée(s)',
  'quiz.theoreticalScorePending': 'Note en cours…',
  'quiz.theoreticalRecalculate': 'Recalculer la note',
  'quiz.theoreticalEstimatedScore': 'Note estimée : {{score}}',
  'quiz.theoreticalAttemptWins': '{{attempts}} tentative(s), {{wins}} victoire(s)',
  'quiz.theoreticalAttemptNote': 'Note : {{score}}',
  'quiz.theoreticalAverage': 'Moyenne : {{score}}',
  'quiz.theoreticalResetTheme': 'Réinitialiser ce thème',
  'quiz.theoreticalResetAll': 'Réinitialiser toutes les finales théoriques',
  'quiz.theoreticalResetThemeTitle': 'Réinitialiser ce thème ?',
  'quiz.theoreticalResetThemeBody':
    'Les notes, la moyenne, les records et les compteurs de tentatives et de réussites de « {{theme}} » seront remis à zéro. Le catalogue, les variantes et les explications restent. Les parties sauvegardées restent.',
  'quiz.theoreticalResetAllTitle': 'Réinitialiser toutes les finales théoriques ?',
  'quiz.theoreticalResetAllBody':
    'Les notes, les moyennes, les records et les compteurs de tentatives et de réussites de toutes les finales théoriques seront remis à zéro. Le catalogue, les variantes et les explications restent. Les parties sauvegardées, les autres modes, les ouvertures, les favoris et le profil restent.',
  'quiz.theoreticalResetConfirm': 'Réinitialiser',
  'quiz.theoreticalThemeQueenMate': 'Dame et roi contre roi',
  'quiz.theoreticalThemeRookMate': 'Tour et roi contre roi',
  'quiz.theoreticalThemeTwoBishopsMate': 'Deux fous contre roi',
  'quiz.theoreticalThemePawnSquare': 'Carré du pion',
  'quiz.theoreticalThemeOpposition': 'Opposition',
  'quiz.theoreticalThemeKpVsK': 'Roi et pion contre roi',
  'quiz.theoreticalThemePawnRace': 'Course de pions',
  'quiz.theoreticalThemePawnBreakthrough': 'Percée de pions',
  'quiz.theoreticalThemeThreePawns': 'Trois pions contre trois pions',
  'quiz.theoreticalThemeLucena': 'Position de Lucena',
  'quiz.theoreticalThemePhilidor': 'Position de Philidor',
  'quiz.theoreticalThemeKeySquares': 'Cases clés du pion',
  'quiz.theoreticalThemeRookPawn': 'Pion de tour contre roi',
  'quiz.theoreticalThemeOutsidePassed': 'Pion passé éloigné',
  'quiz.theoreticalThemeTriangulation': 'Triangulation et zugzwang',
  'quiz.theoreticalThemeBadBishop': 'Fou et pion de tour : mauvais fou',
  'quiz.theoreticalThemeQueenVsPawn': 'Dame contre pion sur la 7e rangée',
  'quiz.theoreticalThemeLateralChecks': 'Défense par échecs latéraux',
  'quiz.theoreticalThemeVancura': 'Position de Vancura',
  'quiz.theoreticalExplainLink': 'Explication de la finale',
  'quiz.theoreticalExplainPrinciple': 'Principe',
  'quiz.theoreticalExplainSeek': 'Ce qu’il faut chercher',
  'quiz.theoreticalExplainMethod': 'Méthode',
  'quiz.theoreticalExplainAvoid': 'Erreur à éviter',
  'quiz.theoreticalExplainPlay': 'Jouer cette finale',
  'quiz.theoreticalExplainClose': 'Fermer',
  'quiz.incorrect': 'Incorrect.',
  'quiz.correct': 'Correct.',
  'quiz.played': 'Joué : {{moves}}',
  'quiz.expected': 'Attendu : {{san}}',
  'quiz.goodAnswer': 'Bonne réponse',
  'quiz.badAnswer': 'Mauvaise réponse',
  'quiz.correctWas': 'Bonne réponse : {{answer}}',
  'quiz.wasQuestionCorrect': 'Cette question était-elle correcte ?',
  'quiz.nextQuestion': 'Question suivante',
  'quiz.seeResults': 'Voir les résultats',
  'quiz.finished': 'Quiz terminé',
  'quiz.noQuestions': 'Aucune question disponible pour le moment.',
  'quiz.score': 'Score {{correct}} / {{total}}',
  'quiz.yourAnswers': 'Tes réponses',
  'quiz.yourChoice': 'Ta réponse : {{answer}}',
  'quiz.seeExplanation': 'Voir l’explication',
  'quiz.hideExplanation': 'Masquer l’explication',
  'quiz.correctAnswersCount': 'Bonnes réponses : {{count}}',
  'quiz.incorrectAnswersCount': 'Mauvaises réponses : {{count}}',
  'quiz.replay': 'Rejouer',
  'quiz.backToHub': 'Retour à Culture générale',
  'quiz.identifyPrompt': 'Identifie l’ouverture après cette ligne :',
  'quiz.openingPlaceholder': 'Nom de l’ouverture',
  'quiz.selectFamily': 'Quelle famille d’ouverture ?',
  'quiz.selectVariation': 'Quelle variante ?',
  'quiz.selectOpening': 'Quelle ouverture ?',
  'quiz.stepFamily': 'Étape 1 — Famille',
  'quiz.stepVariation': 'Étape 2 — Variante',
  'quiz.correctExclaim': 'Correct !',
  'quiz.correctFamily': 'Correct (famille acceptée) !',
  'quiz.answerIs': 'Réponse : {{name}}',
  'quiz.newOpening': 'Nouvelle ouverture',
  'quiz.pickLevel': 'Choisis ton niveau',
  'quiz.notEnoughLines':
    'Pas assez d’ouvertures pour ce niveau ({{available}} / {{needed}}). Choisis un autre niveau.',
  'quiz.reviewQuestions': 'Revoir les questions',
  'quiz.changeLevel': 'Changer de niveau',
  'quiz.seeRecords': 'Voir les records',
  'quiz.replaySameLevel': 'Rejouer ce niveau',
  'quiz.buildSubtitle': 'Joue la ligne de référence exacte, coup par coup.',
  'quiz.opening': 'OUVERTURE',
  'quiz.variation': 'VARIATION',
  'quiz.change': 'Changer',
  'quiz.yourTurnRestart': 'À toi de recommencer',
  'quiz.replaying': 'Relecture de l’ouverture…',
  'quiz.dictatePlaceholder': 'Dicte ou écris le coup',
  'quiz.reviewOpening': 'Revoir l’ouverture',
  'quiz.unrecognized': 'Coup non reconnu.',
  'quiz.ambiguous': 'Ambigu — reformule le coup (non compté comme erreur).',
  'quiz.constructed': 'Ouverture construite !',
  'records.title': 'Records',
  'records.resetTitle': 'Réinitialiser les records ?',
  'records.resetBody':
    'Cette action supprime vos records et séries enregistrés. Vos répertoires PGN, préférences et profil seront conservés.',
  'records.empty': 'Aucun record pour le moment',
  'records.cat.tactics': 'Tactiques',
  'records.cat.naming': 'Nommer le coup',
  'records.cat.play': 'Jouer le coup',
  'records.cat.blind': 'Mémorisation',
  'records.cat.culture': 'Culture',
  'records.cat.openingQuiz': 'Quelle ouverture',
  'records.cat.tacticsDesc': 'Meilleures séries de problèmes par bande de difficulté',
  'records.cat.namingDesc': 'Meilleur score en 60 secondes (Vision de l’échiquier)',
  'records.cat.playDesc': 'Meilleur score en 60 secondes (Vision de l’échiquier)',
  'records.cat.blindDesc':
    'Meilleur nombre de coups complets à 100 % sans aide ni erreur',
  'records.cat.openingQuizDesc':
    'Meilleur score sur 10 questions, par niveau de difficulté',
  'records.subtitle': 'Tes meilleurs scores déjà enregistrés sur cet appareil',
  'records.best60': 'Meilleur score / 60 s',
  'records.bestOutOfTen': 'Meilleur score / 10',
  'records.resetTactics': 'Réinitialiser les records tactiques',
  'records.emptyTactics':
    'Aucun record pour l’instant — résous des problèmes pour en enregistrer.',
  'records.emptyOpeningQuiz':
    'Aucun record pour l’instant — joue Quelle ouverture ? pour en enregistrer.',
  'records.blindResetBody':
    'Cette action remettra à zéro les records Écouter puis reconstruire et Regarder puis réciter.',
  'records.tacticsResetBody':
    'Cette action effacera toutes les meilleures séries enregistrées.',
  'records.openingQuizResetBody':
    'Cette action remettra à zéro les meilleurs scores Quelle ouverture ? pour tous les niveaux.',
  'records.sessionResetTitle': 'Réinitialiser le record ?',
  'records.sessionResetBody':
    'Cette action remettra à zéro le meilleur score 60 secondes de {{label}}.',
  'records.blindHint':
    'Meilleur nombre de coups complets à 100 %, sans aide ni erreur.',
  'records.openingQuizHint': 'Meilleur score sur 10 questions, par niveau.',
  'records.puzzleSubtitle': 'Meilleures séries par bande de difficulté',
  'records.visionSubtitle':
    'Meilleurs scores sur 60 secondes — Vision de l’échiquier',
  'records.visionResetTitle': 'Réinitialiser tous les records ?',
  'records.visionResetBody':
    'Cette action remettra à zéro les records 60 secondes. Les anciens scores par délai (legacy) restent conservés séparément.',
  'records.legacyNote':
    'Anciens records par délai encore présents en stockage (legacy).',
  'openings.emptyTitle': 'Tu n’as pas encore de répertoire',
  'openings.emptyBody':
    'Crée d’abord un dossier, puis importe un PGN d’ouverture à travailler.',
  'openings.emptyLead':
    'Commence par créer un dossier d’ouvertures. Tu pourras ensuite y importer un fichier PGN.',
  'openings.emptySources':
    'Les PGN viennent de ton logiciel d’échecs, d’une base de parties, d’un répertoire que tu as préparé, ou d’un service qui exporte en PGN.',
  'openings.emptyPurpose':
    'AnyChess utilisera les variantes de ton fichier pour te les faire rejouer et t’aider à les mémoriser.',
  'openings.createFolder': 'Créer un dossier',
  'openings.pickFolderTitle': 'Choisir un dossier d’ouvertures',
  'openings.pickFolderHint':
    'Chaque PGN doit aller dans un dossier existant. Crée-en un si besoin — aucun dossier « Non classées » n’est créé automatiquement.',
  'openings.pickFolderEmpty':
    'Aucun dossier pour l’instant. Crée un dossier avant d’importer.',
  'openings.renameDisplayName': 'Renommer',
  'openings.renameDisplayPlaceholder': 'Nom affiché dans AnyChess',
  'openings.moveToFolder': 'Déplacer',
  'openings.addToOpeningsFolder': 'Ajouter à un dossier d’ouvertures',
  'openings.addToOpeningsDone': 'Partie ajoutée au répertoire « {{name}} ».',
  'openings.addToOpeningsFail': 'Impossible d’ajouter la partie au répertoire.',
  'openings.noPgnInGame': 'Aucun PGN disponible pour cette partie.',
  'openings.importNeedsFolder':
    'Choisis ou crée un dossier avant d’importer un PGN.',
  'openings.linesCount': '{{count}} ligne(s)',
  'openings.sectionWhite': 'RÉPERTOIRE BLANCS',
  'openings.sectionBlack': 'RÉPERTOIRE NOIRS',
  'openings.sectionUnassigned': 'À CLASSER',
  'openings.sectionUnassignedHint':
    'Dossiers sans camp (données conservées). Choisis Blancs ou Noirs pour les inclure en Révision.',
  'openings.newRepertoire': 'Nouveau répertoire',
  'openings.renameRepertoire': 'Renommer le répertoire',
  'openings.create': 'Créer',
  'openings.edit': 'Éditer',
  'openings.namePlaceholder': 'Ex. Dragon accéléré',
  'openings.renamePlaceholder': 'Nouveau nom',
  'openings.delete': 'Supprimer',
  'openings.remove': 'Retirer',
  'openings.removeFileTitle': 'Retirer le fichier',
  'openings.removeFileBody':
    'Retirer « {{name}} » de ce répertoire ? Le dossier lui-même sera conservé.',
  'openings.folderHint':
    'Plusieurs PGN dans ce dossier seront fusionnés en un seul arbre de répertoire (transpositions reconnues, doublons évités).',
  'openings.playVsDesc':
    'L’adversaire suit tes lignes importées, puis Stockfish hors livre.',
  'openings.continueLineDesc':
    'Récite intégralement une ligne d’ouverture depuis le premier coup, sans échiquier.',
  'openings.emptyPgnBody':
    'Importe un ou plusieurs fichiers .pgn dans ce dossier.',
  'openings.filesCount': '{{count}} fichier(s) PGN',
  'openings.importSideRequired':
    'Indique de quel côté tu travailles ce répertoire.',
  'openings.fileReadError': 'Impossible de lire le fichier.',
  'openings.preparing': 'Préparation…',
  'openings.preparingGame': 'Préparation de la partie…',
  'openings.loadingRepertoire': 'Chargement du répertoire…',
  'openings.repertoireThinking': 'Répertoire…',
  'openings.followsRepertoire': 'L’adversaire suit ton répertoire',
  'openings.exportBody':
    'Inclut les coups, le résultat, ta couleur, le répertoire.',
  'openings.exportBodyWithTheory':
    'Inclut les coups, le résultat, ta couleur, le répertoire et le commentaire de sortie de théorie.',
  'openings.status': 'Statut',
  'openings.correctMoves': 'Coups corrects : {{count}}',
  'openings.failed': 'Erreur — réessaie ou révèle la réponse',
  'openings.fromStart': 'Récite la ligne depuis le début{{side}}.',
  'openings.replaySameLine': 'Rejouer la même ligne',
  'openings.newLine': 'Nouvelle ligne',
  'openings.voiceSpeedRange': 'Vitesse de la voix (1–10)',
  'openings.slow': 'Lent',
  'openings.fast': 'Rapide',
  'openings.filename': 'Nom du fichier',
  'openings.pgnContent': 'Contenu PGN',
  'openings.pickFile': 'Choisir un fichier…',
  'openings.importedSummary':
    'Importé : {{games}} partie(s), {{positions}} position(s)',
  'openings.noValidPositions': 'Aucune position valide importée',
  'openings.analyzing': 'Analyse…',
  'openings.disabled': '(désactivé)',
  'openings.importedOn': 'Importé le {{date}}',
  'openings.gamesCount': '{{count}} partie(s)',
  'openings.positionsCount': '{{count}} position(s)',
  'openings.errorsCount': '{{count}} erreur(s)',
  'openings.importPartial': 'Import partiel',
  'openings.importSuccess': 'Import réussi',
  'openings.importFailed': 'Échec d’import',
  'openings.gamesChapters': 'Parties / chapitres : {{count}}',
  'openings.positionsParsed': 'Positions parsées : {{count}}',
  'openings.branches': 'Branches : {{count}}',
  'openings.importPartialDetail':
    'Import partiel — certaines lignes rejetées',
  'openings.errorsLabel': 'Erreurs ({{count}})',
  'openings.warningsLabel': 'Avertissements ({{count}})',
  'openings.movePlaceholder': 'Ex. e4, Cf3, petit roque…',
  'openings.folderIdMissing': 'Dossier manquant.',
  'openings.folderSheet': 'Fiche pédagogique',
  'openings.folderSheetCreate': 'Créer une fiche',
  'openings.folderSheetEdit': 'Modifier la fiche',
  'openings.folderSheetView': 'Voir la fiche',
  'openings.folderSheetEmpty': 'Aucune fiche pour ce dossier.',
  'openings.folderSheetEmptyHint':
    'Rédigez librement, importez du texte ou extrayez des commentaires PGN. Aucune IA.',
  'openings.folderSheetSectionPresentation': 'Présentation générale',
  'openings.folderSheetSectionObjectives': 'Objectifs de l\'ouverture',
  'openings.folderSheetSectionPawnStructures': 'Structures de pions caractéristiques',
  'openings.folderSheetSectionPiecePlacement': 'Placement idéal des pièces',
  'openings.folderSheetSectionPawnBreaks': 'Ruptures de pions importantes',
  'openings.folderSheetSectionTactical': 'Thèmes tactiques',
  'openings.folderSheetSectionTraps': 'Erreurs et pièges typiques',
  'openings.folderSheetSectionEndgames': 'Finales caractéristiques',
  'openings.folderSheetSectionKeyPositions': 'Positions clés',
  'openings.folderSheetSectionModelGames': 'Parties modèles et références',
  'openings.folderSheetSectionFreeNotes': 'Notes libres et sources',
  'openings.folderSheetDelete': 'Supprimer la fiche',
  'openings.folderSheetCompactCreate': 'Créer une fiche pédagogique',
  'openings.folderSheetCompactOpen': 'Ouvrir la fiche pédagogique',
  'openings.folderSheetAddReference': 'Ajouter une référence',
  'openings.folderSheetRefUrl': 'Lien externe',
  'openings.folderSheetRefCitation': 'Référence textuelle',
  'openings.folderSheetRefGame': 'Partie / PGN',
  'openings.folderSheetOrientationWhite': 'Orientation Blancs',
  'openings.folderSheetOrientationBlack': 'Orientation Noirs',
  'openings.folderSheetMarkdownHint': 'Paragraphes, listes (- ), titres (# ) et **mise en valeur**.',
  'openings.duplicateFolder': 'Dupliquer le dossier',
  'openings.duplicateFolderBody': 'Copie le dossier, ses sous-dossiers, les PGN et la fiche pédagogique.',
  'openings.deleteFolderSubtree': 'Supprimer tout le contenu',
  'openings.deleteFolderSubtreeBody': 'Supprime définitivement « {{name}} », ses sous-dossiers, fichiers PGN et fiches.',
  'openings.folderSheetAddFromStudy': 'Ajouter à la fiche du dossier',
  'openings.folderSheetAddedFromStudy': 'Position ajoutée à la fiche pédagogique.',
  'openings.folderSheetPickGame': 'Choisir une partie modèle',
  'openings.folderSheetNoGames': 'Aucune partie dans la bibliothèque.',
  'openings.folderSheetRenameSection': 'Renommer la section',
  'openings.folderSheetStudyGameUnsupported': 'Le lecteur d’ouvertures n’ouvre que la première partie du fichier. La position FEN reste sur la fiche.',
  'openings.folderSheetFlipOrientation': 'Inverser l’orientation',
  'openings.folderSheetUnfiledBlocked': 'Choisissez un dossier de répertoire (pas « Non classés ») pour y ajouter une position.',
  'openings.folderSheetDuplicateSkipped': 'Cette position est déjà sur la fiche.',
  'openings.folderSheetOpen': 'Ouvrir la fiche',
  'openings.addToReview': 'Ajouter aux révisions',
  'openings.learnAnotherLine': 'Apprendre une autre ligne',
  'openings.returnToFolder': 'Retour au dossier',
  'openings.activatedInReview': 'Activée en révision',
  'openings.activateInReview': 'Activer en révision',
  'openings.deactivateFromReview': 'Retirer des révisions',
  'openings.noActivatedLines': 'Aucune ligne activée en révision',
  'openings.noActivatedLinesBody': 'Activez volontairement des lignes pour alimenter la révision automatique. Vous pouvez aussi découvrir le répertoire et apprendre manuellement.',
  'openings.discoverRepertoire': 'Découvrir le répertoire',
  'openings.learningProgressTitle': 'Mon apprentissage',
  'openings.linesActivatedCount': '{{activated}} activées en révision',
  'openings.partitionToDiscover': 'À découvrir',
  'openings.partitionInLearning': 'En apprentissage',
  'openings.partitionKnownInactive': 'Connues, non activées',
  'openings.partitionActivatedReview': 'Activées en révision',
  'openings.filterAllLines': 'Toutes',
  'openings.filterToDiscover': 'À découvrir',
  'openings.filterInLearning': 'En apprentissage',
  'openings.filterKnown': 'Connues',
  'openings.filterActivated': 'Activées',
  'openings.filterNotActivated': 'Non activées',
  'openings.continueLearning': 'Continuer mon apprentissage',
  'openings.manageActivations': 'Gérer les activations',
  'openings.activateLinesConfirm': '{{count}} nouvelle(s) ligne(s) seront activées.',
  'openings.folderSheetSectionGeneral': 'Idée générale',
  'openings.folderSheetSectionWhite': 'Plans Blancs',
  'openings.folderSheetSectionBlack': 'Plans Noirs',
  'openings.folderSheetSectionVigilance': 'Points de vigilance',
  'openings.folderSheetSectionModels': 'Positions modèles',
  'openings.folderSheetSectionCustom': 'Section libre',
  'openings.folderSheetAddSection': 'Ajouter une section',
  'openings.folderSheetAddBlock': 'Ajouter un paragraphe',
  'openings.folderSheetEditBlock': 'Modifier le paragraphe',
  'openings.folderSheetDeleteBlock': 'Supprimer le paragraphe',
  'openings.folderSheetDeleteSection': 'Supprimer la section',
  'openings.folderSheetImportText': 'Coller du texte',
  'openings.folderSheetImportFile': 'Importer un fichier texte',
  'openings.folderSheetExtractPgn': 'Extraire des commentaires PGN',
  'openings.folderSheetPasteHint': 'Collez le texte à importer. Les paragraphes séparés par une ligne vide deviennent des blocs.',
  'openings.folderSheetPreview': 'Prévisualisation',
  'openings.folderSheetSelectAll': 'Tout sélectionner',
  'openings.folderSheetSelectNone': 'Tout désélectionner',
  'openings.folderSheetAddSelected': 'Ajouter la sélection',
  'openings.folderSheetDedupeSkipped': '{{count}} doublon(s) ignoré(s)',
  'openings.folderSheetAddedCount': '{{count}} bloc(s) ajouté(s)',
  'openings.folderSheetReorderUp': 'Monter',
  'openings.folderSheetReorderDown': 'Descendre',
  'openings.folderSheetExport': 'Exporter la fiche',
  'openings.folderSheetExportJson': 'Exporter JSON (sauvegarde)',
  'openings.folderSheetOpenStudy': 'Ouvrir la variante',
  'openings.folderSheetModelFen': 'FEN de la position',
  'openings.folderSheetModelFenHint': 'Collez une FEN personnalisée (aucune génération automatique).',
  'openings.folderSheetModelNote': 'Note (facultative)',
  'openings.folderSheetAddModel': 'Ajouter la position',
  'openings.folderSheetInvalidFen': 'FEN invalide.',
  'openings.folderSheetSourceManual': 'Saisie manuelle',
  'openings.folderSheetSourceText': 'Import texte',
  'openings.folderSheetSourceFile': 'Fichier texte',
  'openings.folderSheetSourcePgn': 'Commentaire PGN',
  'openings.folderSheetLinkBroken': 'Source PGN indisponible (fichier modifié ou supprimé).',
  'openings.folderSheetSectionMissing': 'Section introuvable.',
  'openings.folderSheetBlockMissing': 'Paragraphe introuvable.',
  'openings.folderSheetFolderMismatch': 'La fiche ne correspond pas à ce dossier.',
  'openings.folderSheetCustomTitle': 'Titre de la section',
  'openings.folderSheetSave': 'Enregistrer',
  'openings.folderSheetCancel': 'Annuler',
  'openings.folderSheetNoPgnComments': 'Aucun commentaire PGN dans ce dossier.',
  'openings.folderSheetTargetSection': 'Section cible',
  'openings.repertoireNotFound': 'Répertoire introuvable.',
  'openings.noSideAssigned':
    '« {{name}} » n’a pas de côté enregistré. Ouvre le répertoire et indique Blancs ou Noirs.',
  'openings.noPlayablePositions':
    '« {{name}} » ne contient aucune position jouable.',
  'openings.noWhiteToReview': 'Aucun répertoire Blancs à réviser.',
  'openings.noBlackToReview': 'Aucun répertoire Noirs à réviser.',
  'openings.noToReview': 'Aucun répertoire à réviser.',
  'openings.mixedPickFailed':
    'Impossible de tirer une ligne dans la sélection mixte.',
  'openings.startFailed': 'Impossible de démarrer.',
  'openings.ambiguousRetry':
    'Ambigu — reformule le coup (non compté comme erreur).',
  'openings.unrecognizedRetry':
    'Non reconnu — réessaie (non compté comme erreur).',
  'openings.notPlayable': 'Coup non jouable ici — réessaie.',
  'openings.okMove': 'OK : {{san}}',
  'openings.opening': 'Ouverture',
  'openings.playEmpty':
    'Ce répertoire ne contient aucune position jouable. Importe d’abord un PGN.',
  'openings.yourMove': 'Votre coup : {{move}}',
  'openings.expectedOnLine': 'Coup attendu sur cette ligne :',
  'openings.proposedContinuation': 'Suite proposée :',
  'openings.none': '(aucun)',
  'openings.endOfLine': '(fin de ligne)',
  'openings.incorrectSpeak': 'Incorrect. Votre coup : {{move}}. Réessaie ou révèle la réponse.',
  'openings.continueSpeak': 'Récite la ligne{{side}}.',
  'openings.continueFromStartSpeak': 'Récite la ligne depuis le début{{side}}.',
  'openings.reciteWrongRetry':
    'Incorrect : {{move}}. Ce n’est pas le coup de la ligne. Réessaie ou révèle la réponse.',
  'openings.reciteRevealAnswer': 'Révéler la réponse',
  'openings.reciteRevealBoard': 'Révéler l’échiquier',
  'openings.reciteHideBoard': 'Masquer l’échiquier',
  'openings.reciteBoardHiddenHint':
    'L’échiquier reste masqué. Tu peux le révéler pour revoir la ligne.',
  'openings.reciteBoardReviewHint':
    'Relecture seule — sans effet sur les stats ni la maîtrise.',
  'openings.recitePrevPly': 'Coup précédent',
  'openings.reciteNextPly': 'Coup suivant',
  'openings.reciteErrorAtPly': 'Joué {{played}} — attendu {{expected}}',
  'openings.reciteExpectedAtPly': 'Coup attendu : {{expected}}',
  'openings.reciteRevealedMove': 'Réponse révélée : {{move}}',
  'openings.reciteLastOpponent': 'Dernier coup adverse : {{move}}',
  'openings.reciteProgress': 'Progression : {{done}} / {{total}}',
  'openings.reciteExpectedMoveNumber': 'Coup attendu n° {{number}}',
  'openings.reciteHistory': 'Historique de la ligne',
  'openings.reciteYourTurn': 'À toi de jouer',
  'openings.reciteExpectedMoves': 'Coups attendus : {{count}}',
  'openings.reciteFirstTryCorrect': 'Réussis au premier essai : {{count}}',
  'openings.reciteTotalErrors': 'Erreurs : {{count}}',
  'openings.reciteRevealed': 'Réponses révélées : {{count}}',
  'openings.reciteFirstTryRate': 'Taux de réussite au premier essai : {{percent}} %',
  'openings.reciteElapsed': 'Temps : {{time}}',
  'openings.reciteNoUserMoves': 'Aucun coup utilisateur sur cette ligne.',
  'openings.reciteQuit': 'Quitter',
  'blind.hubLead':
    'Travaille ta mémoire en retenant des suites de coups à l’oreille ou à l’œil.',
  'blind.record': 'Record : {{count}} coups complets',
  'blind.recordZero': 'Record : 0',
  'blind.perspective': 'PERSPECTIVE',
  'blind.perspectiveHint':
    'Les Blancs jouent toujours en premier. 1 coup complet = 1 coup Blanc + 1 coup Noir.',
  'blind.fullMovesEq':
    '{{full}} coups complets = {{half}} demi-coups{{max}}',
  'blind.maximum': ' (maximum)',
  'blind.speedLabel': 'Vitesse ({{min}}–{{max}})',
  'blind.slow': 'Lent',
  'blind.fast': 'Rapide',
  'blind.speedSlowHint': 'Lent — plus de temps entre les coups',
  'blind.speedFastHint': 'Rapide — enchaînement serré',
  'blind.speedDefaultHint': 'Vitesse {{speed}} (défaut {{default}})',
  'blind.oralDictation': ' · dictée orale',
  'blind.visualObservation': ' · observation visuelle',
  'blind.moveProgress': 'Coup {{current}} / {{total}}',
  'blind.dictation': 'Dictée',
  'blind.dictationListen':
    'Écoute les {{total}} demi-coups. Aucune notation affichée.',
  'blind.dictationInProgress': 'Dictée en cours',
  'blind.dictationDone': 'Dictée terminée',
  'blind.dictationTtsFailed':
    'La synthèse vocale a échoué. Réessaie — le clavier reste disponible ailleurs.',
  'blind.dictationTtsRetry': 'Réessayer la voix',
  'blind.yourTurn': 'À ton tour',
  'blind.replaySequence': 'Rejouer la séquence',
  'blind.startReconstruction': 'Commencer la reconstruction',
  'blind.observation': 'Observation',
  'blind.observationHint': 'Regarde la séquence — aucune annonce orale.',
  'blind.observationProgress':
    'Observation · Coup {{current}} / {{total}}',
  'blind.sequenceDone': 'Séquence terminée',
  'blind.yourTurnRecite': 'À ton tour de réciter',
  'blind.goToRecitation': 'Passer à la récitation',
  'blind.result': 'Résultat',
  'blind.withoutHelp': 'Sans aide',
  'blind.withError': 'Avec erreur',
  'blind.succeeded': '{{done}} / {{total}} réussis',
  'blind.newRecord': 'Nouveau record : {{count}} coups complets',
  'blind.recordLine': 'Record : {{count}} coups complets',
  'blind.recordIneligible': 'Record non éligible pour cette tentative',
  'blind.replaying': 'Relecture {{current}} / {{total}}',
  'blind.finalPosition': 'Position finale',
  'blind.detail': 'Détail',
  'blind.correctFirstTry': 'Coups corrects au premier essai',
  'blind.wrongPiece': 'Erreurs de pièce',
  'blind.wrongDestination': 'Erreurs de destination',
  'blind.wrongOrder': 'Erreurs d’ordre',
  'blind.helpsUsed': 'Aides utilisées',
  'blind.wrongMove': 'Erreurs de coup',
  'blind.recognitionFailures':
    'Erreurs de reconnaissance non comptabilisées',
  'blind.retrySame': 'Refaire la même séquence',
  'blind.reviewSequence': 'Revoir la séquence',
  'blind.newSequence': 'Nouvelle séquence',
  'blind.exercisesMenu': 'Menu des exercices',
  'blind.movePlaceholder': 'Ex. e4, Cf3, petit roque…',
  'puzzle.hubLead':
    'Résous des problèmes, entraîne tes finales et apprends à défendre une position.',
  'puzzle.mode': 'Mode',
  'puzzle.visual': 'Visuel',
  'puzzle.blind': 'À l’aveugle',
  'puzzle.difficulty': 'Difficulté',
  'puzzle.visualCardTitle': 'Problèmes visuels',
  'puzzle.visualCardDesc': 'Trouve la solution directement sur l’échiquier.',
  'puzzle.blindCardTitle': 'Problèmes à l’aveugle',
  'puzzle.blindCardDesc': 'Trouve la solution sans voir toute la position.',
  'puzzle.difficultyDefaultHint':
    'La difficulté par défaut peut être modifiée dans Paramètres.',
  'settings.problemDifficulty': 'DIFFICULTÉ DES PROBLÈMES',
  'settings.visualProblemDifficulty': 'Difficulté problèmes visuels',
  'settings.blindProblemDifficulty': 'Difficulté problèmes à l’aveugle',
  'settings.engineStrength': 'NIVEAU MOTEUR',
  'settings.stockfishStrength': 'Niveau adversaire Stockfish',
  'settings.stockfishStrengthHint':
    'Utilisé en Partie classique et lorsque tu sors du répertoire d’ouvertures.',
  'settings.syncWifiOnly': 'Synchroniser uniquement en Wi-Fi',
  'settings.translation': 'Traduction',
  'settings.translateExistingPgn':
    'Traduire les commentaires des PGN déjà importés',
  'settings.translateImportedPgn':
    'Traduire les commentaires des PGN à l’importation',
  'settings.translationNone': 'Aucun commentaire à traduire.',
  'settings.translationProgress':
    'Traduction en cours : {{done}} / {{total}} commentaires.',
  'settings.translationProgressHint':
    '{{done}} commentaires déjà traduits sur {{total}} commentaires anglais à traiter (variantes comprises). Un commentaire en attente ou en échec n’est pas compté comme traduit.',
  'settings.translationPaused': 'Traduction suspendue.',
  'settings.translationComplete': 'Traduction terminée.',
  'settings.translationRetry': 'Réessayer',
  'settings.translationDiagTitle': 'Diagnostic traduction (à copier)',
  'settings.translationDiagCopy': 'Copier le diagnostic',
  'settings.translationDiagCopied': 'Diagnostic copié',
  'settings.technicalDiagnostic': 'Diagnostic technique',
  'settings.translationTimeout':
    'Délai dépassé — la requête de traduction n’a pas abouti.',
  'settings.translationRateLimited':
    'Le service limite temporairement les requêtes. Les commentaires déjà traduits sont conservés. Réessayez dans un instant.',
  'settings.translationCounts':
    '{{done}} traduits · {{pending}} en attente · {{failed}} en échec',
  'puzzle.randomAll': 'Aléatoire / Tous',
  'puzzle.pieceCount': 'Nombre de pièces',
  'puzzle.startBlind': 'Commencer à l’aveugle',
  'puzzle.startVisual': 'Commencer en visuel',
  'puzzle.chooseMode': 'Choisir un mode',
  'puzzle.noMatch':
    'Aucun problème ne correspond à ces filtres. Élargis la cote puis réessaie.',
  'puzzle.noMatchBlind':
    'Aucun problème ne correspond à ces filtres. Élargis la cote ou le nombre de pièces puis réessaie.',
  'puzzle.meta':
    '{{id}} · cote {{rating}} (Lichess) · {{side}} · Série : {{streak}}',
  'puzzle.streak': 'Série : {{count}}',
  'puzzle.whitePieces': 'Pièces blanches',
  'puzzle.blackPieces': 'Pièces noires',
  'puzzle.repeat': 'Répéter',
  'puzzle.soundOff': 'Son coupé — relecture visuelle uniquement.',
  'puzzle.result': 'Résultat',
  'puzzle.solutionConsulted': 'Solution consultée',
  'puzzle.wrongMoves': 'Erreurs de coup',
  'puzzle.recognitionErrors': 'Erreurs de reconnaissance',
  'puzzle.hintsUsed': 'Indices utilisés',
  'puzzle.nextPuzzle': 'Problème suivant',
  'puzzle.retryPuzzle': 'Refaire ce problème',
  'puzzle.replaySolution': 'Rejouer la solution',
  'puzzle.menu': 'Menu des problèmes',
  'puzzle.persistFailed':
    'Ce résultat n’a pas été enregistré. Réessaie l’enregistrement. L’entraînement peut continuer.',
  'puzzle.retrySave': 'Réessayer l’enregistrement',
  'puzzle.movePlaceholder': 'Ex. Cf3, Fou prend e5, petit roque…',
  'puzzle.all': 'Tous',
  'activity.resumeTitle': 'Activités en cours',
  'activity.resumeCta': 'Reprendre',
  'activity.discardPartieTitle': 'Quitter la partie ?',
  'activity.discardPartieBody':
    'Vous allez perdre votre partie en cours. Voulez-vous vraiment quitter ?',
  'activity.discardPartieConfirm': 'Quitter la partie',
  'activity.discardProblemeTitle': 'Quitter le problème ?',
  'activity.discardProblemeBody':
    'Vous allez perdre votre problème en cours. Voulez-vous vraiment quitter ?',
  'activity.discardProblemeConfirm': 'Quitter le problème',
  'activity.discardQuizTitle': 'Quitter le quiz ?',
  'activity.discardQuizBody':
    'Vous allez perdre votre quiz en cours. Voulez-vous vraiment quitter ?',
  'activity.discardQuizConfirm': 'Quitter le quiz',
  'activity.discardCoursTitle': 'Quitter le cours ?',
  'activity.discardCoursBody':
    'Vous allez perdre votre cours en cours. Voulez-vous vraiment quitter ?',
  'activity.discardCoursConfirm': 'Quitter le cours',
  'activity.discardExerciceTitle': 'Quitter l’exercice ?',
  'activity.discardExerciceBody':
    'Vous allez perdre votre exercice en cours. Voulez-vous vraiment quitter ?',
  'activity.discardExerciceConfirm': 'Quitter l’exercice',
  'activity.quitCta': 'Quitter',
  'activity.endPartieTitle': 'Quitter cette partie ?',
  'activity.endPartieBody': 'La partie en cours ne pourra plus être reprise.',
  'activity.endExerciceTitle': 'Quitter cet exercice ?',
  'activity.endExerciceBody': 'Votre progression actuelle sera perdue.',
  'activity.endAnalyseTitle': 'Quitter cette analyse ?',
  'activity.endAnalyseBody': 'L’analyse en cours ne pourra plus être reprise.',
  'activity.endQuizTitle': 'Quitter ce quiz ?',
  'activity.endQuizBody': 'Votre progression actuelle sera perdue.',
  'activity.endTrainingTitle': 'Quitter cet entraînement ?',
  'activity.endTrainingBody': 'Votre progression actuelle sera perdue.',
  'activity.continueGame': 'Continuer',
  'activity.continueExercise': 'Continuer l’exercice',
  'activity.continueTraining': 'Continuer l’entraînement',
  'activity.abandonTitle': 'Abandonner cette partie ?',
  'activity.abandonBody': 'La partie en cours ne pourra plus être reprise.',
  'activity.abandonConfirm': 'Abandonner',
  'activity.backPartieTitle': 'Quitter la partie ?',
  'activity.backExerciceTitle': 'Abandonner l’exercice ?',
  'activity.backExerciceConfirm': 'Abandonner',
  'home.tagline': 'Jouer. Apprendre. Visualiser.',
  'board.gameContinues': 'La partie continue normalement.',
  'board.show': 'Afficher',
  'campPicker.title': 'Choix du camp',
  'campPicker.randomSide': 'Camp aléatoire',
  'campPicker.hint': 'Touche les pièces Blanches ou Noires, ou choisis un camp aléatoire.',
  'exercise.referenceCopied': 'Référence copiée',
  'exercise.tryAgainAlready': 'Déjà dans les finales à revoir',
  'exercise.tryAgainAddTitle': 'Ajouter cette finale aux finales à revoir ?',
  'review.bestMove': 'Meilleur coup : {{san}}',
  'review.returnToPosition': 'Retour à la position',
  'review.finishGameTitle': 'Finir la partie ?',
  'review.finishGameBody': 'Le résultat de l’exercice ne sera pas modifié.',
  'review.backToResult': 'Retour au résultat',
  'review.finishGame': 'Finir la partie',
  'puzzle.bandRandomAll': 'Aléatoire / Tous',
  'profil.eloUnrated': 'Non classé',
  'openings.noPlayableLine': 'Aucune ligne jouable dans ce répertoire.',
  'vision.answerRecorded': 'Réponse enregistrée',
  'vision.insufficientQuestions': 'Pas assez de questions fiables.',
  'endgame.drawStalemate': 'Nulle obtenue par pat. Bien joué !',
  'endgame.drawThreefold': 'Nulle obtenue par répétition. Bien joué !',
  'endgame.drawInsufficient': 'Nulle par matériel insuffisant. Bien joué !',
  'endgame.drawFifty': 'Nulle obtenue par la règle des 50 coups. Bien joué !',
  'endgame.drawDefended': 'Nulle — position défendue',
  'endgame.drawGeneric': 'Nulle obtenue. Bien joué !',
  'endgame.defendedThirty': 'Finale défendue ! Tu as résisté 30 coups.',
  'endgame.checkmateWin': 'Échec et mat. Partie gagnée !',
  'endgame.checkmateLoss': 'Échec et mat. Partie perdue.',
  'endgame.positionWon': 'Position gagnée !',
  'endgame.drawAchieved': 'Nulle obtenue !',
  'endgame.illegalMove': 'Coup illégal.',
  'endgame.heldMoves': 'Tu as résisté {{count}} coups',
  'endgame.evalChanged': 'L’évaluation est passée de {{before}} à {{after}}.',
  'endgame.noReliableAlternative': 'Aucune alternative suffisamment fiable n’a pu être confirmée.',
  'endgame.drawAltOne': 'La nulle pouvait être conservée avec : {{san}}.',
  'endgame.drawAltTwo': 'La nulle pouvait être conservée avec : {{first}} ou {{second}}.',
  'endgame.drawAltThree': 'La nulle pouvait être conservée avec : {{first}}, {{second}} ou {{third}}.',
  'endgame.drawAltThreeMore':
    'Parmi les coups qui permettaient de conserver la nulle : {{first}}, {{second}} et {{third}}. D’autres coups maintenaient également l’équilibre.',
  'endgame.noMajorMistake':
    'Aucune grosse erreur. La position s’est détériorée petit à petit.',
  'endgame.firstTurn': 'Premier tournant : {{move}}.{{san}}',
  'endgame.stockfishUnavailable': 'Stockfish indisponible.',
  'endgame.engineError': 'Erreur moteur.',
  'endgame.moveNotRecognized': 'Coup non reconnu.',
  'endgame.drawDefendedShort': 'Nulle ! Finale défendue.',
  'endgame.mateDefended': 'Mat ! Finale défendue.',
  'theoretical.lostOnMove': 'Résultat théorique perdu au coup {{count}}.',
  'theoretical.gameOver': 'Partie terminée.',
  'theoretical.drawObtained': 'Nulle obtenue.',
  'errors.illegalSan': 'Coup illégal « {{san}} ».',
  'errors.invalidStartFen': 'FEN de départ invalide.',
  'errors.malformedPgn': 'PGN mal formé.',
  'errors.noGamesFound': 'Aucune partie trouvée.',
  'openings.leftRepertoire': 'Sortie du répertoire avec {{move}}',
  'openings.endOfTheory': 'Fin de la ligne théorique importée après {{move}}',
  'position.refPrefix': 'Réf.',
  'quiz.defendsNulleDefendNext': 'Défendre la finale suivante',
  'pgn.commentOriginal': 'Original',
  'pgn.commentFrench': 'Français',
  'pgn.translateComments': 'Traduire les commentaires en français',
  'pgn.completeTranslation': 'Compléter la traduction',
  'pgn.retryTranslation': 'Réessayer la traduction',
  'pgn.translateSelection': 'Traduire la sélection',
  'pgn.translateAllExisting': 'Traduire tous les PGN existants',
  'pgn.translating': 'Traduction en cours',
  'pgn.translationPending': 'En attente',
  'pgn.translationPartial': 'Traduction partielle',
  'pgn.translationUnavailable': 'Traduction indisponible',
  'pgn.translationQueued': 'Traduction en file d’attente',
  'pgn.serviceNotConfigured':
    'La traduction automatique n’est pas configurée : le serveur DeepL n’est pas joignable ou la clé serveur est absente. Les originaux restent affichés.',
  'pgn.translationQuota':
    'Quota mensuel DeepL Free atteint (500 000 caractères par mois). Les commentaires déjà traduits sont conservés. Les autres restent en file, avec l’original affiché.',
  'pgn.translationQuotaResume': 'Le fournisseur indique une reprise dans {{delay}}.',
  'pgn.translationUsage': 'Consommation DeepL : {{used}} / {{limit}} caractères ce mois-ci.',
  'pgn.translationFailed':
    'La traduction a échoué. Les commentaires originaux sont conservés.',
  'pgn.importNotice': 'Les commentaires textuels en anglais seront envoyés au service de traduction pour préparer une version française. L’import reste disponible tout de suite.',
  'pgn.batchProgress': '{{done}} / {{total}} commentaires',
  'pgn.exportOriginal': 'Exporter l’original',
  'pgn.exportFrench': 'Exporter avec commentaires français',
  'pgn.exportBilingual': 'Exporter bilingue',
  'pgn.languageUnknown': 'Langue indéterminée — original conservé',
  'pgn.cancelBatch': 'Annuler la traduction',
  'pgn.resumeBatch': 'Reprendre la traduction',
  'pgn.offlineQueued': 'Hors ligne — la traduction reprendra lorsque le service sera disponible.',
  'pgn.catchupHint': 'Des PGN importés n’ont pas encore de version française de leurs commentaires.',
  'pgn.alreadyFrench': 'Commentaires déjà en français.',
  'speech.micDenied': 'Microphone refusé. Tu peux autoriser l’accès dans les réglages.',
  'speech.micUnavailable': 'La reconnaissance vocale n’est pas disponible.',
  'speech.unavailableBrowser':
    'La reconnaissance vocale n’est pas disponible dans ce navigateur. Utilise Chrome/Edge, ou saisis le coup au clavier.',
  'speech.micDeniedBrowser': 'Permission microphone refusée. Autorise le micro dans le navigateur.',
  'speech.micUnavailableDevice': 'Microphone indisponible sur cet appareil / navigateur.',
  'speech.micPermissionFailed': 'Impossible de demander la permission microphone.',
  'speech.startFailed': 'Échec du démarrage de la reconnaissance vocale.',
  'speech.unsupported': 'Reconnaissance vocale non supportée ici.',
  'speech.micError': 'Erreur micro : {{code}}',
  'speech.nothingRecognized': 'Rien d’utilisable reconnu. Réessaie.',
  'speech.offlineEngineMissing':
    'Cette version ne contient pas la dictée hors connexion. Le clavier reste disponible.',
  'speech.offlineEngineFailed':
    'La dictée hors connexion a échoué. Le clavier reste disponible.',
  'speech.offlineModelNeeded':
    'La dictée hors connexion a besoin du modèle {{lang}} ({{size}}). Le clavier reste disponible.',
  'speech.offlineModelRepairNeeded':
    'Le modèle {{lang}} est sur l’appareil mais pas encore prêt. Utilise Préparer — aucun nouveau téléchargement. Le clavier reste disponible.',
  'speech.voskDiagTitle': 'Diagnostic Vosk (Dev)',
  'speech.voskDiagRun': 'Lancer le diagnostic',
  'speech.voskDiagCopy': 'Copier le rapport',
  'speech.voskDiagCopied': 'Rapport Vosk copié',
  'speech.voskDiagMissing':
    'Le module natif Vosk est absent de cette version, ou trop ancien pour le diagnostic.',
  'speech.voskDiagBusy': 'Diagnostic en cours…',
  'speech.voskDiagWipe': 'Supprimer et réinstaller le modèle',
  'speech.voskDiagWipeDone':
    'Modèle {{lang}} effacé. Les autres données sont intactes. Réinstallation depuis l’APK en cours (hors ligne).',
  'speech.voskDiagWipeFailed':
    'Impossible d’effacer le modèle (module natif trop ancien). Réinstalle l’APK Preview.',
  'speech.offlineNoPosition':
    'La dictée a besoin de la position en cours. Le clavier reste disponible.',
  'speech.offlineConflict':
    'Plusieurs interprétations restent possibles. Précise le coup ou utilise le clavier.',
  'speech.repeatMove': 'Je n’ai pas compris, répète ton coup',
  'speech.dictationLanguage': 'Langue de dictée',
  'speech.dictationLanguageHint': 'Français : « cavalier f3 ». Anglais : « knight f3 ». Une seule langue est reconnue à la fois.',
  'speech.dictationActive': 'Dictée en {{lang}}',
  'speech.offlineDownloadTitle': 'Dictée hors connexion',
  'speech.offlinePrepareTitle': 'Préparation de la dictée',
  'speech.offlineDownloadBody':
    'Le modèle {{lang}} permet de dicter les coups sans réseau. Téléchargement : {{size}}. Environ {{installed}} une fois installé. Rien ne démarre sans ton accord.',
  'speech.offlinePrepareBody':
    'Préparation du modèle {{lang}} inclus dans l’application. Aucune connexion Internet n’est requise.',
  'speech.offlineRepairBody':
    'Le modèle {{lang}} est déjà sur l’appareil mais pas encore prêt. Une préparation locale suffit — aucun nouveau téléchargement.',
  'speech.offlineCellularTitle': 'Télécharger avec les données mobiles ?',
  'speech.offlineCellularBody':
    'Modèle {{lang}}, {{size}}. Cet accord ne vaut que pour ce téléchargement.',
  'speech.offlineWaitWifi': 'Attendre le Wi-Fi',
  'speech.offlineWaiting': 'En attente du Wi-Fi. Le modèle {{lang}} ({{size}}) reprendra tout seul.',
  'speech.offlineDownload': 'Télécharger',
  'speech.offlineRepair': 'Préparer',
  'speech.offlineCancel': 'Annuler',
  'speech.offlineRetry': 'Réessayer',
  'speech.offlineProgress': 'Téléchargement {{progress}} ({{percent}} %)',
  'speech.offlineProgressIndeterminate': 'En cours…',
  'speech.offlineVerifying': 'Vérification de l’intégrité…',
  'speech.offlineInstalling': 'Installation du modèle…',
  'speech.offlinePreparing': 'Préparation du moteur de dictée…',
  'speech.offlineReady': 'Modèle {{lang}} prêt. La dictée hors connexion est disponible.',
  'speech.offlineFailedNetwork': 'Le téléchargement a échoué. Le clavier reste disponible.',
  'speech.offlineFailedSpace': 'Espace insuffisant pour le modèle. Le clavier reste disponible.',
  'speech.offlineFailedIntegrity':
    'Le modèle téléchargé n’est pas utilisable. Le clavier reste disponible.',
  'speech.offlineFailedLoad':
    'Le modèle est présent mais le moteur n’a pas pu le charger. Réessaie la préparation. Le clavier reste disponible.',
  'speech.offlineFailedOffline':
    'Internet est nécessaire pour télécharger le modèle. Le clavier reste disponible.',
  'vision.answerUnrecognized': 'Non reconnu — réessaie (non compté).',
  'errors.folderParentMissing': 'Dossier parent introuvable.',
  'errors.systemFolderDelete': 'Ce dossier système ne peut pas être supprimé.',
  'game.exportOrAnalyze': 'Exporter ou analyser…',
  'game.exportNo': 'Non',
  'game.exportYes': 'Oui',
  'blind.reciteSequence': 'Récite la séquence à voix haute, coup par coup.',
  'puzzle.illegalHere': 'Illégal ici ({{detail}}). Non compté comme erreur de coup.',
  'activity.openingTraining': 'Entraînement du répertoire',
};

const en: Dict = {
  "sync.allCategories": "Multiple categories",
  "sync.audit": "Sync: {{passes}} passes; last pass: {{reads}} remote reads, {{pushes}} successful remote writes, {{applies}} attempted local applications.",
  "sync.auditReason": "Follow-up pass — {{category}}: {{reason}}.",
  "sync.reason.local_mutation": "local change reported during transfer",
  "sync.reason.remote_differs": "confirmed remote content still differs",
  "sync.reason.local_differs": "local content changed before application",
  "storage.incomplete": "Partial measurement or values changed during the scan; wait for writes to finish and run the diagnostic again.",
  "storage.openings": "Opening PGNs",
  "storage.games": "Analyses and games",
  "storage.translations": "PGN translations",
  "storage.queue": "Translation queue",
  "storage.mastery": "Opening learning",
  "storage.preferences": "Preferences",
  "storage.folderSheets": "Pedagogical sheets",
  "storage.profile": "Profile",
  "storage.openingQuiz": "Opening quizzes",
  "storage.moveNaming": "Move naming",
  "storage.playMove": "Play moves",
  "storage.blind": "Blind memory",
  "storage.puzzleHistory": "Puzzle history",
  "storage.puzzleStreaks": "Puzzle streaks",
  "storage.cultureHistory": "Culture history",
  "storage.cultureFeedback": "Culture feedback",
  "storage.endgames": "Endgame training",
  "storage.theoretical": "Theoretical endgames",
  "storage.continueLine": "Recite the line (anti-repeat)",
  "storage.enrichments": "Opening enrichments",
  "storage.reviewActivation": "Review line activation",
  "storage.openingStats": "Opening statistics",
  "storage.communityDownloads": "Community downloads",
  "storage.communityPendingDownloads": "Pending download counters",
  "storage.unmapped": "Unnamed category",
  "storage.size": "{{value}} KiB",
  "storage.total": "Measured physical values (approximate): {{size}}",
  "storage.shared": "Shared compressed blocks: {{size}}",
  "storage.backups": "Backups: {{count}}; metadata and legacy dedicated blocks: {{size}}",
  "storage.workspaces": "Workspaces: {{count}}; metadata and legacy dedicated blocks: {{size}}",
  "storage.blocks": "Blocks: {{count}}; referenced: {{referenced}}; unreferenced candidates: {{candidates}}",
  "storage.integrity": "Unreadable rows: {{unreadable}}; invalid roots: {{invalid}}",
  "storage.categories": "Logical category sizes (before compression)",
  "storage.unreadable": "cannot read",
  "storage.avatars": "Avatar caches and pending changes: {{size}}",
  "storage.guest": "Guest recovery copy: {{size}}",
  "storage.failure": "Last refused write: {{stage}}; {{kind}}; {{category}}; requested logical size: {{size}}",
  "storage.noFailure": "No refused write recorded since this startup.",
  "storage.recovery": "backup or workspace",
  "storage.limits": "Read only. Values exclude native SQLite pages, indexes and journals; actual free capacity is unknown. Blocks are shared: do not count them multiple times. Candidates may belong to interrupted recovery attempts: nothing will be deleted. The failure stage remains in memory until restart.",
  "storage.title": "Local storage diagnostic",
  "storage.causeHypothesis": "Anonymous hypothesis: {{code}}; estimated fill vs Preview 32 MiB ceiling: {{fill}}",
  "storage.causeBodies": "PGN body soft-shards: {{count}}; {{size}}",
  "storage.causeStatsBatches": "Statistics batch docs: {{count}}; {{size}}",
  "storage.causeCandidates": "Unreferenced candidate blocks: {{size}}",
  "storage.physicalSubtitle": "Physical measurement, read only",
  "storage.physicalNote": "This diagnostic measures SQLite databases, WAL and SHM files, free space, inventory, integrity, connections and backups. An unreadable value is marked unavailable. Nothing is deleted.",
  "storage.runDiagnostic": "Run physical diagnostic",
  "storage.copyReport": "Copy report",
  "storage.copyConfirmed": "Report copied",
  "storage.exportReport": "Export anonymized report",

  "cloud.quotaPaused": "Local storage is full: automatic retries are paused. Data is retained. Do not clear it; after verified recovery, use Sync now to retry.",
  "cloud.storageDiagnostics": "Storage diagnostics (read only)",
  "cloud.storageDiagnosticsUnavailable": "Storage diagnostics are incomplete or unavailable. No data was deleted.",
  "cloud.errorLocalSize": "Android storage cannot read an oversized local document. Your data is retained. Sign-out stays blocked until the local copy can be verified.",
  "cloud.errorLocalQuota": "Local storage is full or its limit has been reached. Your data is retained. Free space without clearing AnyChess data, then retry.",
  "cloud.errorLocalStorage": "The local save could not be verified. Your data is retained. Retry; do not reset app data.",
  "cloud.errorRevisionSchema": "The sync server is missing the required revision column. Your changes stay local. The server schema needs checking.",
  "cloud.errorRevisionConflict": "Server data changed during transfer. Your local changes are retained. Retry sync.",
  "cloud.errorRemotePermission": "The server denied access to this account’s documents. Local data is retained. Check the session and access configuration.",
  "cloud.errorRemoteService": "The sync service failed or returned an unexpected response. Local data is retained. Retry later.",
  'account.avatarChoose': 'Choose an avatar',
  'account.avatarDragHint': 'Drag the photo to frame it, then adjust the zoom.',
  'account.avatarResetCrop': 'Center and reset zoom',
  'account.avatarSaveFailed': 'The avatar could not be saved. Your previous avatar is kept. Try again.',
  'profil.chessInformation': 'MY CHESS PROFILE',
  'profil.editIdentity': 'Edit username',
  'profil.accountShortcut': 'View my account and sync status',
  'profil.accountHint': 'Find your email address, connection, sync status and account actions here.',
  'profil.notProvided': 'Not provided',
  'profil.yearsTwentyPlus': '20+',
  'profil.saveFailed': 'The change could not be saved. Your previous information is kept.',
  'profil.avatarFor': 'Avatar for {{name}}',
  'account.avatarMoveLeft': 'Move photo left',
  'account.avatarMoveRight': 'Move photo right',
  'account.avatarMoveUp': 'Move photo up',
  'account.avatarMoveDown': 'Move photo down',
  'account.avatarZoomOut': 'Zoom out',
  'account.avatarZoomIn': 'Zoom in',
  'nav.generalMenu': 'Main menu',
  'nav.userSignIn': 'User · Sign in',
  'nav.userAccount': 'User · My account',
  'nav.home': 'Home',
  'nav.records': 'Records',
  'nav.profil': 'Profile',
  'nav.utilisateur': 'User',
  'nav.parametres': 'Settings',
  'common.back': 'Back',
  'files.export': 'PGN / FEN export',
  'files.chooseAction': 'Save a file, share its text, or copy the content. Sharing text does not guarantee that a file is saved.',
  'files.save': 'Save a file',
  'files.copy': 'Copy content',
  'files.share': 'Share text',
  'files.saved': 'The file was written to the selected folder.',
  'files.downloadStarted': 'Download started. Check your browser downloads.',
  'files.copied': 'Content copied.',
  'files.sharedText': 'Text handed to Android sharing. Check receipt in the chosen app; no saved file is confirmed.',
  'files.unavailable': 'This action is unavailable in this client. Saving an Android file requires ExponentFileSystem and its SAF APIs. You can retry, copy the content or share its text.',
  'files.failed': 'The operation failed. Your data is preserved. Retry or choose another action.',
  'files.retry': 'Retry / another action',
  'files.savePgn': 'Save PGN file',
  'files.saveFen': 'Save FEN file',
  'files.sharePgn': 'Share PGN text',
  'files.shareFen': 'Share FEN text',
  'files.tooLarge': 'File too large (8 MB per file, batch limited to 16 million characters).',
  'files.empty': 'Empty file.',
  'files.unreadable': 'Unreadable file or missing file-reading API. Retry from Downloads or make the file available offline.',
  'files.invalidPgn': 'Invalid PGN game.',
  'files.fileLimit': 'Choose up to {{count}} files; no file is imported without your selection.',
  'files.importSummary': 'Import summary',
  'files.imported': '{{count}} game(s) loaded or imported, {{failed}} failure(s).',
  'files.duplicates': 'In openings, an existing filename receives a suffix: no previous file is replaced.',
  'files.changeSelection': 'Change game selection',
  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.confirm': 'Confirm',
  'common.validate': 'Confirm',
  'common.reset': 'Reset',
  'common.erase': 'Clear',
  'common.save': 'Save',
  'common.yes': 'Yes',
  'common.no': 'No',
  'common.continue': 'Continue',
  'common.retry': 'Try again',
  'common.newGame': 'New game',
  'common.restart': 'Restart',
  'common.return': 'Back',
  'common.loading': 'Loading…',
  'common.error': 'Error',
  'common.correct': 'Correct',
  'common.incorrect': 'Incorrect',
  'common.white': 'White',
  'common.black': 'Black',
  'common.whites': 'White',
  'common.blacks': 'Black',
  'common.random': 'Random',
  'common.start': 'Start',
  'common.selectAll': 'Select all',
  'difficulty.debutant': 'Beginner',
  'difficulty.confirme': 'Intermediate',
  'difficulty.expert': 'Expert',
  'difficulty.grandMaitre': 'Grandmaster',
  'game.repeat': 'Repeat',
  'game.undoAction': 'Undo',
  'game.summary': 'Summary',
  'game.newShort': 'New',
  'game.abandonShort': 'Resign',
  'game.quitExerciseShort': 'Leave exercise',
  'game.quitTrainingShort': 'Leave training',
  'game.youPlay': 'You play:',
  'openings.noPgnFiles': 'No PGN files',
  'openings.pgnFileCount': '{{count}} PGN file(s)',
  'openings.mixedTitle': 'Repertoires to mix',
  'openings.launchGame': 'Start a game',
  'openings.repertoireNamed': 'Repertoire: {{name}}',
  'openings.playModalHint':
    'The board orientation follows the side saved for this repertoire.\n\nThe opponent follows your repertoire while you stay in theory. When you leave it, Stockfish takes over.',
  'openings.review': 'Review my repertoire',
  'openings.reviewHint':
    'Recite the line across one or more repertoires — orientation follows each line’s side.',
  'openings.reviewAll': 'Review all',
  'openings.reviewWhite': 'Review White',
  'openings.reviewBlack': 'Review Black',
  'openings.learn': 'Learning',
  'openings.learnHint':
    'Study each opening separately, with comments and variations.',
  'openings.managePgn': 'Import / manage my PGNs',
  'openings.manageTitle': 'My opening PGNs',
  'openings.hubLead':
    'Work your openings repertoire, then practice finding the right moves.',
  'openings.hubLibraryLoading': 'Loading repertoire…',
  'openings.hubMyOpenings': 'Opening repertoire',
  'openings.hubReviewCta': 'Review repertoire',
  'openings.hubReviewModes': 'Intelligent · Manual · Random',
  'openings.hubLearnDiscover': 'Discover my lines',
  'openings.hubProgressTitle': 'Progress',
  'openings.hubProgressHint': 'My knowledge',
  'openings.hubTreeExplore': 'Explore my variants',
  'openings.hubMyRepertoire': 'My repertoire',
  'openings.hubMyRepertoireHint': 'Manage my PGNs',
  'openings.hubAnalyzeGames': 'Analyze my games',
  'openings.hubAnalyzeGamesHint': 'Compare to repertoire',
  'openings.hubCommunityShared': 'Shared repertoires',
  'openings.strategyIntelligentShort': 'Intelligent',
  'openings.strategyManualShort': 'Manual',
  'openings.reviewLinesToWork': 'Lines to work on',
  'openings.reviewSelectAtLeastOne': 'Select at least one line',
  'openings.reviewShowAllLines': 'Show all {{count}} lines',
  'openings.reviewReasonDue': 'Due for review',
  'openings.reviewReasonConsolidate': 'To consolidate',
  'openings.reviewReasonFrequent': 'Frequent error',
  'openings.reviewReasonNew': 'Newly activated line',
  'openings.reviewReasonManual': 'Manual selection',
  'openings.reviewReasonRandom': 'Random pick',
  'openings.hubManageShort': 'My PGNs',
  'openings.hubManageHint': 'Import and organize',
  'openings.hubSummaryFolders': '{{count}} folders',
  'openings.hubSummaryFiles': '{{count}} files',
  'openings.hubSummaryWhite': 'White: {{count}}',
  'openings.hubSummaryBlack': 'Black: {{count}}',
  'openings.hubReviewHint': 'Find the right moves from your repertoire.',
  'openings.strategyTitle': 'How to pick lines?',
  'openings.strategyRandom': 'Random',
  'openings.strategyIntelligent': 'Smart review',
  'openings.strategyFrequentErrors': 'Frequent errors',
  'openings.strategyManual': 'Manual',
  'openings.strategyDescRandom': 'Pick lines at random while balancing repertoire folders.',
  'openings.strategyDescIntelligent':
    'Prioritize due or fragile lines and mix in a few new ones.',
  'openings.strategyDescFrequentErrors':
    'Focus on lines where you make the most mistakes (or still-fragile ones if you have no history yet).',
  'openings.strategyDescManual': 'Choose yourself which lines you want to work on.',
  'openings.sessionLengthTitle': 'Session length',
  'openings.sessionLengthN': '{{count}} lines',
  'openings.sessionLengthFree': 'Free',
  'openings.revisionNoneDue':
    'You’re up to date! Use this session to consolidate your openings.',
  'openings.revisionAllNew':
    'Brand-new repertoire — this session starts with fresh lines.',
  'openings.revisionNoLines': 'No lines available for this strategy.',
  'openings.revisionManualEmpty':
    'Select at least one line from the list below, then start again.',
  'openings.revisionPlanReady': 'Session ready: {{count}} / {{available}} lines.',
  'openings.manualSelectHint': 'Tick the PGNs to include, then start an exercise.',
  'openings.masteryStatusNew': 'New',
  'openings.masteryStatusFragile': 'Fragile',
  'openings.masteryStatusLearning': 'Learning',
  'openings.masteryStatusMastered': 'Mastered',
  'openings.masteryStatusDue': 'Due',
  'openings.adaptiveMasteryMeta': '{{mode}} · {{status}} · {{percent}}%',
  'openings.masteryModeReview': 'Review',
  'openings.masteryModeRecite': 'Recite',
  'openings.masteryModePlay': 'Play',
  'openings.masteryUnevaluated': '{{mode}} · New',
  'openings.statsTitle': 'Repertoire progress',
  'openings.statsSubtitle': 'Knowledge, progress and weak spots',
  'openings.statsPeriod.7d': '7 days',
  'openings.statsPeriod.30d': '30 days',
  'openings.statsPeriod.90d': '90 days',
  'openings.statsPeriod.all': 'All time',
  'openings.statsSide.all': 'All colours',
  'openings.statsSide.white': 'White',
  'openings.statsSide.black': 'Black',
  'openings.statsMode.all': 'All modes',
  'openings.statsMode.play': 'Play',
  'openings.statsMode.recite-line': 'Recite',
  'openings.statsMode.review': 'Review',
  'openings.statsAllTags': 'View all tags',
  'openings.statsTagSearch': 'Search tags',
  'openings.statsScopeFavorites': 'Favorites',
  'openings.statsWorkDue': 'Review ({{count}})',
  'openings.statsWorkConsolidate': 'Consolidate ({{count}})',
  'openings.statsShowPosition': 'View position',
  'openings.statsWorkDifficulty': 'Revisit a difficult move',
  'openings.statsWorkLearn': 'Keep learning',
  'openings.statsWorkDiscover': 'Discover a line',
  'openings.statsHistoricalMoves': 'Board visibility unknown for {{count}} historical moves.',
  'openings.statsLastDatedPoint': 'Last dated point · {{discovered}} discovered · {{acquired}} acquired',
  'openings.statsUnknownModality': 'Unknown modality',
  'openings.statsAttemptPositions': 'Positions to revisit',
  'openings.statsRecentErrors': 'Recent mistakes',
  'openings.statsSortMenu': 'Sort lines',
  'openings.statsAllStates': 'All states',
  'openings.statsFiltersReset': 'Default filters',
  'openings.statsSectionOverview': 'Overview',
  'openings.statsSectionProgress': 'Progress',
  'openings.statsSectionLines': 'Repertoire lines',
  'openings.statsSectionWeak': 'Difficulties',
  'openings.statsMasteryModeHint': 'Knowledge shown for: {{mode}}',
  'openings.statsMetricLines': 'Lines',
  'openings.statsMetricWorked': 'Distinct lines trained',
  'openings.statsMetricNew': 'Never evaluated',
  'openings.statsMetricMastered': 'Mastered',
  'openings.statsMetricLearning': 'Learning',
  'openings.statsMetricFragile': 'Fragile',
  'openings.statsMetricDue': 'Due',
  'openings.statsMetricSessions': 'Completed exercises',
  'openings.statsMetricMoves': 'Evaluated moves',
  'openings.statsMetricTime': 'Training time',
  'openings.statsMetricFirstTry': 'First-try success',
  'openings.statsMetricAutonomous': 'Autonomous success',
  'openings.statsResetTitle': 'Reset statistics?',
  'openings.statsResetBody': 'This affects {{count}} line(s). Mastery and due dates will be cleared. Openings, annotations, favorites and folders are kept. Irreversible.',
  'openings.statsResetAll': 'Reset all opening stats',
  'openings.statsResetLine': 'Reset this line',
  'openings.statsResetFolder': 'Reset stats for this folder',
  'openings.statsModeCompareTitle': 'Mode comparison',
  'openings.statsModeCompareMeta': 'First try {{firstTry}} · autonomous {{autonomous}} · {{sessions}} sessions · {{moves}} moves',
  'openings.statsChartAutonomous': 'Autonomous success rate',
  'openings.statsChartTime': 'Training time (minutes)',
  'openings.statsPeriodPerfHint': 'Rates and sessions: performance measured in the selected period.',
  'openings.statsCurrentMasteryHint': 'Mastery distribution: unified current repertoire state, independent of the period.',
  'openings.statsHistoryMasteryHint': 'Mastery curves are reconstructed only from events known up to each date.',
  'openings.statsModeUnavailable': 'unavailable',
  'openings.statsFenBefore': 'Position: {{fen}}',
  'openings.statsFenUnavailable': 'Position not reconstructible.',
  'openings.statsHistoryMore': 'Load more ({{shown}}/{{total}})',
  'openings.statsEmptyRepertoire': 'No openings in this scope.',
  'openings.statsEmptyTraining': 'No training in the selected period.',
  'openings.statsEmptyBucketHint': 'Days without training leave a gap in the chart (≠ 0%).',
  'openings.statsNavSection': 'Navigation',
  'openings.statsPeriodSection': 'Analysed period',
  'openings.statsRepertoireSection': 'Repertoire filters',
  'openings.statsMasteryCurrent': 'Current knowledge',
  'openings.statsPeriodPerformance': 'Performance in period',
  'openings.statsAllFolders': 'All folders',
  'openings.statsTagsLabel': 'Tags',
  'openings.statsRefreshing': 'Updating…',
  'openings.statsMetricMasteryScore': 'Mastery score',
  'openings.statsMetricPeriodEvolution': 'First-try evolution',
  'openings.statsBoardBlindTitle': 'With or without board',
  'openings.statsBoardBlindHint': 'First-try success comparison between Play (with board) and Recite (without board).',
  'openings.statsBoardBlindWithBoard': 'With board',
  'openings.statsBoardBlindWithoutBoard': 'Without board',
  'openings.statsBoardBlindVolume': '{{count}} moves',
  'openings.statsBoardBlindInsufficient': 'Not enough data to compare (minimum {{min}} evaluated moves on each side).',
  'openings.statsBoardBlindEmpty': 'No moves classified with or without a board for this period.',
  'openings.statsBoardBlindReviewUnclassified':
    '{{count}} move(s) from legacy “Review” sessions cannot be classified with/without a board. New Play/Recite sessions launched from Review are split correctly.',
  'openings.statsBoardBlindOneSided':
    'Data exists on only one side — comparison stays unavailable (minimum {{min}} moves on each side).',
  'openings.statsBoardBlindUnclassifiedVolume': '{{count}} historical unclassified move(s) (unknown modality)',
  'openings.statsMetricPeriodEvolutionHint':
    'Percentage-point gap in first-try rate between the first and last non-empty bucket of the period.',
  'openings.statsBoardBlindEqual': 'Your success rate is equivalent with or without a board.',
  'openings.statsBoardBlindBoardHigher': 'Your success rate is {{points}} points higher with a board.',
  'openings.statsBoardBlindBlindHigher': 'Your success rate is {{points}} points higher without a board.',
  'openings.statsMyRepertoire': 'My repertoire',
  'openings.statsKnowledgeTitle': 'My knowledge state',
  'openings.statsKnowledgeHint': 'Exclusive partition of every line in scope — including lines inactive for review.',
  'openings.statsActivatedReview': 'Activated for review',
  'openings.statsActivationVsKnowledge': 'Review activation is independent from knowledge.',
  'openings.statsActivationUnavailable':
    'Activation unavailable — store not loaded or not migrated. No line is counted as activated.',
  'openings.statsActivationUnavailableShort': 'activation unavailable',
  'openings.statsByOpening': 'By opening',
  'openings.statsByOpeningHint':
    'Every folder and subfolder in scope — expand to browse, tap to filter lines.',
  'openings.statsByOpeningSeeAll': 'See every repertoire line',
  'openings.statsOpeningLineCount': '{{count}} lines',
  'openings.statsOpeningAcquired': '{{count}} acquired lines · {{percent}} %',
  'openings.statsOpeningActivated': '{{count}}/{{total}} activated',
  'openings.statsLastActivity': 'Last activity · {{when}}',
  'openings.statsLinkTraining': 'Open My training',
  'openings.statsWhatToWorkHint': 'Shortcuts to lines to work — detailed recommendations stay in My training.',
  'openings.statsPerformancesTitle': 'My performances',
  'openings.statsPerformancesHint': 'Indicators for the selected period (numerators / denominators).',
  'openings.statsModeComparison': 'Play and Recite',
  'openings.statsModeComparisonHint': 'First-try success by mode — SRS due dates stay mode-specific.',
  'openings.attemptBifurcationTitle': 'Variant and credit',
  'openings.attemptCreditMode': 'Pedagogical credit: {{mode}}',
  'openings.attemptCreditFull': 'Line fully evaluated.',
  'openings.attemptCreditPartial': 'Partial evaluation after transposition.',
  'openings.attemptCreditPartialFromPly': 'Credit from half-move {{ply}}.',
  'openings.attemptCreditWithheld': 'No review credit.',
  'openings.attemptStartLine': 'Starting line',
  'openings.attemptWorkedLine': 'Line actually worked',
  'openings.attemptVariantSwitches': 'Variant changes',
  'openings.attemptVariantSwitchRow': 'Half-move {{ply}} · {{from}} → {{to}} ({{via}})',
  'openings.attemptViaTransposition': 'transposition',
  'openings.attemptViaContinuation': 'continuation',
  'openings.statsAcquiredHero': 'Acquired repertoire — {{acquired}}/{{total}} lines',
  'openings.statsMetricAcquired': 'Acquired',
  'openings.statsMetricConsolidate': 'Needs consolidation',
  'openings.statsMetricUnworked': 'Never worked',
  'openings.statsMetricPerfectAttempts': 'Error-free completed exercises',
  'openings.statsNoDataYet': 'No data yet',
  'openings.statsTodayWork': 'What to work on now?',
  'openings.statsTodayWorkHint': 'Independent categories — do not add them up.',
  'openings.statsFrequentErrorsCurrent': 'Frequent errors',
  'openings.statsFrequentErrorsHint': 'Positions missed on at least 3 distinct presentations.',
  'openings.statsFrequentErrorMeta': '{{errors}} errors on {{presentations}} presentations',
  'openings.statsFrequentErrorCurrent': 'Current difficulty',
  'openings.statsFrequentErrorCorrected': 'Corrected',
  'openings.statsFrequentErrorStale': 'No recent presentation',
  'openings.statsChartAcquisitions': 'Acquisition progress',
  'openings.statsChartPerfectAttempts': 'Error-free completed exercises',
  'openings.statsAcquisitionProgressHint': 'Chronological ledger replay — no extrapolation.',
  'openings.statsActivityUnitHint': 'Unit: completed sessions per period.',
  'openings.statsHelpTitle': 'How are my statistics calculated?',
  'openings.statsHelpStates': 'Four exclusive states: Unworked, Learning, Acquired, Needs consolidation.',
  'openings.statsHelpAcquire': 'A line becomes acquired after 3 full autonomous successes at least 18h apart, with no reveal or assistance.',
  'openings.statsHelpLose': 'An acquired line needs consolidation after ≥2 hard presentations in its last 5. A single miss is not enough. An SRS delay does not drop acquisition.',
  'openings.statsHelpReconsolidate': 'After consolidation, one independent full autonomous success restores Acquired and starts a new cycle (no oscillation on old errors).',
  'openings.statsHelpDueVsAcquired': 'Acquired is pedagogical mastery. Due (SRS) is orthogonal: an acquired line can also be due.',
  'openings.statsHelpPerfectRate': 'Error-free exercises = perfect attempts ÷ completed evaluable attempts (e.g. 1/10 = 10%).',
  'openings.statsHelpFirstTry': 'First-try correct moves: each presented position counts once per presentation.',
  'openings.statsHelpFrequentErrors': 'A frequent difficulty needs ≥3 presentations with an error. Current if one of the last two failed; corrected if both last two were clean.',
  'openings.statsHelpDiscovered': 'Discoveries describe the current state of your repertoire. Lines trained are those where you played moves during the selected period. Undated earlier discoveries still count in the current total.',
  'openings.statsHelpVisualHistory': 'History shows finished evaluable exercises in four colors (perfect, after correction, with help, with revelation). Each tile represents one attempt on a line. A pause symbol indicates an interruption and a question mark indicates an unknown result.',
  'openings.statsHelpPeriodCompare': 'Comparison uses the selected period versus the previous window of equal length, with the same filters. Rate gaps are percentage points (50% → 60% = +10 points).',
  'openings.statsHelpActivityCalendar': 'Colour reflects the number of sessions with activity. A session can contain several attempts. Its duration is counted once.',
  'openings.statsHelpLowSample': '“Few data” flags a sample too small to interpret a rate (<10 exercises for perfect rate, <30 positions for first-try). It is not a statistical guarantee.',
  'openings.statsDiscoveredHero': 'Discovered repertoire — {{discovered}}/{{total}} lines',
  'openings.statsSoonAcquiredTitle': 'Lines nearly acquired',
  'openings.statsSoonAcquiredMeta': '{{count}} lines nearly acquired — one last validation needed',
  'openings.statsSoonAcquiredEligible': '{{count}} eligible now',
  'openings.statsSoonAcquiredWaiting': '{{count}} waiting for the 18h gap',
  'openings.statsVisualHistoryTitle': 'My recent attempts',
  'openings.lineVisualHistoryTitle': 'Recent attempts',
  'openings.statsVisualHistorySummary': '{{percent}}% — {{perfect}} perfect exercises out of {{total}}',
  'openings.statsVisualHistoryScope': 'Completed evaluable exercises for the selected scope and period (oldest to newest).',
  'openings.statsVisualCellPerfect': 'Perfect exercise (no help or error)',
  'openings.statsVisualCellImperfect': 'Completed with error, help, or reveal',
  'openings.statsVisualOpenLine': 'Open line',
  'openings.statsPeriodCompareTitle': 'Comparison with previous period',
  'openings.statsPeriodCompareHint': 'Same duration, same filters. A drop may reflect harder openings.',
  'openings.statsDeltaPoints': '{{sign}}{{points}} points',
  'openings.statsDeltaCount': '{{sign}}{{count}}',
  'openings.statsPeriodCompareNone': 'No comparable previous period.',
  'openings.statsActivityCalendarTitle': 'My activity',
  'openings.statsActivityCalendarHint': 'Color reflects the number of sessions with activity.',
  'openings.statsActivityMonth': 'Month',
  'openings.statsActivityYear': 'Year',
  'openings.statsActivityYesterday': 'Yesterday',
  'openings.statsActivityToday': 'Today',
  'openings.statsActivityMonthLabel': '{{month}}/{{year}}',
  'openings.statsActivityMonthSummary': '{{active}}/{{elapsed}} days · {{exercises}} sessions · {{lines}} lines',
  'openings.statsActivityYearSummary': '{{active}} active days · {{exercises}} sessions',
  'openings.statsActivityLegendNone': '0',
  'openings.statsActivityLegendLow': '1–5',
  'openings.statsActivityLegendMid': '6–11',
  'openings.statsActivityLegendHigh': '12–19',
  'openings.statsActivityLegendMax': '20+',
  'openings.statsActivityFutureDay': 'Upcoming day',
  'openings.statsActivityEmptyDay': 'No training that day.',
  'openings.statsActivityDayMeta': 'Sessions {{activity}} · Attempts {{attempts}} · Finished exercises {{completed}} · Interruptions {{interrupted}} · Perfect {{perfect}} · Lines {{lines}}',
  'openings.statsActivityOpenHistory': 'Open detailed history',
  'openings.statsEmptyTrainingHint': 'Your repertoire is ready. The four states will fill in as soon as you train.',
  'openings.statsEmptyStatesExplain': 'Unworked → Learning (3 validations 18h apart) → Acquired. Needs consolidation appears only after acquisition.',
  'openings.lineValidationWaiting': 'Next independent validation possible after {{when}} (18h gap).',
  'openings.lineModalityUntrained': 'Not trained in this modality',
  'openings.lineVisualHistoryScope': 'On the last {{total}} completed evaluable attempts for this line.',
  'openings.linePerfectOnStrip': 'Full success: {{perfect}}/{{total}} — {{percent}}%',
  'openings.lineFirstTryOnStrip': 'First-try correct moves: {{num}}/{{den}}',
  'openings.statsFolderPedagogyTitle': 'By opening / folder',
  'openings.statsFolderPedagogyMeta': '{{acquired}}/{{total}} lines acquired — {{percent}}%',
  'openings.statsLimitedHistoricalData': 'Limited historical data',
  'openings.statsModalityTitle': 'With and without board',
  'openings.statsModalityUnclassifiedSessions':
    '{{count}} recorded training(s) — modality unknown.',
  'openings.linePerfTitle': 'My performance',
  'openings.linePerfFirstTry': 'Correct moves on first try',
  'openings.linePerfPerfect': 'Fully successful exercises',
  'openings.lineValidationExplain':
    'Three perfect successes at least 18 hours apart.',
  'openings.lineValidationProgress': '{{count}}/{{needed}} independent validations',
  'openings.lineAcquiredLabel': 'Acquired',
  'openings.lineFrequentEmpty': 'No frequent errors identified yet.',
  'openings.lineFrequentMeta':
    '{{errors}} error presentation(s) of {{presentations}} evaluable · last {{when}}',
  'openings.statsBeginnerAcquisitionHint':
    'Your first acquisitions need several spaced training sessions.',
  'openings.statsWhatToWorkNow': 'What to work on now?',
  'openings.statsNoRevisionScheduled': 'No revision scheduled for now.',
  'openings.statsMetricDistinctLines': 'Distinct lines trained',
  'openings.statsMetricCompletedExercises': 'Completed exercises',
  'openings.statsOpenByOpening': 'See stats by opening',
  'openings.statsBoardBlindUnclassifiedSessions':
    '{{count}} recorded training(s) — unknown modality.',
  'openings.exerciseResultPerfect': 'Perfect',
  'openings.exerciseResultCorrected': 'After correction',
  'openings.exerciseResultAssisted': 'With help',
  'openings.exerciseResultRevealed': 'With revelation',
  'openings.exerciseResultInterrupted': 'Interrupted',
  'openings.statsModalityPartialSample': 'partial sample (unfinished attempts)',
  'openings.statsChartAcquisitionsHint': 'Known historical repertoire state (no extrapolation).',
  'openings.statsNoAcquiredYet': 'No acquired line yet.',
  'openings.statsProgressAxisHintLocal': 'Scale 0–100% · local dates · gaps = no training',
  'openings.statsChartExerciseQuality': 'Exercise quality',
  'openings.statsChartExerciseQualityHint': 'Finished evaluable exercises by category (not interruptions).',
  'openings.statsMetricDiscoveredShort': 'Discovered',
  'openings.statsRepertoireNowHint': 'Current repertoire state (independent of the period).',
  'openings.statsPeriodScopeHint': 'Performance over the selected period.',
  'openings.statsCalendarActivityLabel': 'Sessions with activity',
  'openings.statsCalendarCompletedLabel': 'Finished evaluable exercises',
  'openings.statsNoDifficultiesTitle': 'No recurring difficulties',
  'openings.statsNoDifficultiesHint':
    'A difficulty appears after missing the same position on 3 distinct presentations. Keep going — one-off mistakes stay in attempt details.',
  'openings.statsActivityDayDuration': 'Training time: {{duration}}',
  'openings.exerciseResultInsufficient': 'Insufficient data',
  'openings.exerciseHistoryOldest': 'Oldest',
  'openings.exerciseHistoryNewest': 'Newest',
  'openings.exerciseUnaidedRate': 'Finished without help (perfect + after correction)',
  'openings.exercisePerfectRate': 'Perfect exercises',
  'openings.exerciseFirstTryRate': 'Correct moves on first try',
  'openings.exerciseCountsMoves': '{{num}}/{{den}} moves',
  'openings.exerciseCountsExercises': '{{num}}/{{den}} exercises',
  'openings.exerciseCountsPerfectLow': '{{num}} perfect exercise(s) out of {{den}}',
  'openings.attemptDetailTitle': 'Attempt detail',
  'openings.attemptDetailUnavailable': 'Detail unavailable for this older exercise.',
  'openings.attemptYourMove': 'Your move: {{san}}',
  'openings.attemptExpectedMove': 'Expected move: {{san}}',
  'openings.attemptReviewErrors': 'Review my {{count}} errors',
  'openings.attemptNoErrors': 'No recorded errors.',
  'openings.feelingPrompt': 'How did this line feel?',
  'openings.feelingHard': 'Hard',
  'openings.feelingHesitant': 'Hesitant',
  'openings.feelingComfortable': 'Comfortable',
  'openings.feelingHint': 'Optional — does not affect mastery.',
  'openings.feelingNone': 'Not set',
  'openings.lineValidationsLeft': 'One more perfect success to acquire this line.',
  'openings.lineLastAttemptsTitle': 'My last 10 attempts',
  'openings.lineDifficultiesTitle': 'My difficulties',
  'openings.lineMissedMeta': 'Missed {{errors}} times in {{presentations}} presentations',
  'openings.statsHelpExerciseResults': 'Four exclusive results: perfect, after correction, with help, with revelation (priority revelation > help > correction > perfect).',
  'openings.statsHelpUnaidedRate': 'Finished exercises without hint or reveal (perfect + after correction) / evaluable finished exercises.',
  'openings.wellPlayed': 'Well played!',
  'openings.continueTraining': 'Continue training',
  'openings.attemptErrorsLabel': 'Wrong moves',
  'openings.attemptMissedPositionsLabel': 'Missed positions',
  'openings.attemptHintsLabel': 'Hints',
  'openings.attemptRevealsLabel': 'Revealed moves',
  'openings.attemptFullSolutionYes': 'Full solution requested',
  'openings.attemptFullSolutionNo': 'No full solution requested',
  'openings.attemptFullSolutionUnavailable': 'Full solution · —',
  'openings.linePedagogyLearning':
    'Learning — {{count}} independent successes out of {{needed}}.',
  'openings.linePedagogyAcquired': 'Acquired — next review {{when}}.',
  'openings.linePedagogyConsolidate': 'Needs consolidation — repeated difficulties in recent reviews.',
  'openings.linePedagogyUnworked': 'Unworked — no pedagogical presentation yet.',
  'openings.statsBoardBlindCommonLines': 'Comparison limited to {{count}} shared lines to reduce difficulty bias.',
  'openings.statsProgressNotEnoughData': 'Not enough data yet',
  'openings.statsProgressAxisHint': 'Scale 0–100% · UTC dates · missing values = no activity',
  'openings.statsChartFirstTry': 'First-try success rate',
  'openings.statsChartSessions': 'Completed sessions',
  'openings.statsChartMastery': 'Average mastery (evaluated lines)',
  'openings.statsSearchPlaceholder': 'Search an opening…',
  'openings.statsSortName': 'Name',
  'openings.statsSortMasteryAsc': 'Mastery ↑',
  'openings.statsSortMasteryDesc': 'Mastery ↓',
  'openings.statsSortErrors': 'Errors',
  'openings.statsSortLast': 'Last trained',
  'openings.statsSortDue': 'Next due',
  'openings.statsSortSessions': 'Sessions',
  'openings.statsNoLines': 'No lines to show.',
  'openings.statsNoWeakPlies': 'No documented weak moves.',
  'openings.statsWeakMeta': '{{asked}} asks · {{wrong}} errors · {{reveal}} reveals · fragility {{fragility}}%',
  'openings.statsLowSample': 'Few data',
  'openings.statsTrainLine': 'View / train line',
  'openings.statsHistoryTitle': 'Recent sessions',
  'openings.statsHistoryMeta': '{{wrong}} errors · {{hints}} hints · {{reveal}} reveals',
  'openings.statsSession.completed': 'Completed',
  'openings.statsSession.abandoned': 'Abandoned',
  'openings.statsSession.interrupted': 'Interrupted',
  'openings.statsBuiltIn': 'Built in {{ms}} ms',
  'openings.statsLineTitle': 'Line detail',
  'openings.statsLineMissing': 'Line not found.',
  'openings.statsMasteryByMode': 'Knowledge by mode',
  'openings.statsForgottenPlies': 'Frequently forgotten moves',
  'openings.statsShortcuts': 'Shortcuts',
  'openings.statsShortcutStudy': 'Study this line',
  'openings.statsShortcutPlay': 'Play this line',
  'openings.statsShortcutRecite': 'Recite this line',
  'openings.statsNextDue': 'Next review: {{date}}',
  'openings.statsRecentTrained': 'Recently trained lines',
  'openings.statsRecentTrainedHint':
    'Your latest sessions — not a mastery ranking.',
  'openings.statsRecentEmpty':
    'No trained lines for the selected period or filters.',
  'openings.statsRecentFiltered':
    'Active filters may be hiding recent sessions.',
  'openings.statsRecentSeeAll': 'See all trained lines',
  'openings.statsRecentToday': 'Today',
  'openings.statsRecentYesterday': 'Yesterday',
  'openings.statsRecentFirstTry': '{{percent}}% first try',
  'openings.viewLineProgress': 'View progress for this line',
  'openings.lineProgressNone': 'You have not trained this line yet.',
  'openings.lineProgressNoneCta':
    'Start your first session with Play or Recite below.',
  'openings.lineProgressFirst':
    'First session recorded: {{percent}}% first-try success.',
  'openings.lineProgressFirstGeneric': 'First session recorded.',
  'openings.lineProgressUp':
    'You gained {{points}} points since your previous session.',
  'openings.lineProgressDown':
    'You lost {{points}} points since your previous session — keep consolidating.',
  'openings.lineProgressFlat': 'Stable result versus the previous session.',
  'openings.lineProgressTrend': 'Trend across your recent sessions.',
  'openings.lineProgressResults': 'Results',
  'openings.lineProgressMasteryVsSession':
    'Durable mastery (SRS) is distinct from a single session score.',
  'openings.lineProgressLastFirstTry': 'Last first try',
  'openings.lineProgressBestFirstTry': 'Best first try',
  'openings.lineProgressHistory': 'Training history',
  'openings.lineProgressNoHistory': 'No session recorded yet.',
  'openings.lineProgressWeakPlies': 'Moves to consolidate',
  'openings.lineProgressHideBoard': 'Hide board',
  'openings.lineProgressRetrain': 'Retrain this line',
  'openings.lineProgressLength': '{{count}} half-moves',
  'openings.lineProgressLastSession': 'Last session: {{date}}',
  'openings.lineProgressStatus.completed': 'Completed',
  'openings.lineProgressStatus.abandoned': 'Abandoned',
  'openings.lineProgressStatus.interrupted': 'Interrupted',
  'openings.lineProgressOpenStats': 'Stats',
  'openings.lineProgressSessionsHint': '{{count}} recent',
  'openings.lineProgressErrorsTotal': 'Total errors',
  'openings.lineProgressErrorsAvg': 'Average / session',
  'openings.lineProgressDueNow': 'Smart review due now',
  'openings.lineProgressNoDue': 'No smart review due date yet',
  'openings.hubStatsHint': 'Review knowledge, progress and difficulties.',
  'openings.treeTitle': 'Repertoire tree',
  'openings.treeSubtitle': 'Explore, train and extend your repertoire',
  'openings.hubTreeHint': 'Graphic and vertical views of your lines.',
  'openings.treeViewVertical': 'List',
  'openings.treeViewGraphic': 'Repertoire tree',
  'openings.treeEmptyForFilters': 'No openings match this side and the active filters. Check the side or reset the filters.',
  'openings.treeEmpty': 'No lines in this scope.',
  'openings.treeRoot': 'Start',
  'openings.treeLines': 'Lines',
  'openings.treeContinuations': 'Continuations',
  'openings.treeEnding': 'Line end',
  'openings.treeTransposition': 'transposition',
  'openings.treeTranspositions': 'Transpositions',
  'openings.treeUnevaluated': 'Unevaluated',
  'openings.treeSequence': 'Sequence',
  'openings.treeStats': 'Branch statistics',
  'openings.treeCreateVariant': 'Create a variation',
  'openings.treeGotoPath': 'Other path',
  'openings.treeBuiltIn': 'Tree: {{nodes}} nodes · {{ms}} ms',
  'openings.treePickLineTitle': 'Several lines involved',
  'openings.treePickLineBody': '{{count}} lines pass through this node. Choose which to use.',
  'openings.treeSkipped': '{{count}} line(s) could not be represented in the tree',
  'openings.treeWeakPlies': 'Weak moves',
  'openings.treeEditLine': 'Edit in the editor',
  'openings.treePrevNode': 'Previous node',
  'openings.treeNextNode': 'Continuation',
  'openings.treeStrategyTitle': 'Line selection',
  'openings.treeStrategyBody':
    '{{count}} lines on this branch. “Weak spots” targets this branch, not the whole repertoire.',
  'openings.treeStrategyManual': 'Manual',
  'openings.treeStrategyRandom': 'Random',
  'openings.treeStrategyIntelligent': 'Intelligent',
  'openings.treeStrategyWeak': 'Weak spots (branch)',
  'openings.treeLineSearch': 'Search for a line…',
  'openings.treeFolder': 'Folder',
  'openings.treeDisplayType': 'Display type',
  'openings.treeExploration': 'Exploration',
  'openings.treeByBranch': 'By branch',
  'openings.treeGlobalView': 'Global view',
  'openings.treeExploreByBranch': 'Explore by branch',
  'openings.manageHealthSubtitle': 'Duplicates and files to review',
  'openings.treeRepertoireSection': 'Displayed repertoire',
  'openings.treeAllFoldersSide': 'All folders for this side',
  'openings.treeTags': 'Tags',
  'openings.treeTagSearch': 'Search tags…',
  'openings.treeReadingStandard': 'Standard',
  'openings.treeReadingKnowledge': 'Knowledge',
  'openings.treeReadingDifficulty': 'Difficulties',
  'openings.treeDifficultySolid': 'Consistent success',
  'openings.treeDifficultyCaution': 'Occasional errors',
  'openings.treeDifficultyFrequent': 'Frequent errors',
  'openings.treeDifficultyUnknown': 'Never evaluated',
  'openings.treeFilterCamp': 'Side',
  'openings.treeFilterReadingMode': 'Reading mode',
  'openings.treeFilterPedagogicalPerimeter': 'Learning perimeter',
  'openings.treePerimeterAllLines': 'All lines',
  'openings.treePerimeterActivatedReview': 'Activated for review',
  'openings.treePerimeterNotActivated': 'Not activated',
  'openings.treePerimeterToDiscover': 'To discover',
  'openings.treePerimeterInLearning': 'In learning',
  'openings.treePerimeterToConsolidate': 'To consolidate',
  'openings.treePerimeterAcquired': 'Acquired',
  'openings.treePerimeterReviewDue': 'Due reviews',
  'openings.treePerimeterFrequentErrors': 'Frequent errors',
  'openings.treePerimeterEmpty': 'No line matches this learning perimeter.',
  'openings.treePerimeterAcquiredSummary': '{{acquired}}/{{total}} acquired',
  'openings.treeDifficultyFirstTryNone': '0% first-try errors',
  'openings.treeDifficultyFirstTryLow': '1–24% first-try errors',
  'openings.treeDifficultyFirstTryHigh': '≥25% first-try errors',
  'openings.treeDifficultyFirstTryUnknown': 'Unevaluated',
  'openings.treeWorkBranch': 'Work this branch',
  'openings.treeWorkBranchBody': '{{count}} line(s) in the selected perimeter.',
  'openings.treeWorkBranchEligible': 'Learning: {{learn}} · Review: {{review}}',
  'openings.treeTargetedLearn': 'Targeted learning',
  'openings.treeTargetedReview': 'Targeted review',
  'openings.treeTargetSelectionLabel': 'Selection',
  'openings.treeTargetSelectionAll': 'All lines',
  'openings.treeTargetSelectionConsolidate': 'To consolidate',
  'openings.treeTargetSelectionFrequent': 'Frequent errors',
  'openings.treeTargetSelectionUnworked': 'Never worked',
  'openings.treeTargetModeLabel': 'Mode',
  'openings.treeTargetModePlay': 'Play',
  'openings.treeTargetModeRecite': 'Recite',
  'openings.treeTargetStartsFromBeginning': 'Exercises start from the beginning of each line (no partial credit from this node).',
  'openings.treeSearchPlaceholder': 'Position, moves, variant or FEN',
  'openings.treeSearchKindOpening': 'Opening name',
  'openings.treeSearchKindFolder': 'Folder',
  'openings.treeSearchKindSan': 'Move sequence',
  'openings.treeSearchKindFen': 'Position (FEN)',
  'openings.treeSearchKindComment': 'Comment',
  'openings.treeSearchAndMore': '… and {{count}} more result(s)',
  'openings.treeAcquiredOfTotal': '{{acquired}} / {{total}} acquired',
  'openings.treeComments': 'Comments',
  'openings.treeCommentBefore': 'Before the move',
  'openings.treeCommentAfter': 'After the move',
  'openings.treeOpenCommentSource': 'Open in editor',
  'openings.treeMoveStats': 'Move statistics',
  'openings.treePresentations': 'Presentations',
  'openings.treeFirstTry': 'First try',
  'openings.treeHealthOpen': 'Health',
  'openings.treeHealthTitle': 'Repertoire health',
  'openings.treeHealthOk': 'No issues detected.',
  'openings.treeHealthMissingFolder': 'Orphan file — folder missing.',
  'openings.treeHealthEmptyPgn': 'Empty PGN.',
  'openings.treeHealthUnreadablePgn': 'Unreadable or invalid PGN.',
  'openings.treeHealthExactDuplicate': 'Exact duplicate of another PGN.',
  'openings.treeHealthInvalidFen': 'Invalid start FEN.',
  'openings.treeHealthIllegalMove': 'Illegal move in a variation.',
  'openings.treeFit': 'Fit',
  'openings.treeRecenter': 'Recenter',
  'openings.treeFullscreen': 'Fullscreen',
  'openings.treeExitFullscreen': 'Exit fullscreen',
  'openings.treeZoomIn': 'Zoom in',
  'openings.treeZoomOut': 'Zoom out',
  'openings.treeGoRoot': 'Start of opening',
  'openings.treePosition': 'Current position',
  'openings.treeNodeDetails': 'Node details',
  'openings.treeExpandBoard': 'Enlarge board',
  'openings.treeShortPrev': 'Previous',
  'openings.treeShortRoot': 'Start',
  'openings.treeFoldedContinuations': '{{count}} folded continuation(s)',
  'openings.treeCurrentMove': 'Current move',
  'openings.treePickContinuation': 'Several continuations — pick a move',
  'records.cat.openingTraining': 'Repertoire (training)',
  'records.cat.openingTrainingDesc': 'Play, Recite and Review statistics',
  'openings.hubLearnHint':
    'Browse your openings at your own pace, move by move.',
  'openings.reviewPoolSummary': 'Active PGNs · {{files}} files · {{lines}} lines',
  'openings.activePgnList': 'PGNs included in Review',
  'openings.noActivePgn':
    'No active PGN. Enable a folder and at least one PGN in the library.',
  'openings.folderActive': 'Active for Review',
  'openings.folderInactive': 'Inactive for Review',
  'openings.viewPgn': 'View / Study',
  'openings.changeSideConfirmTitle': 'Change side?',
  'openings.changeSideConfirmBody':
    'This PGN will move from a {{from}} folder to a {{to}} folder. Training orientation will follow the new folder.',
  'openings.noComment': 'No comment for this move.',
  'openings.tabComments': 'Comments',
  'openings.tabNotation': 'Notation',
  'openings.annotatePgn': 'Annotate / edit',
  'openings.annotateThisPgn': 'Annotate this PGN',
  'openings.createPgn': 'Create a PGN',
  'openings.importOpeningPgn': 'Import an opening PGN',
  'openings.importTitle': 'Import an opening PGN',
  'openings.importedToUnfiled': 'Imported into “Unsorted”.',
  'openings.systemFolder': 'System folder',
  'openings.unfiledHint':
    'Default destination. Move PGNs into a White or Black repertoire afterwards.',
  'openings.createOpeningPgn': 'Create an opening PGN',
  'openings.editOpeningPgn': 'Edit an opening PGN',
  'openings.createFolderFab': 'Folder',
  'openings.createFolderA11y': 'Create a new folder',
  'openings.saveToAnyChess': 'Save to AnyChess',
  'openings.exportPgn': 'Export PGN',
  'openings.exportTitle': 'Export openings',
  'openings.exportSummary': '{{count}} line(s) will be exported.',
  'openings.exportFormatIndependent': 'Independent lines',
  'openings.exportFormatIndependentHint':
    'Each opening becomes a distinct PGN game with its name and metadata.',
  'openings.exportFormatMultivariant': 'Multivariant PGN',
  'openings.exportFormatMultivariantHint':
    'Groups shared prefixes into nested variations when coherent.',
  'openings.exportConfirm': 'Export',
  'openings.exportRepertoire': 'Export repertoire',
  'openings.importConfirmTitle': 'Confirm import',
  'openings.importEditNames': 'Suggested names (editable)',
  'openings.importConfirmSummary':
    '{{games}} game(s) · {{lines}} line(s) · {{duplicates}} duplicate(s) · {{invalid}} invalid → {{destination}}',
  'openings.importConfirmAction': 'Import {{count}}',
  'openings.importDuplicatePolicy': 'Duplicates found',
  'openings.importDuplicatesSkip': 'Skip duplicates (recommended)',
  'openings.importDuplicatesImport': 'Import despite duplicates',
  'openings.importDuplicatesCancel': 'Cancel import',
  'openings.importSubfolderPerGame': 'Create a subfolder per PGN game',
  'openings.importInvalidDetail': 'Invalid branches:',
  'openings.importInvalidLine':
    'Game {{game}}, branch {{branch}}, move "{{move}}" — {{message}}',
  'openings.importDuplicateHint': '{{count}} duplicate(s) found in the destination or file.',
  'openings.importResultSummary':
    'Imported: {{imported}} · duplicates skipped: {{skipped}} · invalid: {{invalid}} → {{destination}}',
  'openings.importResultDetailed':
    '{{games}} PGN game(s) analyzed — {{lines}} line(s) imported — {{skipped}} duplicate(s) skipped — {{invalid}} invalid — {{failed}} failure(s) → {{destination}}',
  'openings.importNothingSaved':
    'No lines were saved. Check local storage, then retry.',
  'openings.importFailedTitle': 'Import failed',
  'openings.importMultivariantHint':
    'PGN variations and sub-variations are imported automatically. Choose the folder and color before confirming.',
  'openings.importTooLarge':
    'This file exceeds the import safety limit. Shrink it or import it in several batches.',
  'openings.importGameFolder': 'Game {{index}}',
  'openings.importRestoreMetaTitle': 'Restore AnyChess favorites and tags?',
  'openings.importRestoreMetaBody':
    'This PGN includes AnyChess metadata (favorites / tags). Apply them to the imported lines? Your chosen destination folder stays unchanged.',
  'openings.addComment': 'Add a comment',
  'openings.editComment': 'Edit the comment',
  'openings.deleteComment': 'Delete the comment',
  'openings.deleteVariation': 'Delete this variation',
  'openings.goParentLine': 'Back to the parent line',
  'openings.addAnnotation': 'Add an annotation',
  'openings.createVariationHint':
    'Play a different move from this position to propose a new variation.',
  'openings.confirmVariationTitle': 'Create a variation?',
  'openings.confirmVariationBody':
    '{{move}} is not in the tree yet. Add it as a new variation?',
  'openings.unsavedTitle': 'Some changes are not saved.',
  'openings.unsavedBody':
    'Save to AnyChess, leave without saving, or stay in the editor.',
  'openings.leaveWithoutSaving': 'Leave without saving',
  'openings.commentPlaceholder': 'Comment for this move',
  'openings.commentNeedMove': 'Play a move before adding a comment.',
  'openings.newPgnName': 'PGN name',
  'openings.newPgnNamePlaceholder': 'Name shown in the library',
  'openings.newStudyDefault': 'New study',
  'openings.undoEdit': 'Undo',
  'openings.redoEdit': 'Redo',
  'openings.analyzeThisPosition': 'Analyse this position',
  'openings.returnToEditor': 'Back to the editor',
  'openings.addAnalyzedLine': 'Add the analysed line to the PGN',
  'openings.createStudyFromHere': 'Create an opening study from here',
  'openings.createStudyScopeTitle': 'Study contents',
  'openings.createStudyScopeBody':
    'Keep the moves played from the start of the game, or start the study from the current position?',
  'openings.createStudyFromStart': 'From the start of the game',
  'openings.createStudyFromPosition': 'From the current position',
  'openings.createStudyNameTitle': 'Study name',
  'openings.branchPickerTitle': 'Which continuation?',
  'openings.mainLine': 'main line',
  'openings.variation': 'variation',
  'openings.returnToCourse': '↩ Back to the lesson',
  'openings.returnToExercise': '↩ Back to the exercise',
  'openings.playThisLine': 'Play this line',
  'openings.continueThisLine': 'Recite this line',
  'openings.analyzeGame': 'Analyse the game',
  'openings.studyThisOpening': 'Study this opening',
  'openings.currentMove': 'Move {{move}}',
  'openings.sideRequired': 'Choose White or Black for this folder.',
  'openings.learnFolders': 'Folders',
  'openings.learnPgns': 'Folder PGNs',
  'openings.linesShort': '{{count}} lines',
  'openings.pgnMasteryMeta': '{{count}} lines · {{percent}}% mastered',
  'openings.filterUnmastered': 'Unmastered',
  'openings.filterPartial': 'Partial',
  'openings.filterMastered': 'Mastered',
  'openings.filterPriority': 'Priority',
  'openings.filterAll': 'All',
  'openings.lineMastered': '✓ Mastered',
  'openings.lineToWork': 'To work on',
  'openings.emptyFilterUnmastered': 'No PGN in this category.',
  'openings.emptyFilterPartial': 'No PGN in this category.',
  'openings.emptyFilterMastered': 'No mastered PGN yet.',
  'openings.emptyFilterPriority': 'No priority PGN.',
  'openings.emptyFilterAll': 'No PGN to show.',
  'openings.priorityA11yOn': 'Remove priority',
  'openings.priorityA11yOff': 'Mark as priority',
  'errors.tagEmptyName': 'Tag name is empty.',
  'errors.tagExists': 'Tag "{{name}}" already exists.',
  'errors.tagNotFound': 'Tag not found.',
  'openings.favoriteA11yOn': 'Remove from favorites',
  'openings.favoriteA11yOff': 'Add to favorites',
  'openings.addFavorite': 'Add to favorites',
  'openings.removeFavorite': 'Remove from favorites',
  'openings.filterFavorites': 'Favorites',
  'openings.filterClear': 'Clear',
  'openings.filterSearchPlaceholder': 'Search a line or tag',
  'openings.filterEmpty': 'No line matches the filters.',
  'openings.duplicateLine': 'Duplicate',
  'openings.duplicateNameTitle': 'Name of the copy',
  'openings.duplicateNameDefault': '{{name}} (copy)',
  'openings.createVariant': 'Create variant here',
  'openings.createVariantTitle': 'Variant name',
  'openings.createVariantNameDefault': '{{name}} (variant)',
  'openings.createVariantNeedsMainLine': 'Select a move on the main line first.',
  'openings.tags': 'Tags',
  'openings.tagCreate': 'Create tag',
  'openings.tagRename': 'Rename tag',
  'openings.tagDelete': 'Delete tag',
  'openings.tagDeleteBody': 'Tag "{{name}}" will be removed from all lines. The lines are kept.',
  'openings.tagNamePlaceholder': 'Tag name',
  'openings.tagsEmpty': 'No tags yet.',
  'openings.tagsAddToSelection': 'Add to selection',
  'openings.tagsRemoveFromSelection': 'Remove from selection',
  'openings.duplicatesTitle': 'Duplicate line',
  'openings.duplicatesFound': 'An identical line already exists: {{names}}.',
  'openings.duplicatesConsult': 'View it',
  'openings.duplicatesSaveAnyway': 'Save anyway',
  'openings.duplicatesCancel': 'Cancel',
  'openings.annotationMode': 'Annotation mode',
  'openings.playMode': 'Play mode',
  'openings.annotationModeHint': 'Tap two squares for an arrow, long-press to color a square.',
  'openings.annotationToolArrow': 'Arrow',
  'openings.annotationToolSquare': 'Color a square',
  'openings.annotationArrowHint': 'Arrow tool: tap from, then to. Long-press colors a square.',
  'openings.annotationSquareHint': 'Color tool: tap a square to tint it (tap again to clear). No piece moves or arrows.',
  'openings.clearPositionAnnotations': 'Clear arrows and squares',
  'openings.clearPositionAnnotationsBody': 'Arrows and colored squares on this position will be removed.',
  'openings.annotationsLostWarning': 'Comments and arrows placed after the point of divergence will be removed. Continue?',
  'openings.trainUnmastered': 'Train lines to work on',
  'openings.noUnmasteredLines': 'Every line in this PGN is mastered.',
  'openings.continueVsEngineShort': 'Continue vs Stockfish',
  'openings.toggleReview': 'Review',
  'openings.setSide': 'Folder side',
  'openings.unassignedSideHint':
    'To sort — choose White or Black. Until a side is chosen, this folder stays out of Review.',
  'openings.toClassify': 'To sort',
  'openings.chooseWhiteOrBlack': 'Choose White or Black',
  'openings.customSelection': 'Custom selection…',
  'openings.sideTitle': 'Repertoire side',
  'openings.sidePrompt': 'Which side are you training “{{name}}” as?',
  'profil.title': 'Profile',
  'profil.localData': 'AnyChess account — private data synced',
  'profil.sectionProfile': 'PROFILE',
  'profil.sectionMyData': 'MY DATA',
  'profil.sectionPreferences': 'PREFERENCES',
  'profil.sectionSave': 'BACKUP',
  'profil.username': 'Username',
  'profil.usernamePlaceholder': 'Your username',
  'profil.rapid': 'Rapid level',
  'profil.blitz': 'Blitz level',
  'profil.bullet': 'Bullet level',
  'profil.years': 'Years of practice',
  'profil.pseudoUnset': 'Username not set',
  'profil.repertoires': 'PGN repertoires',
  'profil.repertoiresNone': 'None',
  'profil.repertoiresCount': '{{count}} repertoire(s)',
  'profil.records': 'Records',
  'profil.recordsSee': 'View my records',
  'profil.language': 'App language',
  'profil.notation': 'Chess notation',
  'profil.notationFr': 'French',
  'profil.notationEn': 'English / International',
  'profil.voice': 'Voice / sound',
  'profil.coordinates': 'Coordinates',
  'profil.voiceSpeed': 'Voice speed',
  'profil.saveTitle': 'Backup and sync',
  'profil.saveBody':
    'PGN files, folders, translations, reviews, histories, stats and preferences stay available offline, then sync.',
  'profil.saveTitleLocal': 'Local backup',
  'profil.saveBodyLocal':
    'PGN files, folders, translations, reviews, histories, stats and preferences stay on this device. Business sync is disabled.',
  'profil.saveSoon': 'A local backup is created before each sign-in.',
  'profil.resetPrefs': 'Reset preferences',
  'profil.resetPrefsTitle': 'Reset preferences?',
  'profil.resetPrefsBody':
    'App settings will be restored to defaults. Your profile, PGN repertoires and records will be kept.',
  'profil.resetRecords': 'Reset records',
  'profil.resetRecordsTitle': 'Reset records?',
  'profil.resetRecordsBody':
    'This deletes your saved records and streaks. Your PGN repertoires, preferences and profile will be kept.',
  'profil.cancel': 'Cancel',
  'profil.reset': 'Reset',
  'profil.erase': 'Clear',
  'profil.save': 'Save',
  'profil.close': 'Close',
  'profil.langFr': 'Français',
  'profil.langEn': 'English',
  'utilisateur.title': 'User',
  'guest.userPrompt':
    'Sign in to manage your profile, customize the app, and find your data on your devices.',
  'guest.settingsNotice':
    'Your settings are saved on this device. Sign in to find them on your other devices.',
  'guest.restoring': 'Loading…',
  'guest.translationNeedsAccount': 'Sign in to translate comments.',
  'cloud.section': 'ACCOUNT',
  'cloud.email': 'Email',
  'cloud.password': 'Password',
  'cloud.signIn': 'Sign in',
  'cloud.signUp': 'Create account',
  'cloud.signOut': 'Sign out',
  'cloud.signOutTitle': 'Sign out?',
  'cloud.signOutBody':
    'This account’s openings library is hidden immediately and is not visible as a guest. Your games, scores, and other data stay on this device. They will not be sent to the next account.',
  'cloud.signOutFailed': 'Sign-out did not finish. Try again.',
  'cloud.importGuest': 'Import guest data',
  'cloud.importGuestTitle': 'Import guest data?',
  'cloud.importGuestBody':
    'Opening PGNs saved without an account are copied into this account after Supabase confirms them. The copy on this device is kept. Another account’s data is not imported.',
  'cloud.importGuestUnverified':
    'Supabase did not confirm these studies. Nothing was deleted on this device. Try again once you are online.',
  'cloud.recover': 'Forgot password',
  'cloud.recoverSent': 'If this address matches an account, you will receive a link to choose a new password.',
  'cloud.lastSyncedAt': 'Last successful sync: {{date}}',
  'cloud.statusSynced': 'Synced',
  'cloud.statusPending': 'Pending',
  'cloud.statusSyncing': 'Syncing',
  'cloud.statusError': 'Error',
  'cloud.localSaveFailed': 'Saving on this device failed.',
  'cloud.profileLoading': 'Loading profile…',
  'cloud.localSaveSaving': 'Local save in progress',
  'cloud.localSaveSaved': 'Local save succeeded',
  'cloud.localSaveFailedStatus': 'Local save failed',
  'cloud.localSaveIdle': 'Local save pending',
  'cloud.remoteSyncDisabled': 'Remote sync disabled',
  'cloud.statusOffline': 'Pending — offline',
  'cloud.statusWaitingWifi': 'Pending — Wi-Fi only',
  'cloud.statusSignedOut': 'Signed out',
  'cloud.statusUnconfigured': 'Account sign-in is temporarily unavailable.',
  'cloud.syncNow': 'Sync now',
  'cloud.syncOnCellularTitle': 'Sync on mobile data?',
  'cloud.syncOnCellularBody':
    'Changes stay on this device until Wi-Fi. Sync once now anyway?',
  'cloud.syncOnCellularConfirm': 'Sync now',
  'cloud.unconfiguredHint': 'Account sign-in is temporarily unavailable.',
  'cloud.signedInAs': 'Signed in: {{email}}',
  'cloud.errorInvalid': 'Incorrect email or password.',
  'cloud.errorTaken':
    'An account already uses this address. Sign in or reset your password.',
  'cloud.errorWeak': 'Password too short (6 characters minimum).',
  'cloud.errorConfirmEmail': 'Confirm your email, then sign in again.',
  'cloud.errorOffline': 'Network problem. Check your connection, then try again.',
  'cloud.errorRejected': 'The request was rejected.',
  'cloud.errorEmailNotConfirmed':
    'Your address is not confirmed yet. Open the email you received, then come back and sign in.',
  'cloud.errorEmailInvalid': 'This email address is not accepted.',
  'cloud.errorRateLimit': 'Too many attempts. Wait a moment before trying again.',
  'cloud.errorUnexpected': 'The request did not go through. Try again in a moment.',
  'cloud.signupDraftFailed': 'The signup draft could not be saved on this device. The remote account already exists. Retry the save without creating the account again.',
  'cloud.signupDraftRetry': 'Retry saving the signup draft',
  'cloud.signupAmbiguous':
    'This address may already be in use. No extra account is created. You can sign in, or request an email to choose a new password.',
  'cloud.signInBusy': 'Signing in…',
  'cloud.errorService': 'The service is temporarily unavailable. Try again later.',
  'cloud.errorSession': 'The session needs renewing. Your local data is kept; sign in again if needed.',
  'account.deleteUncertain': 'The server has not confirmed the deletion outcome. Local data is kept while it is checked. Try again once online.',
  'cloud.signOutPending': 'Some changes have not synced yet. They will remain saved for this account on this device. Sign in to this account again to resume their transfer.',
  'cloud.signInTimeout': 'Sign-in is taking too long. Check the network, then try again.',
  'cloud.rememberEmail': 'Remember my email address',
  'cloud.rateLimitWait': 'Too many attempts. Try again in {{seconds}} s.',
  'cloud.confirmSent':
    'The confirmation request was recorded. If an email arrives, open it to activate the account, then come back and sign in. Otherwise check spam or resend the email.',
  'cloud.resendEmail': 'Resend email',
  'cloud.resendWait': 'Resend email ({{seconds}} s)',
  'cloud.resendSent': 'If confirmation is pending for this address, another email will be sent.',
  'cloud.backToSignIn': 'Back to sign in',
  'cloud.pendingConfirmationEmail': 'Address: {{email}}',
  'cloud.backupLabel': 'BACKUP',
  'account.createTitle': 'Create my account',
  'account.createSubmit': 'Create my account',
  'account.alreadyHave': 'I already have an account — Sign in',
  'account.showPassword': 'Show password',
  'account.hidePassword': 'Hide password',
  'account.confirmPassword': 'Confirm password',
  'account.passwordMismatch': 'The two passwords do not match.',
  'account.avatarAdd': 'Choose an avatar',
  'account.avatarChoiceTitle': 'Choose an avatar',
  'account.chooseMascot': 'Choose an AnyChess mascot',
  'account.importImage': 'Import an image',
  'account.mascotTitle': 'AnyChess mascots',
  'account.mascotConfirm': 'Use this mascot',
  'account.mascotPicker.classic': 'Classic\ngame',
  'account.mascotPicker.openings': 'Openings\nrepertoire',
  'account.mascotPicker.blind': 'Memorization',
  'account.mascotPicker.puzzles': 'Tactical\ntraining',
  'account.mascotPicker.visualisation': 'Board\nvision',
  'account.mascotPicker.quiz': 'General\nknowledge',
  'account.mascotPicker.parties': 'Game\nanalysis',
  'account.avatarChange': 'Change photo',
  'account.avatarRemove': 'Remove photo',
  'account.avatarCrop': 'Crop',
  'account.avatarUseFull': 'Widest crop',
  'account.avatarZoom': 'Zoom',
  'account.avatarUnsupported':
    'This format cannot be cropped in this version. The previous photo is kept.',
  'account.avatarCropFailed':
    'Cropping did not finish. You can try again or cancel. The previous photo is kept.',
  'account.avatarCropUnavailable':
    'This format cannot be cropped in this version of the app. The previous photo is kept.',
  'account.avatarSaving': 'Saving…',
  'account.avatarSyncFailed':
    'The photo is saved on this device. Sending it to the account did not succeed.',
  'account.usernameRequired': 'Enter a username.',
  'account.delete': 'Delete my account',
  'account.deleteTitle': 'Delete the account?',
  'account.deleteBody':
    'This permanently deletes your AnyChess account and its data: PGN files, folders, translations, histories, statistics and cloud preferences.',
  'account.deleteExport': 'Export PGNs',
  'account.deleteReauth': 'Confirm with your password',
  'account.deleteConfirm': 'Delete permanently',
  'account.deleteReauthFailed': 'Incorrect password. The account was not deleted.',
  'account.deleteFailed': 'Deletion did not go through. Your data is still here.',
  'account.deleteOffline':
    'Internet is required to delete the account. Nothing was queued.',
  'account.deleteUnavailable':
    'Account deletion is unavailable right now. Your account and data were not deleted.',
  'account.deleteSession':
    'Your session has expired. Sign in again, then try once more. The account was not deleted.',
  'account.deleteDone': 'Your account was deleted.',
  'cloud.errorSchema':
    'Run supabase/user_documents.sql in the project SQL editor (table missing).',
  'settings.languageNotation': 'Language and notation',
  'settings.languageUnifiedHint': 'This choice applies to the interface, displayed pieces, dictation and speech. PGN files keep standard English notation.',
  'settings.boardDisplay': 'Board and display',
  'settings.voiceDictation': 'Speech, dictation and pace',
  'settings.testVoice': 'Test voice',
  'settings.testVoiceOk': 'Voice OK',
  'settings.testVoiceFail': 'Speech synthesis unavailable',
  'settings.testVoicePhrase': 'AnyChess. The voice is working.',
  'settings.defaultDifficulties': 'Default difficulties',
  'settings.sessionDifficultyHint': 'These levels are suggested for new activities. A session choice does not change your defaults or an existing session.',
  'settings.resetSection': 'Reset preferences',
  'settings.backupSection': 'Backup and restore',
  'settings.previewSqliteSection': 'SQLite library (Preview)',
  'settings.previewSqliteHint': 'Off. SQLite activation waits for a separate GO. Compile-time flags stay false.',
  'settings.previewSqliteMigrateOff': 'SQLite migration disarmed',
  'settings.previewSqliteMigrateArmed': 'SQLite migration armed — restart required',
  'settings.previewSqliteArmMigrate': 'Arm SQLite migration',
  'settings.previewSqliteArmMigrateTitle': 'Arm SQLite on this Preview?',
  'settings.previewSqliteArmMigrateBody': 'On the next start, the local library will migrate to SQLite. Create a personal backup first. No remote publication is triggered.',
  'settings.previewSqliteDisarm': 'Disarm SQLite migration',
  'settings.previewSqliteRestart': 'Fully close the app, then reopen it to apply this change.',
  'backup.title': 'My backups',
  'backup.subtitle': 'Backup and restore',
  'backup.statusOk': 'Your data is backed up',
  'backup.statusNone': 'No file backup yet',
  'backup.lastBackup': 'Last backup: {when}',
  'backup.lastBackupNever': 'Create a backup to protect your work.',
  'backup.contentTitle': 'BACKUP CONTENTS',
  'backup.takeRemoteScoreWarning': 'Remote data will replace the local journal, including pending reviews. A copy of the local journal will stay on this device.',
  'backup.scoreFileIncluded': 'The file includes the confirmed score journal.',
  'backup.scoreAccountMismatch': 'This score backup belongs to another account.',
  'backup.scoreBackupTooLarge': 'The score journal exceeds the size limit for this backup.',
  'backup.scoreInventory': '{count} score events',
  'backup.scoreRestoreCount': 'The file will replace the score journal ({count} events). A copy of the current journal will stay on this device.',
  'backup.scoreRestoreKeep': 'Your current score will be kept.',
  'backup.folders': 'Repertoires',
  'backup.libraryFolders': 'Library folders',
  'backup.repertoireFolders': 'Repertoire folders',
  'backup.lines': 'Opening lines',
  'backup.openingLines': 'Opening lines',
  'backup.sheets': 'Pedagogical sheets',
  'backup.attempts': 'Training history',
  'backup.games': 'Personal games',
  'backup.preferences': 'Preferences',
  'backup.preferencesIncluded': 'Included',
  'backup.fileSize': 'File size: {size}',
  'backup.create': 'Create a backup',
  'backup.restore': 'Restore a backup',
  'backup.creating': 'Creating backup…',
  'backup.restoring': 'Restoring…',
  'backup.createSuccess': 'Backup created: {filename}',
  'backup.downloadStarted':
    'Download started ({filename}). This is not a verified on-disk save.',
  'backup.savedToFolder':
    'File saved and re-read in the chosen folder: {filename}.',
  'backup.sharedFile':
    'File {filename} offered to Android share. This is not proof that Drive or the chosen folder stored it.',
  'backup.createFailed': 'Could not create the backup.',
  'backup.metadataWarning': 'The file is ready, but the local history could not be saved.',
  'backup.recoverExport': 'Export the last validated file',
  'backup.recoverMissing': 'No validated backup file is available for this account.',
  'backup.accountChanged': 'The account changed during the transfer. No file was handed off.',
  'backup.sessionUnknown': 'The active account could not be confirmed. No file was handed off.',
  'backup.restorePreviewTitle': 'Backup preview',
  'backup.restoreWarning':
    'Restore replaces local data for this account. Histories and SRS are not merged. Continue?',
  'backup.restoreConfirm': 'Replace my data',
  'backup.restoreCancel': 'Cancel',
  'backup.restoreSuccess': 'Restore complete.',
  'backup.restoreFailed': 'Restore failed.',
  'backup.cloudAppliedReopen': 'Backup restored. Reload failed. Restart AnyChess without restoring again.',
  'backup.cloudPending': 'Restore interrupted. Restart AnyChess to resume. Do not uninstall the app.',
  'backup.restoreFailedVerified':
    'Restore failed. The previous generation was verified and remains active.',
  'backup.restoreFailedUnconfirmed':
    'Restore interrupted. The previous data state could not be confirmed.',
  'backup.accountMismatch':
    'This backup belongs to another account space. Confirm explicitly to apply it here.',
  'backup.acceptMismatch': 'Restore into my current space',
  'backup.privacyNote':
    'A backup contains your repertoires, knowledge, statistics and preferences. Keep it in a safe place.',
  'backup.notEncrypted':
    'This file is not encrypted: it contains your personal data in clear text.',
  'backup.syncHoldNote':
    'Cloud sync is paused after restore (lot 10 guided resume).',
  'backup.syncHoldSuspended':
    'Sync suspended after restore. Open My data to keep local, take cloud, or defer.',
  'backup.releaseSyncHold': 'Allow cloud sync again',
  'backup.releaseSyncHoldBlocked':
    'Cannot resume sync while backup recovery is unresolved.',
  'backup.resumeOnMesDonnees': 'Open My data (A / B / C choice)',
  'backup.recoveryTitle': 'Backup recovery',
  'backup.recoveryBody':
    'A restore was interrupted. Nothing is claimed kept or restored without verification. Retry recovery before using the app.',
  'backup.recoveryRetry': 'Retry recovery',
  'backup.recoveryBusy': 'Recovering…',
  'backup.invalidFile': 'Invalid or incompatible backup file.',
  'backup.progressCollect': 'Collecting data…',
  'backup.progressEncode': 'Encoding…',
  'backup.progressWrite': 'Writing file…',
  'backup.progressValidate': 'Validating…',
  'backup.progressSafety': 'Safety copy…',
  'backup.progressApply': 'Applying…',
  'backup.progressReload': 'Reloading…',
  'backup.folderCount': '{count} folders',
  'backup.lineCount': '{count} lines',
  'backup.sheetCount': '{count} sheets',
  'backup.attemptCount': '{count} attempts',
  'backup.gameCount': '{count} games',
  'backup.latestCard': 'Latest backup',
  'backup.previousCard': 'Previous backup',
  'backup.restoreThis': 'Restore this backup',
  'backup.validityValid': 'Backup valid',
  'backup.validityInvalid': 'Backup invalid',
  'backup.dateUnknown': 'Date unavailable',
  'backup.inventoryUnavailable': 'Contents unavailable',
  'backup.libraryFolderCount': '{count} game folders',
  'backup.repertoireFolderCount': '{count} opening folders',
  'backup.createSuccessAt': 'Backup created on {when}.',
  'backup.restoreSuccessAt': 'Restore complete. Backup from {when}.',
  'backup.cloudTitle': 'Cloud backup',
  'backup.cloudHint':
    'A copy of the signed-in account, kept for this app only. Preview and Dev stay separate. This is not sync.',
  'backup.cloudCreate': 'Create a cloud backup',
  'backup.cloudEmpty': 'No cloud backup for this account in this app',
  'backup.cloudSignIn': 'Sign in to create or restore a cloud backup.',
  'backup.cloudUnavailable': 'Cloud backup is unavailable right now.',
  'backup.cloudSessionExpired': 'The session expired. Sign in again to continue. Local data is kept.',
  'backup.cloudNetwork': 'The network is unavailable. Local data is kept.',
  'backup.cloudReconnect': 'Sign in again to use cloud backup.',
  'backup.cloudCreated': 'Cloud backup created and verified.',
  'backup.cloudDeduped': 'An identical backup already exists.',
  'backup.cloudFailed': 'The cloud backup could not be finished.',
  'backup.cloudRestore': 'Restore this cloud backup',
  'backup.cloudRestoreWarning':
    'Restore replaces this account’s local data. A local copy is kept before the replacement. Continue?',
  'backup.cloudIntegrity': 'The cloud copy does not match its digest. Local data is unchanged.',
  'backup.cloudAppNote': 'Only backups from this app are offered.',
  'backup.cloudStep': 'Step',
  'backup.cloudCode': 'Code',
  'backup.cloudWhen': 'Date and time',
  'backup.cloudCopy': 'Copy the diagnostic',
  'backup.cloudCopied': 'Diagnostic copied',
  'backup.cloudRetry': 'Try again',
  'backup.cloudJournalCopy': 'Copy the last operation diagnostic',
  'backup.cloudJournalInterrupted': 'A previous cloud operation stopped before it finished. This journal is not proof of a crash.',
  'backup.cloudStepConsultation': 'Backup lookup',
  'backup.cloudStepPreparation': 'Archive preparation',
  'backup.cloudStepTransfert': 'Transfer',
  'backup.cloudStepValidation': 'Remote validation',
  'backup.cloudStepRestauration': 'Restore',
  'mesData.title': 'My data',
  'mesData.subtitle': 'Sync and backups',
  'mesData.syncSection': 'Synchronization',
  'mesData.synced': 'Everything is synced',
  'mesData.scoreSynced': 'Data and score synced',
  'mesData.syncMigration': 'The sync service needs an update',
  'mesData.scoreSyncMigration':
    'Documents are synced. Cloud score waits for the remote migration.',
  'mesData.scoreStoreUnavailable':
    'Documents are synced. The local score journal is unavailable.',
  'mesData.syncUnavailable': 'Sync service unavailable',
  'mesData.syncSessionExpired': 'Session expired. Sign in again to resume.',
  'mesData.syncConflict': 'Sync conflict. Check the diagnostics.',
  'mesData.pending': 'Pending changes',
  'mesData.offline': 'Offline — changes stay on this device',
  'mesData.syncing': 'Syncing…',
  'mesData.error': 'Recoverable error — try syncing again',
  'mesData.waitingWifi': 'Waiting for Wi‑Fi',
  'mesData.hold': 'Sync paused after restore',
  'mesData.lastSync': 'Last sync: {when}',
  'mesData.lastSyncNever': 'No successful sync yet',
  'mesData.syncNow': 'Sync now',
  'mesData.cloudBackups': 'Cloud backups',
  'mesData.cloudBackupsHint': 'Independent copies of your data',
  'mesData.createCloudBackup': 'Create a backup now',
  'mesData.cloudBackupEmpty': 'No cloud backup yet',
  'mesData.cloudBackupUnavailable':
    'Cloud backups unavailable (remote migration not applied or offline).',
  'mesData.cloudBackupMigrationPending':
    'Cloud migration not applied. Private backups stay unavailable.',
  'mesData.cloudBackupAccessDenied':
    'Cloud access denied. Check the session or account permissions.',
  'mesData.cloudBackupCreated': 'Cloud backup created.',
  'mesData.cloudBackupFailed': 'Could not create the cloud backup.',
  'mesData.cloudBackupDeduped': 'An identical backup already exists.',
  'mesData.restoreCloud': 'Restore',
  'mesData.localBackupsLink': 'File backups (this device)',
  'mesData.prefsSection': 'Preferences',
  'mesData.autoSync': 'Automatic sync',
  'mesData.wifiOnly': 'Automatic sync on Wi‑Fi only',
  'mesData.enabled': 'On',
  'mesData.disabled': 'Off',
  'mesData.postRestoreTitle': 'Resume after restore',
  'mesData.postRestoreBody':
    'Compare the restored local state and the cloud before resuming sync.',
  'mesData.keepLocal': 'Keep local version (new cloud baseline)',
  'mesData.keepLocalUnavailable':
    'Atomic cloud replace is unavailable until the server migration is applied. Use “Take remote” or defer.',
  'mesData.takeRemote': 'Take cloud version (local safety copy)',
  'mesData.defer': 'Defer and stay offline',
  'mesData.localSummary': 'Local — {folders} folders, {lines} lines, {attempts} attempts',
  'mesData.remoteSummary': 'Cloud — {folders} folders, {lines} lines, {attempts} attempts',
  'mesData.identical': 'Local and cloud are identical.',
  'mesData.quotaReached': 'Cloud quota reached. Free space or defer.',
  'mesData.conflictsSection': 'Sync conflicts',
  'mesData.conflictsCount': '{count} unresolved conflict(s)',
  'mesData.conflictsEmpty': 'No pending conflicts.',
  'mesData.conflictKeepCurrent': 'Keep current version',
  'mesData.conflictKeepAlternate': 'Keep alternate version',
  'mesData.conflictKeepBoth': 'Keep both',
  'mesData.conflictConfirm': 'Confirm this choice',
  'mesData.conflictShowFull': 'Show full content',
  'mesData.conflictHideFull': 'Collapse preview',
  'mesData.lastAutoBackup': 'Last automatic backup: {when}',
  'mesData.lastManualBackup': 'Last manual backup: {when}',
  'mesData.backupAutomatic': 'Automatic',
  'mesData.backupManual': 'Manual',
  'mesData.showAllBackups': 'Show all backups ({count})',
  'mesData.networkError': 'Network error. Try again later.',
  'community.title': 'Community repertoires',
  'community.lead': 'Find your next opening repertoire.',
  'community.hubHint': 'Browse and download shared repertoires.',
  'community.searchPlaceholder': 'Search an opening…',
  'community.filterAll': 'All',
  'community.filterWhite': 'White',
  'community.filterBlack': 'Black',
  'community.filterFrench': 'French',
  'community.sortPopular': 'Popular',
  'community.sortNewest': 'Newest',
  'community.sortUpdated': 'Updated',
  'community.myPublications': 'My publications',
  'community.byAuthorSide': 'By {author} · {side}',
  'community.sideWhite': 'White',
  'community.sideBlack': 'Black',
  'community.lineCount': '{count} lines',
  'community.tagComments': 'Commented PGNs',
  'community.tagSheets': 'Sheets',
  'community.explore': 'Explore repertoire',
  'community.mockNote':
    'Catalog visual polish lands in lot 12.',
  'community.loadError': 'Could not load the catalog.',
  'community.empty': 'No repertoire matches your search.',
  'community.missing': 'Publication missing or withdrawn.',
  'community.inventory':
    '{lines} lines · {files} PGNs · {sheets} sheets · {downloads} downloads · v{version}',
  'community.treePreview': 'Tree',
  'community.sheetsPreview': 'Pedagogical sheets',
  'community.sheetForFolder': 'Sheet ({folderId})',
  'community.download': 'Download a personal copy',
  'community.downloadHint':
    'The copy is independent and editable, and never overwrites your repertoire. Lines stay inactive for review.',
  'community.downloadSuccess': 'Download complete',
  'community.downloadSuccessBody':
    'A personal copy was created. Your stats and knowledge stay unchanged.',
  'community.downloadFailed': 'Download failed',
  'community.openLocal': 'Open copy',
  'community.signInToDownload': 'Sign in to download',
  'community.signInRequired': 'Sign in to manage your publications.',
  'community.updatedSinceDownload': 'Updated since your download',
  'community.updatedSinceDownloadHint':
    'Browse the new version, then manually import what you need. No automatic updates.',
  'community.previewTitle': 'PGN preview',
  'community.previewReadonly': 'Public read-only consultation.',
  'community.publishTitle': 'Publish my repertoire',
  'community.updatePublication': 'Update publication',
  'community.publishLead':
    'Only the selected folders, PGNs and sheets are shared.',
  'community.fieldTitle': 'Title',
  'community.fieldDescription': 'Description',
  'community.fieldAuthor': 'Public author name',
  'community.fieldSide': 'Side',
  'community.fieldLanguage': 'Language',
  'community.publishPreviewStats':
    'Exact preview: {folders} folders · {files} PGN · {sheets} sheets · {lines} lines · comments {comments}% · {bytes} UTF-8 bytes',
  'community.publishExclusions':
    'Excluded: stats, knowledge, activations, games, preferences, backups.',
  'community.rightsAttest':
    'I confirm I have the rights required to share this content.',
  'community.publishConfirm': 'Publish',
  'community.publishSuccess': 'Published',
  'community.publishSuccessBody': 'Your repertoire is visible in the catalog.',
  'community.publishFailed': 'Publish failed',
  'community.viewPublication': 'View publication',
  'community.mineEmpty': 'You have no publications yet.',
  'community.withdraw': 'Withdraw',
  'community.withdrawConfirm':
    'Withdraw this publication from the catalog? Copies already downloaded stay with their owners.',
  'community.withdrawn': 'withdrawn',
  'community.publishAction': 'Publish my repertoire',
  'community.catalogNotSignedIn': 'Sign in to browse the community catalog.',
  'community.catalogUnconfigured': 'Cloud is not configured on this device.',
  'community.catalogMigrationUnavailable': 'Cloud catalog unavailable (migration not applied).',
  'community.catalogOffline': 'Offline — cannot load the catalog.',
  'community.metaUpdated': 'v{version} · updated {date}',
  'community.commentCoverage': 'comments ~{pct}%',
  'community.selectItems': 'Items to download',
  'community.selectItemsHint': 'Files already on your device are never overwritten: an extra copy is created.',
  'community.diffNew': 'New',
  'community.diffModified': 'Changed by author',
  'community.diffUnchanged': 'Already downloaded',
  'community.diffRemoved': 'Removed from publication',
  'community.removedItemsNote': '{count} item(s) removed by the author — your local copies are kept.',
  'community.downloadSelected': 'Download selection',
  'community.downloadSuccessPendingCount': 'Copy created. The download counter will confirm once the network allows it.',
  'community.reportTitle': 'Report this publication',
  'community.reportConfirm': 'Send this report to moderators?',
  'community.reportReasonPlaceholder': 'Reason (spam, copyright, inappropriate…)',
  'community.reportSubmit': 'Send report',
  'community.reportSent': 'Report sent',
  'community.reportSentBody': 'Thanks. The team will review this publication.',
  'community.reportFailed': 'Could not send report',
  'settings.levelDecrease': 'Decrease level',
  'settings.levelIncrease': 'Increase level',
  'settings.title': 'Settings',
  'settings.dictationPace': 'Move dictation pace',
  'settings.dictationPaceHint':
    'You can change the move dictation pace in Settings.',
  'settings.dictationPaceDesc':
    'Sets the pause between two announced moves.',
  'settings.paceSlow': 'Slow — 5 s',
  'settings.paceQuiteSlow': 'Quite slow — 4 s',
  'settings.paceMedium': 'Medium — 3 s',
  'settings.paceQuiteFast': 'Quite fast — 2 s',
  'settings.paceFast': 'Fast — 1 s',
  'modes.classic.title': 'Classic game',
  'modes.classic.description':
    'Play chess on the board or by voice.',
  'modes.openings.title': 'Openings repertoire',
  'modes.openings.description':
    'Work your openings repertoire and practice replaying it.',
  'modes.blind.title': 'Memorization',
  'modes.blind.description':
    'Remember move sequences by listening or watching.',
  'modes.puzzles.title': 'Tactical training',
  'modes.puzzles.description': 'Solve problems and train your endgames.',
  'modes.visualisation.title': 'Board vision',
  'modes.visualisation.description':
    'Follow moves mentally and spot them on the board.',
  'modes.quiz-ouverture.title': 'General knowledge',
  'modes.quiz-ouverture.description':
    'Recognize openings and test your knowledge.',
  'modes.parties.title': 'Game analyses',
  'modes.parties.description':
    'Organize your games, replay them and analyze the positions that interest you.',
  'parties.title': 'Game analyses',
  'parties.subtitle':
    'Organize your games, replay them and analyze the positions that interest you.',
  'parties.importPgn': 'Import a PGN / FEN',
  'parties.importPgnFen': 'Import a PGN / FEN',
  'parties.startFromInitial': 'Analyze from the starting position',
  'parties.createFolderFab': 'Folder',
  'parties.createFolderA11y': 'Create a folder',
  'parties.unfiledFolder': 'Unsorted',
  'parties.systemFolder': 'System folder',
  'parties.importFilePgn': 'Import a PGN file',
  'parties.importFileTab': 'File',
  'parties.pastePgn': 'Paste a PGN',
  'parties.pastePgnPlaceholder': 'Paste a PGN here…',
  'parties.importInProgress': 'Import already in progress',
  'parties.importFailedStep': 'Failed at step: {step}',
  'parties.duplicateExistsTitle': 'Game already imported',
  'parties.duplicateExistsBody':
    'This game is already in your library. You can open it directly.',
  'parties.importDiagnosticTitle': 'Import diagnostic (Preview)',
  'parties.importDiagnosticCopy': 'Copy report',
  'parties.importDiagnosticCopied': 'Report copied',
  'parties.pasteFen': 'Paste a FEN',
  'parties.pasteFenPlaceholder': 'Paste a FEN position here…',
  'parties.pgnInvalid': 'Invalid or incomplete PGN.',
  'parties.fenInvalid': 'Invalid FEN. Check the position you entered.',
  'parties.saveAnalysis': 'Save',
  'parties.savedToUnfiled': 'Saved to “Unsorted”.',
  'parties.savedNamedToUnfiled': '“{name}” saved to “Unsorted”.',
  'parties.saveNameTitle': 'Name this game',
  'parties.saveNameHint': 'Choose a name before saving. Without a usable name the library shows “? – ?”.',
  'parties.alreadySaved': 'This analysis is already saved.',
  'parties.savedChanges': 'Changes to “{name}” saved.',
  'parties.saveConflict': 'This game was changed elsewhere. Your edits did not replace it.',
  'parties.editComment': 'Edit comment',
  'parties.addComment': 'Add a comment',
  'parties.deleteComment': 'Delete comment',
  'parties.commentPlaceholder': 'Comment on this move',
  'parties.importTitle': 'Import my games',
  'parties.importLibraryNotice':
    'Imported games join your game library — never the openings repertoire.',
  'parties.fenNotForLibrary': 'A lone FEN opens in the analyzer, not the library.',
  'parties.libraryImportResult':
    '{{imported}} imported · {{duplicates}} duplicate(s) · {{invalid}} invalid',
  'parties.platformSection': 'Get my games',
  'parties.platformChessCom': 'Chess.com',
  'parties.platformChessComBody': 'Fetch my recent public games',
  'parties.platformLichess': 'Lichess',
  'parties.platformLichessBody': 'Fetch my recent public games',
  'parties.platformOpen': 'Open',
  'parties.platformOpenFailed': 'Could not open the link.',
  'parties.platformLichessApiNote':
    'Lichess public API (PGN, no OAuth) — one-shot import; no auto-sync.',
  'parties.platformChessComApiNote':
    'Chess.com public API (monthly JSON+PGN archives) — one-shot import; no auto-sync.',
  'parties.lichessFetchTitle': 'Lichess — one-shot public import',
  'parties.lichessFetchHint':
    'Fetches recent public games (official API, no linked account). No automatic sync.',
  'parties.lichessUsernamePlaceholder': 'Public Lichess username',
  'parties.lichessFetchAction': 'Import from Lichess',
  'parties.lichessFetch.network': 'Internet unavailable or network error.',
  'parties.lichessFetch.not-found': 'Username not found on Lichess.',
  'parties.lichessFetch.rate-limit': 'Temporary API limit — try again later.',
  'parties.lichessFetch.unsupported': 'Unsupported.',
  'parties.lichessFetch.invalid-username': 'Invalid username.',
  'parties.lichessFetch.no-games': 'No public games available.',
  'parties.lichessFetch.parse': 'Could not read the retrieved PGN.',
  'parties.lichessFetch.server': 'Lichess server error — try again later.',
  'parties.lichessFetch.cancelled': 'Fetch cancelled.',
  'parties.chesscomFetch.network': 'Internet unavailable or network error.',
  'parties.chesscomFetch.not-found': 'Username not found on Chess.com.',
  'parties.chesscomFetch.rate-limit': 'Temporary API limit — try again later.',
  'parties.chesscomFetch.unsupported': 'Unsupported.',
  'parties.chesscomFetch.invalid-username': 'Invalid username.',
  'parties.chesscomFetch.no-games': 'No public games available.',
  'parties.chesscomFetch.parse': 'Could not read the retrieved PGN.',
  'parties.chesscomFetch.server': 'Chess.com server error — try again later.',
  'parties.chesscomFetch.cancelled': 'Fetch cancelled.',
  'parties.platformUsernamePlaceholder': 'Public username',
  'parties.platformFetchAction': 'Fetch my games',
  'parties.platformRetry': 'Retry',
  'parties.platformSelectTitle': '{{count}} games retrieved',
  'parties.platformSelectNew': 'All new games',
  'parties.platformAlreadyImported': 'Already imported',
  'parties.platformOpenAnalysis': 'Analyze the imported game',
  'parties.platformCompareRepertoire': 'Compare with my repertoire',
  'parties.platformFetch.cancelled': 'Fetch cancelled.',
  'parties.platformFetch.no-new': 'No new games to import.',
  'parties.platformFetch.partial':
    'Partial results — some archives were unavailable.',
  'parties.openLibrary': 'Open in my library',
  'parties.repertoireAnalysisTitle': 'Repertoire analysis',
  'parties.repertoireStudiedSide': 'Studied side',
  'parties.repertoireChooseSide': 'Which side did you play?',
  'parties.repertoireChooseSideBody':
    'Pick your side to compare the game with your repertoire — never the opponent’s.',
  'parties.repertoireSummary': 'Summary',
  'parties.repertoireCorrespondence': 'Match with your repertoire',
  'parties.repertoireTimeline': 'Opening sequence',
  'parties.repertoireDivergence': 'Takeaways from this game',
  'parties.repertoireActions': 'Actions',
  'parties.repertoireConformingMoves': 'Matching personal moves',
  'parties.repertoireFirstExit': 'First move out of repertoire',
  'parties.repertoireExitPersonal': 'Personal exit',
  'parties.repertoireExitOpponent': 'Opponent exit',
  'parties.repertoireExitEnd': 'End of preparation',
  'parties.repertoireExitNone': 'Still in preparation',
  'parties.repertoirePrepared': 'In this position, your repertoire planned:',
  'parties.repertoireConsultCourse':
    'Open your course to compare the prepared continuation with what you played.',
  'parties.repertoireRetrain': 'Rework this variation',
  'parties.repertoireSeePgn': 'See my PGN',
  'parties.repertoireAnalyze': 'Analyze the position',
  'parties.repertoireOpenTree': 'Open in the tree',
  'parties.repertoireFolderSheet': 'Open the course',
  'parties.repertoirePresent': 'Present in your repertoire',
  'parties.repertoireAlternate': 'Recognized alternate variation',
  'parties.repertoireYouLeft': 'You left your preparation',
  'parties.repertoireOpponentLeft': 'Exit caused by the opponent',
  'parties.repertoireEndPrep': 'End of preparation',
  'parties.repertoireTranspose': 'Transposition / known return',
  'parties.repertoireOutOfBook': 'Out of preparation',
  'parties.repertoireConformity': 'Conformity rate',
  'parties.repertoireConformityUndefined': 'Not enough personal moves in preparation for a rate.',
  'parties.repertoireConformityExplained':
    'Matching personal moves / (matching + personal exits). End of preparation and opponent exits are not in the denominator.',
  'parties.repertoirePlayed': 'Move played:',
  'parties.repertoireNotBad':
    'This move is not in your repertoire. That does not mean it is a bad move.',
  'parties.repertoireRetrainFromStart': 'From the start of the line',
  'parties.repertoireOpenCourse': 'Open the course',
  'parties.repertoireUncovered': 'Not covered by your repertoire',
  'parties.repertoireEmpty': 'No repertoire for this side.',
  'parties.repertoireInvalidFen': 'Invalid initial FEN — analysis impossible.',
  'parties.repertoirePickVariant': 'Variant to rework',
  'parties.gameMissing': 'Game not found in the library.',
  'parties.emptyFolder': 'No analyses in this folder.',
  'parties.moveGame': 'Move to a folder',
  'parties.folderLocked': 'System folder — cannot be deleted',
  'parties.anyliseurProfileFastDesc':
    'Near-instant analysis for navigating through the game quickly.',
  'parties.anyliseurProfileNormalDesc':
    'More precise analysis, with a moderate wait.',
  'parties.anyliseurProfileDeepDesc':
    'Deeper analysis, slower.',
  'parties.anyliseurProfileMetric': '~{{ms}} ms · depth {{depth}}',
  'parties.empty':
    'No saved analyses yet. Import a PGN or start from the initial position, then save.',
  'parties.noMeta': 'No metadata available',
  'parties.moveCount': '{{count}} plies',
  'parties.importOk': '{{count}} game(s) imported',
  'parties.importProgress': 'Import {{done}} / {{total}}',
  'parties.importRenameOffer': 'File “{{file}}” imported.\nRename?',
  'parties.multiSelectTitle': 'Select up to 10 PGN files to import.',
  'parties.multiSelectCount': '{{selected}} / {{max}} selected',
  'parties.gameSelectTitle': 'Select up to {{count}} games to import.',
  'parties.gameSelectFound': '{{count}} games found',
  'parties.gameSelectSearch': 'Search (player, event, date…)',
  'parties.gameSelectMax': 'Maximum {{count}} games per import.',
  'parties.gameSelectEmpty': 'No matching games.',
  'parties.gameSelectIndexed': 'Indexed {{count}} games in {{ms}} ms',
  'parties.importSelectedCount': 'Import {{count}} games',
  'parties.newFolder': 'New folder',
  'parties.folderDeleteTitle': 'Delete folder?',
  'parties.folderDeleteConfirm':
    'This folder contains {{games}} game(s) and {{folders}} subfolder(s).',
  'parties.folderDeleteAll': 'Delete folder and its contents',
  'parties.importDuplicates': '{{count}} already present',
  'parties.importSkipped': '{{count}} skipped',
  'parties.importNone': 'No new games imported',
  'parties.importFailed': 'PGN import failed',
  'parties.deleteTitle': 'Delete this game?',
  'parties.deleteConfirm': 'Delete',
  'parties.voiceCommands': 'Voice commands',
  'parties.nameRequired': 'Name cannot be empty.',
  'parties.importCancelled': 'Import cancelled',
  'parties.importAction': 'Import',
  'parties.gameNamePlaceholder': 'e.g. Morphy – Duke of Brunswick',
  'parties.gameName': 'Game name',
  'parties.deleteConfirmMessage': 'Delete this game?',
  'parties.reader': 'Game Reader',
  'parties.play': 'Play',
  'parties.pause': 'Pause',
  'parties.prev': 'Previous',
  'parties.next': 'Next',
  'parties.start': 'Start',
  'parties.end': 'End',
  'parties.repeat': 'Repeat last move',
  'parties.hideMoves': 'Hide notation',
  'parties.showMoves': 'Show notation',
  'parties.interval': 'Interval',
  'parties.progress': '{{label}} · {{ply}} / {{total}}',
  'parties.endOfGame': 'End of game · {{result}}',
  'parties.backToLibrary': 'Back to library',
  'parties.notFound': 'Game not found',
  'parties.loading': 'Loading…',
  'parties.flipBoard': 'Flip board',
  'parties.anyliseurTabGame': 'Game',
  'parties.anyliseurTabAnalysis': 'Analysis',
  'parties.anyliseurProfileFast': 'Fast',
  'parties.anyliseurProfileNormal': 'Medium',
  'parties.anyliseurProfileDeep': 'Strong',
  'parties.anyliseurExport': 'Export',
  'parties.anyliseurExportDone': 'Enriched PGN copied.',
  'parties.anyliseurExportFail': 'Could not copy PGN.',
  'parties.anyliseurOpenReader': 'Reader',
  'parties.anyliseurArrowsOn': 'Arrow on',
  'parties.anyliseurArrowsOff': 'Arrow off',
  'parties.anyliseurUnavailable': 'The analysis engine is unavailable.',
  'parties.anyliseurRetry': 'Retry',
  'parties.anyliseurInitializing': 'Starting engine…',
  'parties.anyliseurAnalyzing': 'Analyzing…',
  'parties.anyliseurReady': 'Engine ready',
  'parties.anyliseurProgress': 'Analysis {{done}} / {{total}}',
  'parties.anyliseurProgressMain': 'Main line analysis {{done}} / {{total}}',
  'parties.anyliseurProgressVariants': 'Variants analysis {{done}} / {{total}}',
  'parties.anyliseurPlayed': 'Played',
  'parties.anyliseurBest': 'Best',
  'parties.anyliseurBefore': 'Before',
  'parties.anyliseurAfter': 'After',
  'parties.anyliseurBestMoves': 'Best moves',
  'parties.anyliseurWaiting': 'Waiting for lines…',
  'parties.anyliseurMore': 'More details',
  'parties.anyliseurLess': 'Less',
  'parties.anyliseurCurve': 'Evaluation curve',
  'parties.anyliseurPossibilities': 'Options at that moment',
  'parties.anyliseurLiveMoves': 'Moves in this position',
  'parties.anyliseurPerspective': "From White's point of view",
  'parties.anyliseurEvalMissing': 'Unavailable',
  'parties.anyliseurEvalIncomplete': 'Incomplete analysis',
  'parties.anyliseurTerminal': 'Terminal position',
  'parties.anyliseurBestPreview': 'Preview: position before {{move}}',
  'parties.anyliseurScaleCapped': 'Scale capped',
  'parties.anyliseurBestUnavailable': 'Best move unavailable',
  'parties.anyliseurSelectMove': 'Select a move to see its diagnosis.',
  'parties.anyliseurAnalyzed': 'Analyzed',
  'parties.anyliseurReanalyze': 'Re-analyze',
  'parties.anyliseurExportIncludeEvals': 'Include evaluations',
  'parties.anyliseurExportCopyPgn': 'Copy PGN',
  'parties.anyliseurExportDownloadPgn': 'Download PGN',
  'parties.anyliseurExportCopyFen': 'Copy FEN',
  'parties.anyliseurExportDownloadFen': 'Download FEN',
  'parties.anyliseurImportFile': 'Import a PGN file',
  'parties.anyliseurImportPaste': 'Paste a PGN or FEN',
  'parties.anyliseurImportLibrary': 'Choose from library',
  'parties.anyliseurImportInvalid': 'Invalid import — current game kept.',
  'parties.anyliseurMultiGameChoice': 'Multiple games found — pick one.',
  'parties.anyliseurFenLoaded': 'FEN position loaded.',
  'parties.anyliseurA11yFlip': 'Flip board',
  'parties.anyliseurA11yFlipHint': 'Swap white and black board orientation',
  'parties.anyliseurA11yArrowsHint': 'Show or hide the best-move arrow',
  'parties.anyliseurA11yProfile': 'Analysis profile',
  'parties.anyliseurA11yProfileHint': 'Choose engine search time',
  'parties.anyliseurA11yImport': 'Import PGN',
  'parties.anyliseurA11yImportHint': 'Load a new game from PGN',
  'parties.anyliseurA11yExportHint': 'Copy enriched PGN to the clipboard',
  'parties.anyliseurA11yOpenReaderHint': 'Open the same position in the Reader',
  'parties.anyliseurA11yReturn': 'Return to exploration origin',
  'parties.anyliseurA11yReturnHint': 'Go back to the position before exploration moves',
  'parties.anyliseurProfileTitle': 'Analysis profile',
  'parties.anyliseurProfileHint':
    'These modes set engine search time and maximum depth, not difficulty.',
  'parties.anyliseurProfileClose': 'Close analysis profile',
  'parties.analyzer': 'AnyLyseur',
  'parties.analyzerSubtitle': 'Game and position analysis',
  'parties.analyzerEmpty': 'Paste a PGN to start AnyLyseur.',
  'parties.analyzerPaste': 'Paste a PGN here…',
  'parties.analyzerLoad': 'Load',
  'parties.parseError': 'Unable to read this game.',
  'parties.parseErrorHint': 'Check the PGN (moves, headers) and try again.',
  'parties.openAnalyzer': 'Open AnyLyseur',
  'parties.openWorkspace': 'Analyze from the starting position',
  'parties.workspace': 'Game analysis',
  'parties.workspaceSubtitle': 'Game and analysis — one shared state',
  'game.movesPlayed': 'Moves played',
  'game.exportPgn': 'Export PGN',
  'game.export': 'Export',
  'game.yourTurn': 'Your move.',
  'game.timeoutWinWhite': 'Time — White wins.',
  'game.timeoutWinBlack': 'Time — Black wins.',
  'game.timeoutDraw': 'Time — draw (insufficient mating material).',
  'classic.timeControlSection': 'Time control',
  'classic.time.unlimited': 'Unlimited',
  'classic.time.bullet': 'Bullet',
  'classic.time.blitz': 'Blitz',
  'classic.time.rapid': 'Rapid',
  'classic.timeUnlimitedDetail': 'No time limit',
  'classic.timeBulletDetail': '1 min + 1 s / move',
  'classic.timeBlitzDetail': '3 min + 2 s / move',
  'classic.timeRapidDetail': '10 min + 2 s / move',
  'classic.assistanceSection': 'Playing aids',
  'classic.liveAnalysis': 'Live analysis',
  'classic.liveAnalysisHint': 'Evaluation bar during the game',
  'classic.bestMoveArrow': 'Best-move arrow',
  'classic.bestMoveArrowHint': 'Orange hint on your turn only',
  'classic.assistOn': 'On',
  'classic.assistOff': 'Off',
  'classic.you': 'You',
  'classic.opponent': 'Computer',
  'game.opponentThinking': 'Opponent is thinking…',
  'game.opponentPreparing': 'Opponent is preparing a move…',
  'game.opponentFailed': 'The engine could not play this move.',
  'game.opponentRetry': 'Retry',
  'game.unrecognized': 'Move not recognized. Try again.',
  'game.ambiguous': 'Ambiguous move. Specify the from-square.',
  'game.illegal': 'Illegal move. Try again.',
  'game.heard': 'Heard: {{text}}',
  'game.configure': 'Set up the game',
  'game.composeOrDictate': 'Compose or dictate the move',
  'game.startsHere': 'The game starts here',
  'game.check': 'Check.',
  'game.checkmate': 'Checkmate. Game over.',
  'game.stalemate': 'Stalemate. Draw.',
  'game.draw': 'Draw.',
  'game.drawRepetition': 'Draw by repetition.',
  'game.drawMaterial': 'Draw by insufficient material.',
  'game.gameOver': 'Game over.',
  'game.undoToStartStatus': 'Your move.',
  'game.undoToStartSpeak': 'Move undone. Back to the start.',
  'game.undoOpponentSpeak':
    "Move undone. Opponent's last move: {{move}}",
  'game.sideToMoveWhite': 'White to move',
  'game.sideToMoveBlack': 'Black to move',
  'game.perspectiveWhite': 'White’s perspective',
  'game.perspectiveBlack': 'Black’s perspective',
  'game.playAsWhite': 'I play White',
  'game.playAsBlack': 'I play Black',
  'game.emptyHistory': 'No moves played yet.',
  'game.promotion': 'Promotion',
  'keypad.showClassic': 'Classic / manual mode',
  'keypad.a11y': 'Chess move keypad',
  'keypad.clear': 'Clr',
  'keypad.show': 'Show chess move keypad',
  'keypad.hide': 'Hide chess move keypad',
  'keypad.systemOn': 'Return to chess move keypad',
  'keypad.systemOff': 'Use system keyboard',
  'a11y.back': 'Back',
  'a11y.voiceMute': 'Mute voice',
  'a11y.voiceUnmute': 'Unmute voice',
  'a11y.boardHide': 'Hide board',
  'a11y.boardShow': 'Show board',
  'a11y.coordsHide': 'Hide coordinates',
  'a11y.coordsShow': 'Show coordinates',
  'a11y.boardHidden': 'Board hidden',
  'a11y.validateMove': 'Submit move',
  'a11y.randomCamp': 'Random side',
  'a11y.moveRecognized': 'Move recognized',
  'a11y.listening': 'Listening…',
  'a11y.speak': 'Speak',
  'a11y.fullMoves': 'Full moves',
  'a11y.speed': 'Speed',
  'a11y.voiceSpeed': 'Voice speed',
  'a11y.pgnEnable': 'Enable this PGN',
  'a11y.pgnDisable': 'Disable this PGN',
  'a11y.questionCorrect': 'Correct answer',
  'a11y.questionIncorrect': 'Incorrect answer',
  'a11y.illustration': 'Illustration',
  'a11y.errorDetails': 'View error details',
  'a11y.closeErrorDetails': 'Close error details',
  'errors.generic': 'Something went wrong',
  'errors.tryAgain': 'Try Again',
  'errors.notFoundTitle': 'Oops!',
  'errors.notFoundBody': "This screen doesn't exist.",
  'errors.goHome': 'Go to home screen',
  'errors.noPgn': 'No PGN imported',
  'errors.noRecords': 'No records yet',
  'errors.repertoireLoad': 'Unable to load repertoire',
  'errors.invalidMove': 'Invalid move',
  'errors.noPuzzle': 'No puzzle available',
  'errors.micDenied': 'Microphone permission denied',
  'errors.voiceUnavailable': 'Voice recognition unavailable',
  'errors.folderNotFound': 'Folder not found.',
  'errors.folderEmptyName': 'Folder name cannot be empty.',
  'errors.folderExists': 'A folder named “{{name}}” already exists in this location.',
  'errors.folderNotEmpty':
    'This folder still has items. Confirm that they should be kept before deleting it.',
  'errors.folderCycle':
    'A folder cannot be moved into itself or one of its subfolders.',
  'errors.pgnEmpty': 'PGN content is empty.',
  'errors.pgnNotFound': 'PGN file not found.',
  'errors.filePgnNotFound': 'PGN file not found.',
  'errors.systemFolderProtected': 'This system folder cannot be changed.',
  'openings.title': 'Openings repertoire',
  'openings.repertoires': 'PGN repertoires',
  'openings.new': 'New',
  'openings.deleteFolderTitle': 'Delete folder',
  'openings.deleteFolderBody':
    'Delete “{{name}}” and all PGN files it contains?',
  'openings.deleteEmptyFolderBody': 'Delete the empty folder “{{name}}”?',
  'openings.deleteFolderKeepBody':
    '“{{name}}” contains folders or studies. They will be moved into “{{parent}}”. No study will be deleted.',
  'openings.deleteFolderKeepRootBody':
    '“{{name}}” is at the root. Its subfolders stay in the same color, and its studies move to Unfiled. No study will be deleted.',
  'openings.keepContents': 'Keep contents',
  'openings.createSubfolder': 'New subfolder',
  'openings.moveFolder': 'Move folder',
  'openings.moveToTitle': 'Move to…',
  'openings.moveToRootWhite': 'White root',
  'openings.moveToRootBlack': 'Black root',
  'openings.selectStudies': 'Select',
  'openings.cancelSelection': 'Cancel selection',
  'openings.moveSelection': 'Move ({{count}})',
  'openings.selectAll': 'Select all',
  'openings.selectedCount': '{{count}} item(s) selected',
  'openings.treeContents': '{{folders}} folder(s) · {{files}} studies',
  'openings.subtreeLines': '{{count}} line(s)',
  'openings.sortMenu': 'Sort',
  'openings.sortMenuHint':
    'Automatic sorting does not erase your saved manual order.',
  'openings.sortManual': 'Manual order',
  'openings.sortNameAsc': 'Name A → Z',
  'openings.sortNameDesc': 'Name Z → A',
  'openings.sortCreatedAsc': 'Created ↑',
  'openings.sortCreatedDesc': 'Created ↓',
  'openings.sortUpdatedAsc': 'Updated ↑',
  'openings.sortUpdatedDesc': 'Updated ↓',
  'openings.reorderUp': 'Move up',
  'openings.reorderDown': 'Move down',
  'openings.dragHandle': 'Reorder handle — drag to rearrange',
  'openings.breadcrumbRoot': 'Repertoire root',
  'openings.learnSubtreeHint': 'Studies in subfolders are included.',
  'openings.accountRequiredTitle': 'Your studies belong to your account',
  'openings.accountRequiredBody':
    'A fresh install contains no personal studies. Sign in or create an account to import, edit, and recover your PGNs. Guest mode stays empty.',
  'openings.expandFolder': 'Expand {{name}}',
  'openings.collapseFolder': 'Collapse {{name}}',
  'openings.deleteFileTitle': 'Delete file',
  'openings.deleteFileBody': 'Delete “{{name}}”?',
  'openings.import': 'Import',
  'openings.importDestination': 'Destination folder',
  'openings.replace': 'Replace',
  'openings.exercises': 'Exercises',
  'openings.playVsRepertoire': 'Play against the repertoire',
  'openings.continueLine': 'Recite the line',
  'openings.folderMissing': 'Folder not found',
  'openings.repertoire': 'Repertoire',
  'openings.theory': 'Theory',
  'openings.stockfish': 'Stockfish',
  'openings.viewTheoryLine': 'View theory line',
  'openings.theoryDeviation': 'You left theory with {{move}}.',
  'openings.theoryComplete': 'Theory line complete.',
  'openings.leftTheory': 'You left the theoretical line.',
  'openings.endOfTheoreticalLine': 'End of this theoretical line',
  'openings.restartLine': 'Restart this line',
  'openings.nextLine': 'Next line',
  'openings.continueVsStockfish': 'Continue vs Stockfish · {{level}}',
  'openings.moreActions': 'More actions',
  'openings.wrongMoveShort': '{{move}} leaves the line',
  'openings.moveHistoryPlayer': 'Your moves',
  'openings.moveHistoryOpponent': 'Replies',
  'openings.commentExpand': 'Read more',
  'openings.commentCollapse': 'Show less',
  'openings.positionView': 'View position',
  'openings.undoThinkAgain': 'Undo my last move and think again',
  'openings.showExpectedMove': 'Show expected move',
  'openings.showFullLine': 'Show full line',
  'openings.assistHint': 'Hint',
  'openings.assistRevealMove': 'Reveal move',
  'openings.assistRevealLine': 'Reveal full line',
  'openings.assistHintTitle': 'Hint',
  'openings.assistRevealMoveTitle': 'Expected move',
  'openings.assistRevealLineTitle': 'Full continuation',
  'openings.assistHintStatus': 'Hint: {{cue}}',
  'openings.assistPreciseHint': 'Precise hint',
  'openings.assistPreciseHintStatus': '{{piece}} to {{square}}',
  'openings.assistPieceKing': 'You must move the king.',
  'openings.assistPieceQueen': 'You must move the queen.',
  'openings.assistPieceRook': 'You must move a rook.',
  'openings.assistPieceBishop': 'You must move a bishop.',
  'openings.assistPieceKnight': 'You must move a knight.',
  'openings.assistPiecePawn': 'You must move a pawn.',
  'openings.assistPieceNameKing': 'King',
  'openings.assistPieceNameQueen': 'Queen',
  'openings.assistPieceNameRook': 'Rook',
  'openings.assistPieceNameBishop': 'Bishop',
  'openings.assistPieceNameKnight': 'Knight',
  'openings.assistPieceNamePawn': 'Pawn',
  'openings.variantSwitchAccepted': 'Move present in your repertoire. Continuing: {{name}}.',
  'openings.variantOffReviewProgramme': 'Variation outside the review programme: {{name}}. Continuing as learning.',
  'openings.variantLeftTargetedScope': 'Continuation outside the targeted scope: {{name}}.',
  'openings.trainTitle': 'My training',
  'openings.hubTrainHint': 'Today’s programme, reasons, and upcoming reviews.',
  'openings.trainLead': 'Work the right lines at the right time.',
  'openings.trainProgrammeTitle': 'Today’s programme',
  'openings.trainExclusiveHint': 'Exclusive counters — do not add them to overlapping indicators.',
  'openings.trainCounter.toReview': 'To review',
  'openings.trainCounter.toConsolidate': 'To consolidate',
  'openings.trainCounter.frequentErrors': 'Frequent errors',
  'openings.trainCounter.toLearnActivated': 'To learn',
  'openings.trainStartCta': 'Start smart review',
  'openings.trainBeginPlay': 'Start — Play',
  'openings.trainBeginRecite': 'Start — Recite',
  'openings.trainStartPlay': 'Play',
  'openings.trainStartRecite': 'Recite',
  'openings.trainModePlay': 'Play',
  'openings.trainModeRecite': 'Recite',
  'openings.lot12dCompare': 'Compare',
  'openings.lot12dExact': 'Exact duplicate',
  'openings.lot12dSimilar': 'Similar PGNs',
  'openings.lot12dPosition': 'Starting position',
  'openings.lot12dMoves': 'Move sequence',
  'openings.lot12dVariants': 'Variations',
  'openings.lot12dComments': 'Comments',
  'openings.lot12dAnnotations': 'PGN annotations',
  'openings.lot12dSide': 'Repertoire side',
  'openings.lot12dSame': 'Same',
  'openings.lot12dDifferent': 'Different',
  'openings.lot12dRename': 'Rename',
  'openings.lot12dKeepBoth': 'Keep the files',
  'openings.lot12dDuplicateError': 'The change could not be saved. Try again.',
  'openings.lot12dDueCount': 'Lines to review · {{count}}',
  'openings.lot12dStart': 'Start my training',
  'openings.lot12dMode': 'How do you want to practise?',
  'openings.lot12dShared': 'One programme, two ways to practise.',
  'openings.lot12dProgress': 'My progress',
  'openings.lot12dHistory': 'History',
  'openings.lot12dActivity': 'My activity',
  'openings.lot12dFilter': 'Filter lines',
  'openings.lot12dCommunity': 'Community',
  'openings.lot12dGames': 'Analyse my games',
  'openings.lot12dGamesHint': 'Import and compare to my repertoire',
  'openings.lot12dLibrary': 'Personal game library',
  'openings.lot12dModeRates': 'Accuracy by mode',
  'community.catalogExpired': 'Your AnyChess session expired. Sign in again to continue.',
  'community.catalogAccount': 'AnyChess account connected',
  'openings.trainModeHint': 'General knowledge is shared; SRS due dates stay mode-specific.',
  'openings.trainFolderAll': 'All folders',
  'openings.trainFolderRecursiveHint': 'Includes subfolders',
  'openings.trainFrequentErrorUnits': '{{lines}} line(s) · {{positions}} problem position(s)',
  'openings.trainScheduleLegend': 'Currently known due dates (not a hard prediction). Overdue items are included in today.',
  'openings.trainScheduleOverdue': '{{count}} overdue review(s) included in today',
  'openings.trainLoadErrorTitle': 'Could not load the programme',
  'openings.trainRetry': 'Retry',
  'openings.trainOpenSheet': 'Pedagogical sheet',
  'openings.trainWhyTitle': 'Why these lines?',
  'openings.trainScheduleTitle': 'Upcoming reviews',
  'openings.trainLearningTitle': 'Keep learning',
  'openings.trainLearningBody': 'You can enrich your programme by gradually learning lines from your repertoire.',
  'openings.trainLearningCta': 'Discover my next lines',
  'openings.trainScopeAll': 'All',
  'openings.trainScopeWhite': 'White',
  'openings.trainScopeBlack': 'Black',
  'openings.trainNoActivationTitle': 'No lines activated',
  'openings.trainNoActivationBody': 'Activate lines in Learn to build your review programme. Nothing is activated automatically.',
  'openings.trainNoDue': 'No reviews due right now — consolidation or voluntary learning are available.',
  'openings.trainNoRecommendations': 'No recommendation in this scope yet.',
  'openings.trainNoPick': 'Could not start a line in this scope.',
  'openings.trainReason.due-today': 'Review scheduled today',
  'openings.trainReason.overdue-days': 'Review overdue by {{days}} day(s)',
  'openings.trainReason.near-due': 'Review coming soon',
  'openings.trainReason.fragile': 'Fragile line to consolidate',
  'openings.trainReason.frequent-errors': '{{count}} errors on the same move',
  'openings.trainReason.recent-reveal': 'Last attempt used a reveal',
  'openings.trainReason.recent-assisted': 'Last attempt used assistance',
  'openings.trainReason.consolidate': 'Knowledge to consolidate',
  'openings.trainReason.activated-never-evaluated': 'Activated line never evaluated',
  'openings.trainReason.new-line': 'New programme line',
  'openings.trainReason.manual': 'Manual selection',
  'openings.trainReason.no-due-consolidate': 'No review due — consolidation offered',
  'openings.trainReason.fallback': 'Smart programme fill',
  'openings.trainLearnKind.recent-folder': 'Recent folder',
  'openings.trainLearnKind.started-unacquired': 'Started, not acquired',
  'openings.trainLearnKind.unworked-in-folder': 'Not worked yet',
  'openings.trainLearnKind.known-not-activated': 'Known, not activated',
  'openings.viewCourse': 'View course',
  'openings.replayLine': 'Replay line',
  'openings.finishReview': 'Finish review',
  'openings.tryOtherVariant': 'Try another variation',
  'openings.tryOtherOpenings': 'Try other opening lines',
  'openings.quitExercise': 'Quit',
  'openings.hideBoard': 'Hide board',
  'openings.analyzeCourse': 'Analyze',
  'openings.sessionLengthFreeNote': 'Free mode: you decide when to stop. No fixed line count.',
  'records.opening.perfectStreak': 'Perfect lines in a row',
  'records.opening.sessionCount': 'Recorded attempts',
  'records.opening.bestFirstTry': 'Best first-try accuracy',
  'records.opening.play': 'Play the opening',
  'records.opening.recite': 'Recite the line',
  'records.opening.ambiguous': 'Unattributable history',
  'openings.moveOr': ' or ',
  'openings.expectedMove': 'Expected move: {{move}}',
  'openings.theoryCompleteContinuing': 'Theory complete · Continuing vs Stockfish',
  'openings.theoryLineTitle': 'Theory line',
  'openings.playedMoveHeading': 'Your move',
  'openings.availableTheoryMoves': 'Available theoretical moves',
  'openings.close': 'Close',
  'openings.theoryReport': 'Report: {{message}}',
  'openings.theoryReportComplete':
    'Report: imported theory line followed to the end.',
  'openings.returnToRepertoire': 'Back to repertoire',
  'openings.yourTurnContinue': 'Your turn to recite',
  'openings.lineComplete': 'Line complete',
  'openings.lineFinishedTitle': 'Line finished',
  'openings.lineFinishedErrors':
    '{{errors}} {{errorWord}} with an error out of {{moves}} {{moveWord}} to find',
  'openings.lineFinishedRevealed': '{{count}} {{moveWord}} {{revealed}}',
  'openings.lineFinishedLifetime':
    'This line: {{completed}} completed reviews · {{successes}} successes',
  'openings.reviewMoveSingular': 'move',
  'openings.reviewMovePlural': 'moves',
  'openings.reviewRevealedSingular': 'revealed',
  'openings.reviewRevealedPlural': 'revealed',
  'openings.pgnCommentHeading': 'PGN comment',
  'openings.seeFinalComment': 'View the final comment',
  'openings.finalCommentTitle': 'Final comment',
  'openings.finalCommentExpand': 'Read more',
  'openings.finalCommentCollapse': 'Collapse',
  'openings.voiceSpeed': 'Voice speed',
  'openings.startLine': 'Starting line',
  'openings.positionReached': 'Position reached',
  'openings.importPgn': 'Import a PGN',
  'openings.importModalTitle': 'Import a PGN',
  'openings.replaceModalTitle': 'Replace PGN',
  'openings.pgnEvent': 'AnyChess — Openings repertoire',
  'openings.sidePickerTitle': 'Which side do you play?',
  'blind.title': 'Memorization',
  'blind.listenReconstruct': 'Listen then reconstruct',
  'blind.listenReconstructDesc':
    'Listen to moves, then replay them in the right order.',
  'blind.watchRecite': 'Watch then recite',
  'blind.watchReciteDesc':
    'Watch moves, then recite them out loud.',
  'blind.fullMoves': 'Full moves',
  'blind.generate': 'Generate sequence',
  'blind.recitation': 'Recitation',
  'blind.reconstruction': 'Reconstruction',
  'blind.recognized': 'Recognized: {{san}}',
  'blind.skip': 'Skip',
  'blind.hint': 'Hint',
  'blind.recitePrompt': 'Say the next move out loud.',
  'blind.reconstructPrompt': 'Play the next move.',
  'blind.moveSkipped': 'Move skipped.',
  'blind.illegal': 'Illegal move.',
  'blind.correct': 'Correct.',
  'blind.moveError': 'Wrong move',
  'blind.expectedMove': 'Expected move: {{move}}',
  'blind.hintUsed': 'Hint used',
  'blind.recordListen': 'Listen/reconstruct record',
  'blind.recordWatch': 'Watch/recite record',
  'puzzle.title': 'Tactical training',
  'puzzle.nextMove': 'Next move: {{san}}',
  'puzzle.nextMoveLabel': 'Next move',
  'puzzle.sideWhite': 'White to move.',
  'puzzle.sideBlack': 'Black to move.',
  'puzzle.youPlayWhite': 'You play White',
  'puzzle.youPlayBlack': 'You play Black',
  'puzzle.plyAnnounce': '{{user}} played. Opponent plays {{opponent}}.',
  'puzzle.plyAnnounceNoReply': '{{user}} played.',
  'puzzle.solution': 'Solution',
  'puzzle.solved': 'Puzzle solved',
  'puzzle.solvedWithHelp': 'Puzzle solved with help',
  'puzzle.illegal': 'Illegal move.',
  'puzzle.incorrect': 'Incorrect move. Try again.',
  'puzzle.correct': 'Correct.',
  'puzzle.repeated': 'Repeated position.',
  'puzzle.unsolved': 'Puzzle unsolved',
  'puzzle.findMove': 'Find the move.',
  'puzzle.replaying': 'Replaying…',
  'puzzle.hubTitle': 'Tactical Training',
  'vision.title': 'Board vision',
  'vision.subtitle':
    'Practice following moves and visualizing positions.',
  'vision.mental': 'Mental position tracking',
  'vision.mentalDesc':
    'Follow the moves in your head, then find the position.',
  'vision.nommer': 'Name the move',
  'vision.nommerDesc': 'Watch a move and give its name.',
  'vision.jouer': 'Play the move',
  'vision.jouerDesc': 'Read a move and play it on the board.',
  'vision.incorrectRetry': 'Incorrect — try again',
  'vision.correct': 'Correct',
  'vision.records': 'Records',
  'vision.fullMovesHint': '{{full}} full moves = {{half}} half-moves',
  'vision.perspective': 'PERSPECTIVE',
  'vision.dictate': 'Dictate the sequence',
  'vision.showBoard': 'Show the board during the sequence',
  'vision.sequence': 'Sequence',
  'vision.questionProgress': 'Question {{current}} / {{total}}',
  'vision.relisten': 'Replay the sequence',
  'vision.answerPlaceholder': 'Typed answer…',
  'vision.finishedScore': 'Done — score {{score}}/{{total}}',
  'vision.helpUsed': ' · help used',
  'vision.yourAnswer': 'Your answer: {{answer}}',
  'vision.newSequence': 'New sequence',
  'vision.nommerIntro':
    'Identify as many moves as you can in 60 seconds. No per-question time limit.',
  'vision.jouerIntro':
    'Play the requested move on the board as quickly as possible for 60 seconds.',
  'vision.lastMovePrompt': 'What was the last move?',
  'vision.unrecognizedRetry': 'Unrecognized move — try again',
  'vision.nommerPlaceholder': 'e.g. Knight takes e5',
  'vision.namedCorrect': 'Moves named correctly',
  'vision.playedCorrect': 'Moves played correctly',
  'vision.currentRecord': 'Current record: {{record}}',
  'vision.viewRecords': 'View records',
  'vision.scoreLabel': 'Score: {{score}}',
  'vision.scoreHeading': 'SCORE',
  'vision.newRecord': 'New record!',
  'vision.wrongCount': 'Incorrect: {{count}}',
  'vision.recordValue': 'Record: {{record}}',
  'quiz.title': 'General knowledge',
  'quiz.subtitle':
    'Discover openings and test your chess knowledge.',
  'quiz.quiz': 'Quiz',
  'quiz.culture': 'Chess culture',
  'quiz.cultureDesc':
    'Answer questions about the world of chess.',
  'quiz.cultureMixed': 'Chess culture — 10 mixed questions',
  'quiz.quelle': 'Which opening?',
  'quiz.quelleDesc': 'Guess the opening from the moves played.',
  'quiz.quelleIntro':
    'Find the opening’s name in a {{count}}-question test. Choose the level that matches what you know.',
  'quiz.quelleLevel.debutant':
    'I play chess, but I still know few opening names.',
  'quiz.quelleLevel.confirme':
    'I know a few openings and I am starting to tell their variations apart.',
  'quiz.quelleLevel.expert':
    'I recognize the main openings, but I still hesitate between their variations.',
  'quiz.quelleLevel.grandMaitre':
    'I know many variations and I want to name them without multiple-choice options.',
  'quiz.defendsNulle': 'Defend the draw!',
  'quiz.defendsNullePageTitle': 'Endgame Training',
  'quiz.defendsNulleDesc':
    'Hold an equal position against Stockfish.',
  'quiz.defendsNulleLead': 'Choose an endgame.',
  'quiz.defendsNulleProgress': 'Moves played: {{current}}',
  'quiz.defendsNulleThinking': 'Stockfish is analyzing…',
  'quiz.defendsNullePreparing': 'Preparing Stockfish…',
  'quiz.defendsNulleReflecting': 'Stockfish is thinking…',
  'quiz.defendsNulleLoading': 'Loading…',
  'quiz.defendsNulleAgain': 'New position',
  'quiz.defendsNulleNext': 'Next position',
  'quiz.defendsNulleContinue': 'Continue',
  'quiz.defendsNulleRestart': 'Restart',
  'quiz.defendsNulleAnother': 'Play another endgame',
  'quiz.defendsNulleEngineUnavailable':
    'Stockfish is not available in this version of the app.',
  'quiz.stockfishPreparing': 'Preparing Stockfish…',
  'quiz.stockfishWebError': 'Stockfish could not start in this browser.',
  'quiz.stockfishNativeUnavailable':
    'Stockfish is not yet available on this mobile platform.',
  'quiz.stockfishRetry': 'Retry',
  'quiz.stockfishBack': 'Back',
  'quiz.positionNotFound': 'This position could not be found.',
  'quiz.stockfishDevDetail':
    'Status: {{status}}\nError: {{error}}\nWorker: {{worker}}',
  'quiz.endgameNewFinales': 'New Endgames!',
  'quiz.endgameNewFinalesDesc':
    'A random varied position you have never finished.',
  'quiz.endgameTryAgain': 'Endgames to review',
  'quiz.endgameTryAgainDesc': 'Positions marked with a star.',
  'quiz.endgameTryAgainEmpty':
    'No endgame to review. A star adds one.',
  'quiz.endgamePoolExhausted':
    'You have finished every available new position.',
  'quiz.endgamePoolPreparing':
    'New endgames are being prepared.',
  'quiz.endgameMovesResisted': 'Moves resisted: {{count}}',
  'quiz.endgameHideGauge': 'Hide gauge',
  'quiz.endgameShowGauge': 'Show gauge',
  'quiz.endgameOffScore': 'Off-score continuation',
  'quiz.endgameVerifying': 'Verifying…',
  'quiz.endgameThisAttempt': 'This attempt: {{count}} moves',
  'quiz.endgamePrevAttempt': 'Previous attempt: {{count}} moves',
  'quiz.endgameBestAttempt': 'Best attempt: {{count}} moves',
  'quiz.endgameAnalyse': 'Analyse!',
  'quiz.analyseGame': 'Analyse game',
  'quiz.analysePosition': 'Analyse position',
  'quiz.endgameAddTryAgain': 'Add to endgames to review',
  'quiz.endgameAddedTryAgain': 'Added to endgames to review',
  'quiz.endgameRetry': 'Retry',
  'quiz.endgameContinuePosition': 'Continue the position',
  'quiz.endgameContinueOffScore': 'Continue off score',
  'quiz.endgameRemoveTryAgain': 'Remove from endgames to review',
  'quiz.endgameBackMenu': 'Back to menu',
  'quiz.ddNewFinale': 'New endgame',
  'quiz.ddNewFinaleSubtitle': 'Train on a new position.',
  'quiz.ddReviewFinales': 'Endgames to review',
  'quiz.ddReviewSubtitle': 'Positions to rework',
  'quiz.ddHistory': 'History',
  'quiz.ddHistorySubtitle': 'Endgames I played',
  'quiz.ddFavoritesEmpty': 'No endgame to review. A star adds one.',
  'quiz.ddHistoryEmpty': 'No attempts yet. The latest ones will appear here.',
  'quiz.ddDefendWithWhite': 'Defend the draw with White',
  'quiz.ddDefendWithBlack': 'Defend the draw with Black',
  'quiz.ddResultDraw': 'Draw saved — Well played!',
  'quiz.ddResultStalemate': 'Draw by stalemate',
  'quiz.ddResultLoss': 'Draw lost',
  'quiz.ddResultWin': 'Position won — Well played!',
  'quiz.ddResultInterrupted': 'Attempt interrupted',
  'quiz.ddResultUnknown': 'Result unavailable',
  'quiz.ddDecisiveMove': 'The decisive move',
  'quiz.ddAfterMove': 'After this move',
  'quiz.ddBeforeMove': 'Before this move',
  'quiz.ddKeepDraw': 'To keep the draw',
  'quiz.ddMoreAlternatives': 'Other moves worked too.',
  'quiz.ddNoAlternatives': 'No other move confirmed.',
  'quiz.ddDiagnosticUncertain': 'The diagnosis for this move is unavailable.',
  'quiz.ddEvalMissing': 'Evaluation unavailable',
  'quiz.ddEvalPerspective': 'Evaluation from the side you are defending.',
  'quiz.ddUnstarTitle': 'Remove this endgame from endgames to review?',
  'quiz.ddUnstarConfirm': 'Remove',
  'quiz.ddStarAdd': 'Add to endgames to review',
  'quiz.ddStarRemove': 'Remove from endgames to review',
  'quiz.endgameObjectiveWin': 'Objective: win this endgame',
  'quiz.endgameObjectiveDraw': 'Objective: save the draw',
  'quiz.endgameOfferDraw': 'Offer draw',
  'quiz.endgameCopyFen': 'Copy FEN',
  'quiz.endgameFenCopied': 'FEN copied!',
  'quiz.endgameReplay': 'Replay endgame',
  'quiz.theoreticalEndgameTitle': 'Theoretical Endgames',
  'quiz.theoreticalEndgameDesc':
    'Pick an endgame and practice playing it.',
  'quiz.theoreticalEndgameLead': 'Practice essential endgames through repetition.',
  'quiz.theoreticalRandom': 'Random',
  'quiz.theoreticalViewList': 'List',
  'quiz.theoreticalViewCards': 'Cards',
  'quiz.theoreticalAllMastered': 'All themes mastered — random position from the pool.',
  'quiz.theoreticalNoAttempts': '—/5',
  'quiz.theoreticalCompleted': 'Completed',
  'quiz.theoreticalObjectiveWin': 'Win the position',
  'quiz.theoreticalObjectiveDraw': 'Obtain at least a draw',
  'quiz.theoreticalObjectiveStopPawn': 'Stop the pawn',
  'quiz.theoreticalObjectivePromote': 'Promote the pawn and win',
  'quiz.theoreticalMovesPlayed': 'Moves played: {{count}}',
  'quiz.theoreticalResultStats': '{{moves}} moves · {{time}}',
  'quiz.theoreticalLegacyBadge': 'Previous scale: {{score}}',
  'quiz.theoreticalOffScore': 'Off-score continuation',
  'quiz.theoreticalVerifying': 'Verifying…',
  'quiz.theoreticalAnalyse': 'Analyse',
  'quiz.theoreticalRetry': 'Restart',
  'quiz.theoreticalNext': 'New position',
  'quiz.theoreticalContinueOffScore': 'Continue off score',
  'quiz.theoreticalBackThemes': 'Back to themes',
  'quiz.theoreticalExitTitle': 'Leave this endgame?',
  'quiz.theoreticalExitBody':
    'This attempt will be abandoned and will not affect your score.',
  'quiz.theoreticalExitContinue': 'Continue the endgame',
  'quiz.theoreticalExitConfirm': 'Leave',
  'quiz.theoreticalScoreOld': 'Previous score: {{score}}',
  'quiz.theoreticalScoreNew': 'New score: {{score}}',
  'quiz.theoreticalScoreAttempts': '{{count}} scored attempt(s)',
  'quiz.theoreticalScorePending': 'Score in progress…',
  'quiz.theoreticalRecalculate': 'Recalculate the score',
  'quiz.theoreticalEstimatedScore': 'Estimated score: {{score}}',
  'quiz.theoreticalAttemptWins': '{{attempts}} attempt(s), {{wins}} win(s)',
  'quiz.theoreticalAttemptNote': 'Score: {{score}}',
  'quiz.theoreticalAverage': 'Average: {{score}}',
  'quiz.theoreticalResetTheme': 'Reset this theme',
  'quiz.theoreticalResetAll': 'Reset all theoretical endgames',
  'quiz.theoreticalResetThemeTitle': 'Reset this theme?',
  'quiz.theoreticalResetThemeBody':
    'Grades, the average, records, and the attempt and success counters for “{{theme}}” will be cleared. The catalogue, variants, and explanations stay. Saved games stay.',
  'quiz.theoreticalResetAllTitle': 'Reset all theoretical endgames?',
  'quiz.theoreticalResetAllBody':
    'Grades, averages, records, and the attempt and success counters for every theoretical endgame will be cleared. The catalogue, variants, and explanations stay. Saved games, other modes, openings, favourites, and the profile stay.',
  'quiz.theoreticalResetConfirm': 'Reset',
  'quiz.theoreticalThemeQueenMate': 'Queen and king vs king',
  'quiz.theoreticalThemeRookMate': 'Rook and king vs king',
  'quiz.theoreticalThemeTwoBishopsMate': 'Two bishops vs king',
  'quiz.theoreticalThemePawnSquare': 'Pawn square',
  'quiz.theoreticalThemeOpposition': 'Opposition',
  'quiz.theoreticalThemeKpVsK': 'King and pawn vs king',
  'quiz.theoreticalThemePawnRace': 'Pawn race',
  'quiz.theoreticalThemePawnBreakthrough': 'Pawn breakthrough',
  'quiz.theoreticalThemeThreePawns': 'Three pawns vs three pawns',
  'quiz.theoreticalThemeLucena': 'Lucena position',
  'quiz.theoreticalThemePhilidor': 'Philidor position',
  'quiz.theoreticalThemeKeySquares': 'Pawn key squares',
  'quiz.theoreticalThemeRookPawn': 'Rook pawn versus king',
  'quiz.theoreticalThemeOutsidePassed': 'Outside passed pawn',
  'quiz.theoreticalThemeTriangulation': 'Triangulation and zugzwang',
  'quiz.theoreticalThemeBadBishop': 'Bishop and rook pawn: wrong bishop',
  'quiz.theoreticalThemeQueenVsPawn': 'Queen versus pawn on the 7th rank',
  'quiz.theoreticalThemeLateralChecks': 'Defence by lateral checks',
  'quiz.theoreticalThemeVancura': 'Vancura position',
  'quiz.theoreticalExplainLink': 'Endgame explanation',
  'quiz.theoreticalExplainPrinciple': 'Principle',
  'quiz.theoreticalExplainSeek': 'What to look for',
  'quiz.theoreticalExplainMethod': 'Method',
  'quiz.theoreticalExplainAvoid': 'Mistake to avoid',
  'quiz.theoreticalExplainPlay': 'Play this endgame',
  'quiz.theoreticalExplainClose': 'Close',
  'quiz.incorrect': 'Incorrect.',
  'quiz.correct': 'Correct.',
  'quiz.played': 'Played: {{moves}}',
  'quiz.expected': 'Expected: {{san}}',
  'quiz.goodAnswer': 'Correct answer',
  'quiz.badAnswer': 'Wrong answer',
  'quiz.correctWas': 'Correct answer: {{answer}}',
  'quiz.wasQuestionCorrect': 'Was this question correct?',
  'quiz.nextQuestion': 'Next question',
  'quiz.seeResults': 'See results',
  'quiz.finished': 'Quiz finished',
  'quiz.noQuestions': 'No questions available right now.',
  'quiz.score': 'Score {{correct}} / {{total}}',
  'quiz.yourAnswers': 'Your answers',
  'quiz.yourChoice': 'Your answer: {{answer}}',
  'quiz.seeExplanation': 'See explanation',
  'quiz.hideExplanation': 'Hide explanation',
  'quiz.correctAnswersCount': 'Correct answers: {{count}}',
  'quiz.incorrectAnswersCount': 'Incorrect answers: {{count}}',
  'quiz.replay': 'Play again',
  'quiz.backToHub': 'Back to General knowledge',
  'quiz.identifyPrompt': 'Identify the opening after this line:',
  'quiz.openingPlaceholder': 'Opening name',
  'quiz.selectFamily': 'Which opening family?',
  'quiz.selectVariation': 'Which variation?',
  'quiz.selectOpening': 'Which opening?',
  'quiz.stepFamily': 'Step 1 — Family',
  'quiz.stepVariation': 'Step 2 — Variation',
  'quiz.correctExclaim': 'Correct!',
  'quiz.correctFamily': 'Correct (family accepted)!',
  'quiz.answerIs': 'Answer: {{name}}',
  'quiz.newOpening': 'New opening',
  'quiz.pickLevel': 'Choose your level',
  'quiz.notEnoughLines':
    'Not enough openings for this level ({{available}} / {{needed}}). Pick another level.',
  'quiz.reviewQuestions': 'Review questions',
  'quiz.changeLevel': 'Change level',
  'quiz.seeRecords': 'See records',
  'quiz.replaySameLevel': 'Replay this level',
  'quiz.buildSubtitle': 'Play the exact reference line, move by move.',
  'quiz.opening': 'OPENING',
  'quiz.variation': 'VARIATION',
  'quiz.change': 'Change',
  'quiz.yourTurnRestart': 'Your turn to start again',
  'quiz.replaying': 'Replaying the opening…',
  'quiz.dictatePlaceholder': 'Dictate or type the move',
  'quiz.reviewOpening': 'Review the opening',
  'quiz.unrecognized': 'Unrecognized move.',
  'quiz.ambiguous': 'Ambiguous — rephrase the move (not counted as an error).',
  'quiz.constructed': 'Opening built!',
  'records.title': 'Records',
  'records.resetTitle': 'Reset records?',
  'records.resetBody':
    'This deletes your saved records and streaks. Your PGN repertoires, preferences and profile will be kept.',
  'records.empty': 'No records yet',
  'records.cat.tactics': 'Tactics',
  'records.cat.naming': 'Name the move',
  'records.cat.play': 'Play the move',
  'records.cat.blind': 'Memorization',
  'records.cat.culture': 'Culture',
  'records.cat.openingQuiz': 'Which opening',
  'records.cat.tacticsDesc': 'Best puzzle streaks by difficulty band',
  'records.cat.namingDesc': 'Best 60-second score (Board vision)',
  'records.cat.playDesc': 'Best 60-second score (Board vision)',
  'records.cat.blindDesc':
    'Best number of full moves at 100% with no help and no errors',
  'records.cat.openingQuizDesc':
    'Best score out of 10 questions, by difficulty level',
  'records.subtitle': 'Your best scores already saved on this device',
  'records.best60': 'Best score / 60 s',
  'records.bestOutOfTen': 'Best score / 10',
  'records.resetTactics': 'Reset tactics records',
  'records.emptyTactics':
    'No records yet — solve puzzles to save some.',
  'records.emptyOpeningQuiz':
    'No records yet — play Which opening? to save some.',
  'records.blindResetBody':
    'This will reset the Listen then reconstruct and Watch then recite records.',
  'records.tacticsResetBody':
    'This will clear all saved best streaks.',
  'records.openingQuizResetBody':
    'This will reset Which opening? best scores for every level.',
  'records.sessionResetTitle': 'Reset this record?',
  'records.sessionResetBody':
    'This will reset the best 60-second score for {{label}}.',
  'records.blindHint':
    'Best full-move count at 100%, with no hints or mistakes.',
  'records.openingQuizHint': 'Best score out of 10 questions, by level.',
  'records.puzzleSubtitle': 'Best streaks by difficulty band',
  'records.visionSubtitle': 'Best 60-second scores — Board vision',
  'records.visionResetTitle': 'Reset all records?',
  'records.visionResetBody':
    'This will reset the 60-second records. Older delay-based (legacy) scores stay stored separately.',
  'records.legacyNote':
    'Older delay-based records are still present in storage (legacy).',
  'openings.emptyTitle': 'You don’t have a repertoire yet',
  'openings.emptyBody':
    'Create a folder first, then import a PGN opening to practice.',
  'openings.emptyLead':
    'Start by creating an openings folder. You can import a PGN file into it afterward.',
  'openings.emptySources':
    'PGNs come from your chess software, a game database, a repertoire you prepared, or a service that exports to PGN.',
  'openings.emptyPurpose':
    'AnyChess will use the variations in your file so you can replay and memorize them.',
  'openings.createFolder': 'Create a folder',
  'openings.pickFolderTitle': 'Choose an openings folder',
  'openings.pickFolderHint':
    'Every PGN must go into an existing folder. Create one if needed — no automatic “Unclassified” folder is created.',
  'openings.pickFolderEmpty':
    'No folders yet. Create a folder before importing.',
  'openings.renameDisplayName': 'Rename',
  'openings.renameDisplayPlaceholder': 'Display name in AnyChess',
  'openings.moveToFolder': 'Move',
  'openings.addToOpeningsFolder': 'Add to an openings folder',
  'openings.addToOpeningsDone': 'Game added to repertoire “{{name}}”.',
  'openings.addToOpeningsFail': 'Unable to add the game to the repertoire.',
  'openings.noPgnInGame': 'No PGN available for this game.',
  'openings.importNeedsFolder':
    'Choose or create a folder before importing a PGN.',
  'openings.linesCount': '{{count}} line(s)',
  'openings.sectionWhite': 'WHITE REPERTOIRE',
  'openings.sectionBlack': 'BLACK REPERTOIRE',
  'openings.sectionUnassigned': 'TO SORT',
  'openings.sectionUnassignedHint':
    'Folders without a side (data kept). Choose White or Black to include them in Review.',
  'openings.newRepertoire': 'New repertoire',
  'openings.renameRepertoire': 'Rename repertoire',
  'openings.create': 'Create',
  'openings.edit': 'Edit',
  'openings.namePlaceholder': 'e.g. Accelerated Dragon',
  'openings.renamePlaceholder': 'New name',
  'openings.delete': 'Delete',
  'openings.remove': 'Remove',
  'openings.removeFileTitle': 'Remove file',
  'openings.removeFileBody':
    'Remove “{{name}}” from this repertoire? The folder itself will be kept.',
  'openings.folderHint':
    'Multiple PGNs in this folder are merged into one repertoire tree (transpositions recognized, duplicates avoided).',
  'openings.playVsDesc':
    'The opponent follows your imported lines, then Stockfish out of book.',
  'openings.continueLineDesc':
    'Recite a full opening line from the first move, without a board.',
  'openings.emptyPgnBody':
    'Import one or more .pgn files into this folder.',
  'openings.filesCount': '{{count}} PGN file(s)',
  'openings.importSideRequired':
    'Choose which side you train this repertoire from.',
  'openings.fileReadError': 'Unable to read the file.',
  'openings.preparing': 'Preparing…',
  'openings.preparingGame': 'Preparing the game…',
  'openings.loadingRepertoire': 'Loading repertoire…',
  'openings.repertoireThinking': 'Repertoire…',
  'openings.followsRepertoire': 'The opponent follows your repertoire',
  'openings.exportBody':
    'Includes moves, result, your color, and the repertoire.',
  'openings.exportBodyWithTheory':
    'Includes moves, result, your color, the repertoire, and the theory-exit comment.',
  'openings.status': 'Status',
  'openings.correctMoves': 'Correct moves: {{count}}',
  'openings.failed': 'Wrong — retry or reveal the answer',
  'openings.fromStart': 'Recite the line from the start{{side}}.',
  'openings.replaySameLine': 'Replay the same line',
  'openings.newLine': 'New line',
  'openings.voiceSpeedRange': 'Voice speed (1–10)',
  'openings.slow': 'Slow',
  'openings.fast': 'Fast',
  'openings.filename': 'File name',
  'openings.pgnContent': 'PGN content',
  'openings.pickFile': 'Choose a file…',
  'openings.importedSummary':
    'Imported: {{games}} game(s), {{positions}} position(s)',
  'openings.noValidPositions': 'No valid positions imported',
  'openings.analyzing': 'Analyzing…',
  'openings.disabled': '(disabled)',
  'openings.importedOn': 'Imported on {{date}}',
  'openings.gamesCount': '{{count}} game(s)',
  'openings.positionsCount': '{{count}} position(s)',
  'openings.errorsCount': '{{count}} error(s)',
  'openings.importPartial': 'Partial import',
  'openings.importSuccess': 'Import successful',
  'openings.importFailed': 'Import failed',
  'openings.gamesChapters': 'Games / chapters: {{count}}',
  'openings.positionsParsed': 'Positions parsed: {{count}}',
  'openings.branches': 'Branches: {{count}}',
  'openings.importPartialDetail':
    'Partial import — some lines rejected',
  'openings.errorsLabel': 'Errors ({{count}})',
  'openings.warningsLabel': 'Warnings ({{count}})',
  'openings.movePlaceholder': 'e.g. e4, Nf3, O-O…',
  'openings.folderIdMissing': 'Folder missing.',
  'openings.folderSheet': 'Pedagogical sheet',
  'openings.folderSheetCreate': 'Create sheet',
  'openings.folderSheetEdit': 'Edit sheet',
  'openings.folderSheetView': 'View sheet',
  'openings.folderSheetEmpty': 'No sheet for this folder.',
  'openings.folderSheetEmptyHint':
    'Write freely, import text, or extract PGN comments. No AI.',
  'openings.folderSheetSectionPresentation': 'General overview',
  'openings.folderSheetSectionObjectives': 'Opening goals',
  'openings.folderSheetSectionPawnStructures': 'Typical pawn structures',
  'openings.folderSheetSectionPiecePlacement': 'Ideal piece placement',
  'openings.folderSheetSectionPawnBreaks': 'Important pawn breaks',
  'openings.folderSheetSectionTactical': 'Tactical themes',
  'openings.folderSheetSectionTraps': 'Common mistakes and traps',
  'openings.folderSheetSectionEndgames': 'Typical endgames',
  'openings.folderSheetSectionKeyPositions': 'Key positions',
  'openings.folderSheetSectionModelGames': 'Model games and references',
  'openings.folderSheetSectionFreeNotes': 'Free notes and sources',
  'openings.folderSheetDelete': 'Delete sheet',
  'openings.folderSheetCompactCreate': 'Create a pedagogical sheet',
  'openings.folderSheetCompactOpen': 'Open pedagogical sheet',
  'openings.folderSheetAddReference': 'Add a reference',
  'openings.folderSheetRefUrl': 'External link',
  'openings.folderSheetRefCitation': 'Text citation',
  'openings.folderSheetRefGame': 'Game / PGN',
  'openings.folderSheetOrientationWhite': 'White orientation',
  'openings.folderSheetOrientationBlack': 'Black orientation',
  'openings.folderSheetMarkdownHint': 'Paragraphs, lists (- ), headings (# ) and **emphasis**.',
  'openings.duplicateFolder': 'Duplicate folder',
  'openings.duplicateFolderBody': 'Copies the folder, subfolders, PGNs and pedagogical sheet.',
  'openings.deleteFolderSubtree': 'Delete all contents',
  'openings.deleteFolderSubtreeBody': 'Permanently deletes “{{name}}”, its subfolders, PGN files and sheets.',
  'openings.folderSheetAddFromStudy': 'Add to folder sheet',
  'openings.folderSheetAddedFromStudy': 'Position added to the pedagogical sheet.',
  'openings.folderSheetPickGame': 'Choose a model game',
  'openings.folderSheetNoGames': 'No games in the library.',
  'openings.folderSheetRenameSection': 'Rename section',
  'openings.folderSheetStudyGameUnsupported': 'The openings reader only opens the first game in the file. The FEN position remains on the sheet.',
  'openings.folderSheetFlipOrientation': 'Flip orientation',
  'openings.folderSheetUnfiledBlocked': 'Pick a repertoire folder (not Unfiled) to add a position.',
  'openings.folderSheetDuplicateSkipped': 'This position is already on the sheet.',
  'openings.folderSheetOpen': 'Open sheet',
  'openings.addToReview': 'Add to review',
  'openings.learnAnotherLine': 'Learn another line',
  'openings.returnToFolder': 'Back to folder',
  'openings.activatedInReview': 'Activated in review',
  'openings.activateInReview': 'Activate for review',
  'openings.deactivateFromReview': 'Remove from review',
  'openings.noActivatedLines': 'No lines activated for review',
  'openings.noActivatedLinesBody': 'Voluntarily activate lines to feed automatic review. You can still browse the repertoire and learn manually.',
  'openings.discoverRepertoire': 'Browse repertoire',
  'openings.learningProgressTitle': 'My learning',
  'openings.linesActivatedCount': '{{activated}} activated in review',
  'openings.partitionToDiscover': 'To discover',
  'openings.partitionInLearning': 'In learning',
  'openings.partitionKnownInactive': 'Known, not activated',
  'openings.partitionActivatedReview': 'Activated in review',
  'openings.filterAllLines': 'All',
  'openings.filterToDiscover': 'To discover',
  'openings.filterInLearning': 'In learning',
  'openings.filterKnown': 'Known',
  'openings.filterActivated': 'Activated',
  'openings.filterNotActivated': 'Not activated',
  'openings.continueLearning': 'Continue my learning',
  'openings.manageActivations': 'Manage activations',
  'openings.activateLinesConfirm': '{{count}} new line(s) will be activated.',
  'openings.folderSheetSectionGeneral': 'General idea',
  'openings.folderSheetSectionWhite': 'White plans',
  'openings.folderSheetSectionBlack': 'Black plans',
  'openings.folderSheetSectionVigilance': 'Watch points',
  'openings.folderSheetSectionModels': 'Model positions',
  'openings.folderSheetSectionCustom': 'Free section',
  'openings.folderSheetAddSection': 'Add section',
  'openings.folderSheetAddBlock': 'Add paragraph',
  'openings.folderSheetEditBlock': 'Edit paragraph',
  'openings.folderSheetDeleteBlock': 'Delete paragraph',
  'openings.folderSheetDeleteSection': 'Delete section',
  'openings.folderSheetImportText': 'Paste text',
  'openings.folderSheetImportFile': 'Import text file',
  'openings.folderSheetExtractPgn': 'Extract PGN comments',
  'openings.folderSheetPasteHint':
    'Paste text to import. Blank-line paragraphs become blocks.',
  'openings.folderSheetPreview': 'Preview',
  'openings.folderSheetSelectAll': 'Select all',
  'openings.folderSheetSelectNone': 'Select none',
  'openings.folderSheetAddSelected': 'Add selection',
  'openings.folderSheetDedupeSkipped': '{{count}} duplicate(s) skipped',
  'openings.folderSheetAddedCount': '{{count}} block(s) added',
  'openings.folderSheetReorderUp': 'Move up',
  'openings.folderSheetReorderDown': 'Move down',
  'openings.folderSheetExport': 'Export sheet',
  'openings.folderSheetExportJson': 'Export JSON (backup)',
  'openings.folderSheetOpenStudy': 'Open variation',
  'openings.folderSheetModelFen': 'Position FEN',
  'openings.folderSheetModelFenHint': 'Paste a custom FEN (no automatic generation).',
  'openings.folderSheetModelNote': 'Note (optional)',
  'openings.folderSheetAddModel': 'Add position',
  'openings.folderSheetInvalidFen': 'Invalid FEN.',
  'openings.folderSheetSourceManual': 'Manual entry',
  'openings.folderSheetSourceText': 'Text import',
  'openings.folderSheetSourceFile': 'Text file',
  'openings.folderSheetSourcePgn': 'PGN comment',
  'openings.folderSheetLinkBroken': 'PGN source unavailable (file changed or deleted).',
  'openings.folderSheetSectionMissing': 'Section not found.',
  'openings.folderSheetBlockMissing': 'Paragraph not found.',
  'openings.folderSheetFolderMismatch': 'Sheet does not match this folder.',
  'openings.folderSheetCustomTitle': 'Section title',
  'openings.folderSheetSave': 'Save',
  'openings.folderSheetCancel': 'Cancel',
  'openings.folderSheetNoPgnComments': 'No PGN comments in this folder.',
  'openings.folderSheetTargetSection': 'Target section',
  'openings.repertoireNotFound': 'Repertoire not found.',
  'openings.noSideAssigned':
    '“{{name}}” has no side saved. Open the repertoire and set White or Black.',
  'openings.noPlayablePositions':
    '“{{name}}” contains no playable positions.',
  'openings.noWhiteToReview': 'No White repertoires to review.',
  'openings.noBlackToReview': 'No Black repertoires to review.',
  'openings.noToReview': 'No repertoires to review.',
  'openings.mixedPickFailed':
    'Unable to pick a line from the mixed selection.',
  'openings.startFailed': 'Unable to start.',
  'openings.ambiguousRetry':
    'Ambiguous — rephrase the move (not counted as an error).',
  'openings.unrecognizedRetry':
    'Not recognized — try again (not counted as an error).',
  'openings.notPlayable': 'Illegal here — try again.',
  'openings.okMove': 'OK: {{san}}',
  'openings.opening': 'Opening',
  'openings.playEmpty':
    'This repertoire has no playable positions. Import a PGN first.',
  'openings.yourMove': 'Your move: {{move}}',
  'openings.expectedOnLine': 'Expected move on this line:',
  'openings.proposedContinuation': 'Suggested continuation:',
  'openings.none': '(none)',
  'openings.endOfLine': '(end of line)',
  'openings.incorrectSpeak': 'Incorrect. Your move: {{move}}. Retry or reveal the answer.',
  'openings.continueSpeak': 'Recite the line{{side}}.',
  'openings.continueFromStartSpeak': 'Recite the line from the start{{side}}.',
  'openings.reciteWrongRetry':
    'Incorrect: {{move}}. That is not the book move. Retry or reveal the answer.',
  'openings.reciteRevealAnswer': 'Reveal the answer',
  'openings.reciteRevealBoard': 'Reveal the board',
  'openings.reciteHideBoard': 'Hide the board',
  'openings.reciteBoardHiddenHint':
    'The board stays hidden. Reveal it to review the line.',
  'openings.reciteBoardReviewHint':
    'Review only — no effect on stats or mastery.',
  'openings.recitePrevPly': 'Previous move',
  'openings.reciteNextPly': 'Next move',
  'openings.reciteErrorAtPly': 'Played {{played}} — expected {{expected}}',
  'openings.reciteExpectedAtPly': 'Expected move: {{expected}}',
  'openings.reciteRevealedMove': 'Answer revealed: {{move}}',
  'openings.reciteLastOpponent': 'Last opponent move: {{move}}',
  'openings.reciteProgress': 'Progress: {{done}} / {{total}}',
  'openings.reciteExpectedMoveNumber': 'Expected move #{{number}}',
  'openings.reciteHistory': 'Line history',
  'openings.reciteYourTurn': 'Your turn',
  'openings.reciteExpectedMoves': 'Expected moves: {{count}}',
  'openings.reciteFirstTryCorrect': 'Correct on first try: {{count}}',
  'openings.reciteTotalErrors': 'Errors: {{count}}',
  'openings.reciteRevealed': 'Answers revealed: {{count}}',
  'openings.reciteFirstTryRate': 'First-try success rate: {{percent}}%',
  'openings.reciteElapsed': 'Time: {{time}}',
  'openings.reciteNoUserMoves': 'No user moves on this line.',
  'openings.reciteQuit': 'Quit',
  'blind.hubLead':
    'Train your memory by remembering move sequences by ear or by eye.',
  'blind.record': 'Record: {{count}} full moves',
  'blind.recordZero': 'Record: 0',
  'blind.perspective': 'PERSPECTIVE',
  'blind.perspectiveHint':
    'White always moves first. 1 full move = 1 White move + 1 Black move.',
  'blind.fullMovesEq':
    '{{full}} full moves = {{half}} half-moves{{max}}',
  'blind.maximum': ' (maximum)',
  'blind.speedLabel': 'Speed ({{min}}–{{max}})',
  'blind.slow': 'Slow',
  'blind.fast': 'Fast',
  'blind.speedSlowHint': 'Slow — more time between moves',
  'blind.speedFastHint': 'Fast — tight pacing',
  'blind.speedDefaultHint': 'Speed {{speed}} (default {{default}})',
  'blind.oralDictation': ' · spoken dictation',
  'blind.visualObservation': ' · visual observation',
  'blind.moveProgress': 'Move {{current}} / {{total}}',
  'blind.dictation': 'Dictation',
  'blind.dictationListen':
    'Listen to the {{total}} half-moves. No notation shown.',
  'blind.dictationInProgress': 'Dictation in progress',
  'blind.dictationDone': 'Dictation finished',
  'blind.dictationTtsFailed':
    'Speech synthesis failed. Try again — the keyboard stays available elsewhere.',
  'blind.dictationTtsRetry': 'Retry voice',
  'blind.yourTurn': 'Your turn',
  'blind.replaySequence': 'Replay the sequence',
  'blind.startReconstruction': 'Start reconstruction',
  'blind.observation': 'Observation',
  'blind.observationHint': 'Watch the sequence — no spoken announcements.',
  'blind.observationProgress':
    'Observation · Move {{current}} / {{total}}',
  'blind.sequenceDone': 'Sequence finished',
  'blind.yourTurnRecite': 'Your turn to recite',
  'blind.goToRecitation': 'Go to recitation',
  'blind.result': 'Result',
  'blind.withoutHelp': 'No help',
  'blind.withError': 'With mistakes',
  'blind.succeeded': '{{done}} / {{total}} succeeded',
  'blind.newRecord': 'New record: {{count}} full moves',
  'blind.recordLine': 'Record: {{count}} full moves',
  'blind.recordIneligible': 'Record not eligible for this attempt',
  'blind.replaying': 'Replay {{current}} / {{total}}',
  'blind.finalPosition': 'Final position',
  'blind.detail': 'Details',
  'blind.correctFirstTry': 'Correct on first try',
  'blind.wrongPiece': 'Wrong piece',
  'blind.wrongDestination': 'Wrong destination',
  'blind.wrongOrder': 'Wrong order',
  'blind.helpsUsed': 'Hints used',
  'blind.wrongMove': 'Wrong moves',
  'blind.recognitionFailures': 'Recognition failures (not counted)',
  'blind.retrySame': 'Retry the same sequence',
  'blind.reviewSequence': 'Review the sequence',
  'blind.newSequence': 'New sequence',
  'blind.exercisesMenu': 'Exercise menu',
  'blind.movePlaceholder': 'e.g. e4, Nf3, O-O…',
  'puzzle.hubLead':
    'Solve problems, train your endgames and learn to defend a position.',
  'puzzle.mode': 'Mode',
  'puzzle.visual': 'Visual',
  'puzzle.blind': 'Blindfold',
  'puzzle.difficulty': 'Difficulty',
  'puzzle.visualCardTitle': 'Visual problems',
  'puzzle.visualCardDesc': 'Find the solution directly on the board.',
  'puzzle.blindCardTitle': 'Blindfold problems',
  'puzzle.blindCardDesc': 'Find the solution without seeing the full position.',
  'puzzle.difficultyDefaultHint':
    'You can change the default difficulty in Settings.',
  'settings.problemDifficulty': 'PROBLEM DIFFICULTY',
  'settings.visualProblemDifficulty': 'Visual problem difficulty',
  'settings.blindProblemDifficulty': 'Blind problem difficulty',
  'settings.engineStrength': 'ENGINE STRENGTH',
  'settings.stockfishStrength': 'Stockfish opponent level',
  'settings.stockfishStrengthHint':
    'Used in Classic play and when you leave the openings repertoire.',
  'settings.syncWifiOnly': 'Sync on Wi-Fi only',
  'settings.translation': 'Translation',
  'settings.translateExistingPgn':
    'Translate comments in previously imported PGNs',
  'settings.translateImportedPgn': 'Translate comments when importing PGNs',
  'settings.translationNone': 'No comments to translate.',
  'settings.translationProgress':
    'Translation in progress: {{done}} / {{total}} comments.',
  'settings.translationProgressHint':
    '{{done}} comments already translated out of {{total}} English comments to process (variations included). Pending or failed comments are not counted as translated.',
  'settings.translationPaused': 'Translation paused',
  'settings.translationComplete': 'Translation complete',
  'settings.translationRetry': 'Retry',
  'settings.translationDiagTitle': 'Translation diagnostic (copy this)',
  'settings.translationDiagCopy': 'Copy diagnostic',
  'settings.translationDiagCopied': 'Diagnostic copied',
  'settings.technicalDiagnostic': 'Technical diagnostic',
  'settings.translationTimeout':
    'The translation request timed out.',
  'settings.translationRateLimited':
    'The service is temporarily rate-limiting requests. Already translated comments are kept. Try again shortly.',
  'settings.translationCounts':
    '{{done}} translated · {{pending}} pending · {{failed}} failed',
  'puzzle.randomAll': 'Random / All',
  'puzzle.pieceCount': 'Number of pieces',
  'puzzle.startBlind': 'Start blindfold',
  'puzzle.startVisual': 'Start visual',
  'puzzle.chooseMode': 'Choose a mode',
  'puzzle.noMatch':
    'No puzzle matches these filters. Widen the rating range and try again.',
  'puzzle.noMatchBlind':
    'No puzzle matches these filters. Widen the rating or piece count and try again.',
  'puzzle.meta':
    '{{id}} · rating {{rating}} (Lichess) · {{side}} · Streak: {{streak}}',
  'puzzle.streak': 'Streak: {{count}}',
  'puzzle.whitePieces': 'White pieces',
  'puzzle.blackPieces': 'Black pieces',
  'puzzle.repeat': 'Repeat',
  'puzzle.soundOff': 'Sound off — visual replay only.',
  'puzzle.result': 'Result',
  'puzzle.solutionConsulted': 'Solution consulted',
  'puzzle.wrongMoves': 'Wrong moves',
  'puzzle.recognitionErrors': 'Recognition errors',
  'puzzle.hintsUsed': 'Hints used',
  'puzzle.nextPuzzle': 'Next puzzle',
  'puzzle.retryPuzzle': 'Retry this puzzle',
  'puzzle.replaySolution': 'Replay the solution',
  'puzzle.menu': 'Puzzle menu',
  'puzzle.persistFailed':
    'This result was not saved. Retry saving. Training can continue.',
  'puzzle.retrySave': 'Retry saving',
  'puzzle.movePlaceholder': 'e.g. Nf3, Bxe5, O-O…',
  'puzzle.all': 'All',
  'activity.resumeTitle': 'Activities in progress',
  'activity.resumeCta': 'Resume',
  'activity.discardPartieTitle': 'Leave this game?',
  'activity.discardPartieBody':
    'You will lose your current game. Do you really want to quit?',
  'activity.discardPartieConfirm': 'Quit game',
  'activity.discardProblemeTitle': 'Leave this puzzle?',
  'activity.discardProblemeBody':
    'You will lose your current puzzle. Do you really want to quit?',
  'activity.discardProblemeConfirm': 'Quit puzzle',
  'activity.discardQuizTitle': 'Leave this quiz?',
  'activity.discardQuizBody':
    'You will lose your current quiz. Do you really want to quit?',
  'activity.discardQuizConfirm': 'Quit quiz',
  'activity.discardCoursTitle': 'Leave this lesson?',
  'activity.discardCoursBody':
    'You will lose your current lesson. Do you really want to quit?',
  'activity.discardCoursConfirm': 'Quit lesson',
  'activity.discardExerciceTitle': 'Leave this exercise?',
  'activity.discardExerciceBody':
    'You will lose your current exercise. Do you really want to quit?',
  'activity.discardExerciceConfirm': 'Quit exercise',
  'activity.quitCta': 'Quit',
  'activity.endPartieTitle': 'Leave this game?',
  'activity.endPartieBody': 'The current game can no longer be resumed.',
  'activity.endExerciceTitle': 'Leave this exercise?',
  'activity.endExerciceBody': 'Your current progress will be lost.',
  'activity.endAnalyseTitle': 'Leave this analysis?',
  'activity.endAnalyseBody': 'The current analysis can no longer be resumed.',
  'activity.endQuizTitle': 'Leave this quiz?',
  'activity.endQuizBody': 'Your current progress will be lost.',
  'activity.endTrainingTitle': 'Leave this training?',
  'activity.endTrainingBody': 'Your current progress will be lost.',
  'activity.continueGame': 'Continue',
  'activity.continueExercise': 'Continue the exercise',
  'activity.continueTraining': 'Continue training',
  'activity.abandonTitle': 'Resign this game?',
  'activity.abandonBody': 'The current game can no longer be resumed.',
  'activity.abandonConfirm': 'Resign',
  'activity.backPartieTitle': 'Quit the game?',
  'activity.backExerciceTitle': 'Abandon the exercise?',
  'activity.backExerciceConfirm': 'Abandon',
  'home.tagline': 'Play. Learn. Visualize.',
  'board.gameContinues': 'The game continues normally.',
  'board.show': 'Show board',
  'campPicker.title': 'Choose your side',
  'campPicker.randomSide': 'Random side',
  'campPicker.hint': 'Tap the white or black pieces, or choose a random side.',
  'exercise.referenceCopied': 'Reference copied',
  'exercise.tryAgainAlready': 'Already in endgames to review',
  'exercise.tryAgainAddTitle': 'Add this endgame to endgames to review?',
  'review.bestMove': 'Best move: {{san}}',
  'review.returnToPosition': 'Back to the position',
  'review.finishGameTitle': 'Finish the game?',
  'review.finishGameBody': 'Your exercise result will stay the same.',
  'review.backToResult': 'Back to the result',
  'review.finishGame': 'Finish game',
  'puzzle.bandRandomAll': 'Random / All',
  'profil.eloUnrated': 'Unrated',
  'openings.noPlayableLine': 'No playable line in this repertoire.',
  'vision.answerRecorded': 'Answer recorded',
  'vision.insufficientQuestions': 'Not enough reliable questions.',
  'endgame.drawStalemate': 'Draw by stalemate. Well done!',
  'endgame.drawThreefold': 'Draw by repetition. Well done!',
  'endgame.drawInsufficient': 'Draw by insufficient material. Well done!',
  'endgame.drawFifty': 'Draw under the fifty-move rule. Well done!',
  'endgame.drawDefended': 'Draw — position defended',
  'endgame.drawGeneric': 'Draw achieved. Well done!',
  'endgame.defendedThirty': 'Endgame defended! You held on for 30 moves.',
  'endgame.checkmateWin': 'Checkmate. You won!',
  'endgame.checkmateLoss': 'Checkmate. You lost.',
  'endgame.positionWon': 'Winning position!',
  'endgame.drawAchieved': 'Draw achieved!',
  'endgame.illegalMove': 'Illegal move.',
  'endgame.heldMoves': 'You held on for {{count}} moves',
  'endgame.evalChanged': 'The evaluation changed from {{before}} to {{after}}.',
  'endgame.noReliableAlternative': 'No sufficiently reliable alternative could be confirmed.',
  'endgame.drawAltOne': 'The draw could have been maintained with {{san}}.',
  'endgame.drawAltTwo': 'The draw could have been maintained with {{first}} or {{second}}.',
  'endgame.drawAltThree': 'The draw could have been maintained with {{first}}, {{second}} or {{third}}.',
  'endgame.drawAltThreeMore':
    'Moves that kept the draw include {{first}}, {{second}} and {{third}}. Other moves also kept the balance.',
  'endgame.noMajorMistake':
    'No major mistake. The position gradually deteriorated.',
  'endgame.firstTurn': 'First turning point: {{move}}.{{san}}',
  'endgame.stockfishUnavailable': 'Stockfish is unavailable.',
  'endgame.engineError': 'Engine error.',
  'endgame.moveNotRecognized': 'Move not recognized.',
  'endgame.drawDefendedShort': 'Draw! Endgame defended.',
  'endgame.mateDefended': 'Mate! Endgame defended.',
  'theoretical.lostOnMove': 'The theoretical outcome was lost on move {{count}}.',
  'theoretical.gameOver': 'Game over.',
  'theoretical.drawObtained': 'Draw achieved.',
  'errors.illegalSan': 'Illegal move “{{san}}”.',
  'errors.invalidStartFen': 'Invalid starting FEN.',
  'errors.malformedPgn': 'Malformed PGN.',
  'errors.noGamesFound': 'No games found.',
  'openings.leftRepertoire': 'Left the repertoire with {{move}}',
  'openings.endOfTheory': 'End of the imported theoretical line after {{move}}',
  'position.refPrefix': 'Ref.',
  'quiz.defendsNulleDefendNext': 'Defend the next endgame',
  'pgn.commentOriginal': 'Original',
  'pgn.commentFrench': 'French',
  'pgn.translateComments': 'Translate comments into French',
  'pgn.completeTranslation': 'Complete the translation',
  'pgn.retryTranslation': 'Retry translation',
  'pgn.translateSelection': 'Translate selection',
  'pgn.translateAllExisting': 'Translate all existing PGNs',
  'pgn.translating': 'Translation in progress',
  'pgn.translationPending': 'Pending',
  'pgn.translationPartial': 'Partial translation',
  'pgn.translationUnavailable': 'Translation unavailable',
  'pgn.translationQueued': 'Translation queued',
  'pgn.serviceNotConfigured':
    'Automatic translation is not configured: the DeepL server is unreachable or the server key is missing. Originals stay on screen.',
  'pgn.translationQuota':
    'Monthly DeepL Free quota reached (500,000 characters per month). Already translated comments are kept. The rest stay queued, with the original shown.',
  'pgn.translationQuotaResume': 'The provider says it will resume in {{delay}}.',
  'pgn.translationUsage': 'DeepL usage: {{used}} / {{limit}} characters this month.',
  'pgn.translationFailed':
    'Translation failed. Original comments are kept.',
  'pgn.importNotice': 'English comments will be sent to the translation service to prepare a French version. You can use the import immediately.',
  'pgn.batchProgress': '{{done}} / {{total}} comments',
  'pgn.exportOriginal': 'Export original',
  'pgn.exportFrench': 'Export with French comments',
  'pgn.exportBilingual': 'Export bilingual',
  'pgn.languageUnknown': 'Language unclear — original kept',
  'pgn.cancelBatch': 'Cancel translation',
  'pgn.resumeBatch': 'Resume translation',
  'pgn.offlineQueued': 'Offline — translation will resume when the service is available.',
  'pgn.catchupHint': 'Some imported PGNs do not have a French version of their comments yet.',
  'pgn.alreadyFrench': 'Comments are already in French.',
  'speech.micDenied': 'Microphone denied. You can allow access in Settings.',
  'speech.micUnavailable': 'Speech recognition is not available.',
  'speech.unavailableBrowser':
    'Speech recognition is not available in this browser. Use Chrome/Edge, or enter the move on the keyboard.',
  'speech.micDeniedBrowser': 'Microphone permission denied. Allow the mic in the browser.',
  'speech.micUnavailableDevice': 'Microphone unavailable on this device / browser.',
  'speech.micPermissionFailed': 'Could not request microphone permission.',
  'speech.startFailed': 'Could not start speech recognition.',
  'speech.unsupported': 'Speech recognition is not supported here.',
  'speech.micError': 'Microphone error: {{code}}',
  'speech.nothingRecognized': 'Nothing usable was recognized. Try again.',
  'speech.offlineEngineMissing':
    'This build does not include offline dictation. The keyboard stays available.',
  'speech.offlineEngineFailed':
    'Offline dictation failed. The keyboard stays available.',
  'speech.offlineModelNeeded':
    'Offline dictation needs the {{lang}} model ({{size}}). The keyboard stays available.',
  'speech.offlineModelRepairNeeded':
    'The {{lang}} model is on the device but not ready yet. Use Prepare — no new download. The keyboard stays available.',
  'speech.voskDiagTitle': 'Vosk diagnostic (Dev)',
  'speech.voskDiagRun': 'Run diagnostic',
  'speech.voskDiagCopy': 'Copy report',
  'speech.voskDiagCopied': 'Vosk report copied',
  'speech.voskDiagMissing':
    'The native Vosk module is missing from this build, or too old for diagnostics.',
  'speech.voskDiagBusy': 'Running diagnostic…',
  'speech.voskDiagWipe': 'Delete and reinstall the model',
  'speech.voskDiagWipeDone':
    '{{lang}} model cleared. Other data is untouched. Reinstalling from the APK offline.',
  'speech.voskDiagWipeFailed':
    'Could not clear the model (native module too old). Reinstall the Preview APK.',
  'speech.offlineNoPosition':
    'Dictation needs the current position. The keyboard stays available.',
  'speech.offlineConflict':
    'More than one interpretation is possible. Clarify the move or use the keyboard.',
  'speech.repeatMove': 'I didn’t catch that, repeat your move',
  'speech.dictationLanguage': 'Dictation language',
  'speech.dictationLanguageHint': 'French: “cavalier f3”. English: “knight f3”. Only one language is recognized at a time.',
  'speech.dictationActive': 'Dictation in {{lang}}',
  'speech.offlineDownloadTitle': 'Offline dictation',
  'speech.offlinePrepareTitle': 'Preparing dictation',
  'speech.offlineDownloadBody':
    'The {{lang}} model lets you dictate moves without a network. Download: {{size}}. About {{installed}} once installed. Nothing starts without your agreement.',
  'speech.offlinePrepareBody':
    'Preparing the {{lang}} model included in the app. No Internet connection is required.',
  'speech.offlineRepairBody':
    'The {{lang}} model is already on this device but not ready yet. A local preparation is enough — no new download.',
  'speech.offlineCellularTitle': 'Download using mobile data?',
  'speech.offlineCellularBody':
    '{{lang}} model, {{size}}. This agreement applies only to this download.',
  'speech.offlineWaitWifi': 'Wait for Wi-Fi',
  'speech.offlineWaiting': 'Waiting for Wi-Fi. The {{lang}} model ({{size}}) will resume on its own.',
  'speech.offlineDownload': 'Download',
  'speech.offlineRepair': 'Prepare',
  'speech.offlineCancel': 'Cancel',
  'speech.offlineRetry': 'Try again',
  'speech.offlineProgress': 'Downloading {{progress}} ({{percent}}%)',
  'speech.offlineProgressIndeterminate': 'In progress…',
  'speech.offlineVerifying': 'Checking integrity…',
  'speech.offlineInstalling': 'Installing the model…',
  'speech.offlinePreparing': 'Preparing the dictation engine…',
  'speech.offlineReady': '{{lang}} model ready. Offline dictation is available.',
  'speech.offlineFailedNetwork': 'The download failed. The keyboard stays available.',
  'speech.offlineFailedSpace': 'Not enough space for the model. The keyboard stays available.',
  'speech.offlineFailedIntegrity':
    'The downloaded model cannot be used. The keyboard stays available.',
  'speech.offlineFailedLoad':
    'The model is present but the engine could not load it. Try preparing again. The keyboard stays available.',
  'speech.offlineFailedOffline':
    'Internet is required to download the model. The keyboard stays available.',
  'vision.answerUnrecognized': 'Not recognized — try again (not counted).',
  'errors.folderParentMissing': 'Parent folder not found.',
  'errors.systemFolderDelete': 'This system folder cannot be deleted.',
  'game.exportOrAnalyze': 'Export or analyze…',
  'game.exportNo': 'No',
  'game.exportYes': 'Yes',
  'blind.reciteSequence': 'Recite the sequence aloud, move by move.',
  'puzzle.illegalHere': 'Illegal here ({{detail}}). Not counted as a move error.',
  'activity.openingTraining': 'Repertoire training',
};

const DICTS: Record<AppLanguage, Dict> = { fr, en };

export type MessageParams = Record<string, string | number>;

function applyParams(template: string, params?: MessageParams): string {
  if (!params) return template;
  const replaceToken = (_: string, key: string) => {
    const value = params[key];
    return value == null ? '' : String(value);
  };
  return template
    .replace(/\{\{(\w+)\}\}/g, replaceToken)
    .replace(/\{(\w+)\}/g, replaceToken);
}

export function translate(
  language: AppLanguage,
  key: MessageKey,
  params?: MessageParams,
): string {
  const template = DICTS[language][key] ?? DICTS.fr[key] ?? key;
  return applyParams(template, params);
}

export function speechLocaleForLanguage(language: AppLanguage): string {
  return language === 'en' ? 'en-US' : 'fr-FR';
}

