/**
 * Discrete « Avec ou sans échiquier » comparison (Play vs Recite first-try).
 * Absolute percentage-point gaps — never relative %.
 *
 * Volumes always reflect observed classified moves. The min-evaluated threshold
 * only gates `deltaPoints` / `sufficientSample` — it never zeroes volumes.
 */
import {
  filterEventsByPeriod,
  type StatsPeriod,
} from '../openingStats/aggregate.ts';
import { boardPresenceForExerciseMode } from '../openingStats/boardPresence.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import {
  computeOpeningStatsRates,
  isEvaluatedMoveOutcome,
  isTechnicalOutcome,
} from '../openingStats/rates.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import { BOARD_BLIND_MIN_EVALUATED } from './unifiedModes.ts';

export type BoardBlindSideStats = {
  exerciseMode: 'play' | 'recite-line';
  evaluatedMoves: number;
  firstTryRate: number | null;
  lineCount: number;
};

export type BoardBlindSampleState =
  | 'empty'
  | 'review-unclassified-only'
  | 'one-sided'
  | 'insufficient'
  | 'comparable';

export type BoardBlindComparison = {
  withBoard: BoardBlindSideStats;
  withoutBoard: BoardBlindSideStats;
  /** Absolute percentage-point gap (withBoard − withoutBoard). null if insufficient. */
  deltaPoints: number | null;
  sufficientSample: boolean;
  usedCommonLines: boolean;
  minEvaluatedRequired: number;
  commonLineCount: number;
  /**
   * Historical sessions tagged `review` (pre modality-fix) cannot be assigned
   * to with/without board without inventing data.
   */
  unclassifiedReviewMoves: number;
  sampleState: BoardBlindSampleState;
};

function rateFromEvents(events: readonly OpeningMoveAttemptEvent[]): {
  evaluatedMoves: number;
  firstTryRate: number | null;
  lineCount: number;
} {
  // One count per presented ply (earliest event) — matches pedagogy first-try.
  const ordered = [...events].sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    if (a.atMs !== b.atMs) return a.atMs - b.atMs;
    return a.id.localeCompare(b.id);
  });
  let evaluated = 0;
  let firstTry = 0;
  let autonomous = 0;
  let assisted = 0;
  let revealed = 0;
  const lines = new Set<string>();
  const seenPly = new Set<string>();
  for (const e of ordered) {
    if (isTechnicalOutcome(e.outcome)) continue;
    if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
    const plyKey = `${e.sessionId}:${e.line.fileId}:${e.line.pathId}:${e.plyIndex}`;
    if (seenPly.has(plyKey)) continue;
    seenPly.add(plyKey);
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

function resolveSampleState(input: {
  withMoves: number;
  withoutMoves: number;
  unclassified: number;
  sufficientSample: boolean;
}): BoardBlindSampleState {
  if (input.withMoves === 0 && input.withoutMoves === 0) {
    return input.unclassified > 0 ? 'review-unclassified-only' : 'empty';
  }
  if (input.withMoves === 0 || input.withoutMoves === 0) return 'one-sided';
  if (!input.sufficientSample) return 'insufficient';
  return 'comparable';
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

  let unclassifiedReviewMoves = 0;
  const unclassifiedPly = new Set<string>();
  const playAll: OpeningMoveAttemptEvent[] = [];
  const reciteAll: OpeningMoveAttemptEvent[] = [];
  for (const e of periodEvents) {
    if (isTechnicalOutcome(e.outcome)) continue;
    if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
    const presence = boardPresenceForExerciseMode(e.exerciseMode);
    if (presence === 'with-board') playAll.push(e);
    else if (presence === 'without-board') reciteAll.push(e);
    else if (e.exerciseMode === 'review') {
      const plyKey = `${e.sessionId}:${e.line.fileId}:${e.line.pathId}:${e.plyIndex}`;
      if (unclassifiedPly.has(plyKey)) continue;
      unclassifiedPly.add(plyKey);
      unclassifiedReviewMoves += 1;
    }
  }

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

  // Threshold gates comparison only — volumes always use the full classified set
  // when common-line gating is not active.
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
    unclassifiedReviewMoves,
    sampleState: resolveSampleState({
      withMoves: playStats.evaluatedMoves,
      withoutMoves: reciteStats.evaluatedMoves,
      unclassified: unclassifiedReviewMoves,
      sufficientSample,
    }),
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
