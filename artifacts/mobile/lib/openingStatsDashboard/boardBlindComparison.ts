/**
 * Discrete « Avec ou sans échiquier » comparison (Play vs Recite first-try).
 * Absolute percentage-point gaps — never relative %.
 */
import {
  filterEventsByPeriod,
  type StatsPeriod,
} from '../openingStats/aggregate.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  computeOpeningStatsRates,
  isEvaluatedMoveOutcome,
  isTechnicalOutcome,
} from '../openingStats/rates.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import {
  BOARD_BLIND_MIN_EVALUATED,
  BOARD_BLIND_MODES,
} from './unifiedModes.ts';

export type BoardBlindSideStats = {
  exerciseMode: 'play' | 'recite-line';
  evaluatedMoves: number;
  firstTryRate: number | null;
  lineCount: number;
};

export type BoardBlindComparison = {
  withBoard: BoardBlindSideStats;
  withoutBoard: BoardBlindSideStats;
  /** Absolute percentage-point gap (withBoard − withoutBoard). null if insufficient. */
  deltaPoints: number | null;
  sufficientSample: boolean;
  usedCommonLines: boolean;
  minEvaluatedRequired: number;
  commonLineCount: number;
};

function rateFromEvents(events: readonly OpeningMoveAttemptEvent[]): {
  evaluatedMoves: number;
  firstTryRate: number | null;
  lineCount: number;
} {
  let evaluated = 0;
  let firstTry = 0;
  let autonomous = 0;
  let assisted = 0;
  let revealed = 0;
  const lines = new Set<string>();
  for (const e of events) {
    if (isTechnicalOutcome(e.outcome)) continue;
    if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
    evaluated += 1;
    lines.add(openingStatsLineKey(e.line.fileId, e.line.pathId));
    if (e.firstTrySuccess) firstTry += 1;
    if (e.autonomousSuccess) autonomous += 1;
    if (e.assisted) assisted += 1;
    if (e.revealed) revealed += 1;
  }
  const rates = computeOpeningStatsRates({
    evaluatedMoves: evaluated,
    firstTryCorrect: firstTry,
    autonomousCorrect: autonomous,
    assistedCorrect: assisted,
    revealedCount: revealed,
  });
  return {
    evaluatedMoves: evaluated,
    firstTryRate: rates.firstTryRate,
    lineCount: lines.size,
  };
}

export function buildBoardBlindComparison(input: {
  events: readonly OpeningMoveAttemptEvent[];
  period: StatsPeriod;
  lineKeySet: ReadonlySet<string>;
  minEvaluated?: number;
}): BoardBlindComparison {
  const minEvaluated = input.minEvaluated ?? BOARD_BLIND_MIN_EVALUATED;
  const periodEvents = filterEventsByPeriod(input.events, input.period).filter((e) =>
    input.lineKeySet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );

  const playAll = periodEvents.filter((e) => e.exerciseMode === BOARD_BLIND_MODES.withBoard);
  const reciteAll = periodEvents.filter(
    (e) => e.exerciseMode === BOARD_BLIND_MODES.withoutBoard,
  );

  const playLines = new Set(
    playAll.map((e) => openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );
  const reciteLines = new Set(
    reciteAll.map((e) => openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );
  const common = [...playLines].filter((k) => reciteLines.has(k));
  const commonSet = new Set(common);

  const playOnCommon = playAll.filter((e) =>
    commonSet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );
  const reciteOnCommon = reciteAll.filter((e) =>
    commonSet.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );

  const playCommonStats = rateFromEvents(playOnCommon);
  const reciteCommonStats = rateFromEvents(reciteOnCommon);
  const useCommon =
    common.length > 0 &&
    playCommonStats.evaluatedMoves >= minEvaluated &&
    reciteCommonStats.evaluatedMoves >= minEvaluated;

  const playStats = useCommon ? playCommonStats : rateFromEvents(playAll);
  const reciteStats = useCommon ? reciteCommonStats : rateFromEvents(reciteAll);

  const sufficientSample =
    playStats.evaluatedMoves >= minEvaluated &&
    reciteStats.evaluatedMoves >= minEvaluated &&
    playStats.firstTryRate != null &&
    reciteStats.firstTryRate != null;

  const deltaPoints = sufficientSample
    ? Math.round((playStats.firstTryRate! - reciteStats.firstTryRate!) * 100)
    : null;

  return {
    withBoard: {
      exerciseMode: 'play',
      evaluatedMoves: playStats.evaluatedMoves,
      firstTryRate: playStats.firstTryRate,
      lineCount: playStats.lineCount,
    },
    withoutBoard: {
      exerciseMode: 'recite-line',
      evaluatedMoves: reciteStats.evaluatedMoves,
      firstTryRate: reciteStats.firstTryRate,
      lineCount: reciteStats.lineCount,
    },
    deltaPoints,
    sufficientSample,
    usedCommonLines: useCommon,
    minEvaluatedRequired: minEvaluated,
    commonLineCount: common.length,
  };
}

/** Dynamic analysis sentence inputs (i18n fills the template). */
export function boardBlindAnalysisKind(
  deltaPoints: number | null,
): 'boardHigher' | 'blindHigher' | 'equal' | 'insufficient' {
  if (deltaPoints == null) return 'insufficient';
  if (deltaPoints === 0) return 'equal';
  if (deltaPoints > 0) return 'boardHigher';
  return 'blindHigher';
}
