/**
 * Per-line progress model for the individual stats screen.
 * Pure projection over existing ledger + adaptive mastery — no second algorithm.
 */
import {
  masteryLookupFromState,
  type OpeningMasteryLookup,
} from '../openingRevision/aggregates.ts';
import type { OpeningAdaptiveMasteryState } from '../openingRevision/types.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { adaptiveStateKey } from '../openingRevision/reconstruct.ts';
import { buildOpeningLineDetail, type OpeningLineDetail } from './lineDetail.ts';
import type { DashboardLineRef } from './scope.ts';
import { filterEventsByPeriod, filterSessionsByPeriod, type StatsPeriod } from '../openingStats/aggregate.ts';
import { buildPedagogyPerformance, type PedagogyPerformanceSnapshot } from '../openingPedagogy/performanceRates.ts';
import { UNIFIED_MASTERY_MODES, UNIFIED_RATE_MODES } from './unifiedModes.ts';
import type { OpeningSessionHistoryRow } from './history.ts';
import {
  buildLineValidationProgress,
  buildModalityPerformance,
  buildVisualExerciseHistory,
  derivePedagogicalStates,
  type LineValidationProgress,
  type ModalityPerformanceComparison,
  type PedagogicalLineState,
  type VisualExerciseHistory,
} from '../openingPedagogy/index.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';

export type OpeningLineProgressTone = 'none' | 'first' | 'up' | 'down' | 'flat' | 'trend';

export type OpeningLineProgressModel = OpeningLineDetail & {
  /** Single displayed SRS adaptive lookup (planning — not pedagogical acquisition). */
  mastery: OpeningMasteryLookup | null;
  /** Pedagogical exclusive state for this line (acquisition SoT). */
  pedagogy: PedagogicalLineState | null;
  validation: LineValidationProgress | null;
  visualHistory: VisualExerciseHistory;
  performance: PedagogyPerformanceSnapshot;
  modalityPerformance: ModalityPerformanceComparison;
  firstTryRate: number | null;
  autonomousRate: number | null;
  completedSessions: number;
  /** Total wrong-legal across modes (never presented as a fake %). */
  totalErrors: number;
  /** Mean wrong-legal per completed session; null when no completed session. */
  avgErrorsPerSession: number | null;
  lastFirstTryRate: number | null;
  bestFirstTryRate: number | null;
  lastTrainedAtIso: string | null;
  progressTone: OpeningLineProgressTone;
  /** Points delta between last two comparable sessions (percentage points). */
  progressDeltaPoints: number | null;
  lineLength: number;
};

/**
 * Same formula as dashboard first-try: correct first tries / presented (or
 * resolved) user plies. Never inflate with unused expectedUserMoves.
 */
function sessionFirstTryRate(row: OpeningSessionHistoryRow): number | null {
  if (row.status !== 'completed') return null;
  const denom =
    row.presentedUserMoves > 0
      ? row.presentedUserMoves
      : row.resolvedUserMoves > 0
        ? row.resolvedUserMoves
        : 0;
  if (denom <= 0) return null;
  return Math.round((100 * Math.min(row.firstTryCorrect, denom)) / denom);
}

function pickUnifiedMastery(
  states: Map<string, OpeningAdaptiveMasteryState>,
  line: DashboardLineRef,
): OpeningMasteryLookup | null {
  const rows: OpeningAdaptiveMasteryState[] = [];
  for (const mode of UNIFIED_MASTERY_MODES) {
    const key = adaptiveStateKey(line.fileId, line.pathId, mode, line.contentRevision);
    const state = states.get(key);
    if (state) rows.push(state);
  }
  if (rows.length === 0) return null;
  const rank = (s: OpeningAdaptiveMasteryState) => {
    if (s.status === 'due') return 0;
    if (s.status === 'fragile') return 1;
    if (s.status === 'learning') return 2;
    if (s.status === 'mastered') return 3;
    return 4;
  };
  const best = [...rows].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (a.scorePercent ?? 101) - (b.scorePercent ?? 101);
  })[0]!;
  return masteryLookupFromState(best);
}

export function buildOpeningLineProgressModel(input: {
  line: DashboardLineRef;
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  /** Prefer `{ kind: 'all' }` so a first session is never hidden by period. */
  period?: StatsPeriod;
}): OpeningLineProgressModel {
  const period = input.period ?? { kind: 'all' as const };
  const detail = buildOpeningLineDetail({
    line: input.line,
    sessions: input.sessions,
    events: input.events,
    masteryStates: input.masteryStates,
    period,
    modes: [...UNIFIED_RATE_MODES],
  });

  let firstTry = 0;
  let autonomous = 0;
  let evaluated = 0;
  let completedSessions = 0;
  for (const s of detail.statsByMode) {
    firstTry += s.firstTryCorrect;
    autonomous += s.autonomousCorrect;
    evaluated += s.movesWorked;
    completedSessions += s.completedSessions;
  }

  // Session-level error totals (distinct from event/ply fragility in weakPlies).
  // Prefer session.wrongLegal so incomplete historical event lots still surface counts.
  const modeSet = new Set<string>(UNIFIED_RATE_MODES);
  let totalErrors = 0;
  let completedForErrors = 0;
  for (const s of input.sessions) {
    if (!modeSet.has(s.exerciseMode) || s.status !== 'completed') continue;
    const touchesLine = s.lineIds.some((pid, i) => {
      const fid = s.fileIds[i] ?? s.fileIds[0];
      return fid === input.line.fileId && pid === input.line.pathId;
    });
    if (!touchesLine) continue;
    totalErrors += s.wrongLegal;
    completedForErrors += 1;
  }
  const avgErrorsPerSession =
    completedForErrors > 0 ? totalErrors / completedForErrors : null;

  const completedRows = detail.recentSessions.filter((r) => r.status === 'completed');
  const rates = completedRows
    .map(sessionFirstTryRate)
    .filter((r): r is number => r != null);
  const lastFirstTryRate = rates[0] ?? null;
  const bestFirstTryRate = rates.length ? Math.max(...rates) : null;

  let lastTrainedAtIso: string | null = null;
  for (const s of detail.statsByMode) {
    if (!lastTrainedAtIso || (s.lastTrainedAtIso && s.lastTrainedAtIso > lastTrainedAtIso)) {
      lastTrainedAtIso = s.lastTrainedAtIso;
    }
  }

  let progressTone: OpeningLineProgressTone = 'none';
  let progressDeltaPoints: number | null = null;
  if (completedRows.length === 0 && evaluated === 0) {
    progressTone = 'none';
  } else if (rates.length === 1) {
    progressTone = 'first';
  } else if (rates.length === 2) {
    progressDeltaPoints = rates[0]! - rates[1]!;
    progressTone =
      progressDeltaPoints > 0 ? 'up' : progressDeltaPoints < 0 ? 'down' : 'flat';
  } else if (rates.length >= 3) {
    progressTone = 'trend';
    progressDeltaPoints = rates[0]! - rates[rates.length - 1]!;
  } else if (evaluated > 0) {
    progressTone = 'first';
  }

  const pedagogyMap = derivePedagogicalStates({
    sessions: input.sessions,
    events: input.events,
    lines: [
      {
        fileId: input.line.fileId,
        pathId: input.line.pathId,
        contentRevision: input.line.contentRevision,
      },
    ],
  });
  const lineKey = openingStatsLineKey(input.line.fileId, input.line.pathId);
  const pedagogy = pedagogyMap.get(lineKey) ?? null;
  const mastery = pickUnifiedMastery(input.masteryStates, input.line);
  const validation = buildLineValidationProgress({
    pedagogy,
    nextSrsDueAtIso: mastery?.nextDueAtIso ?? null,
  });

  const lineSessions = input.sessions.filter((s) =>
    s.lineIds.some((pid, i) => {
      const fid = s.fileIds[i] ?? s.fileIds[0];
      return fid === input.line.fileId && pid === input.line.pathId;
    }),
  );
  const lineEvents = input.events.filter(
    (e) => e.line.fileId === input.line.fileId && e.line.pathId === input.line.pathId,
  );
  const visualHistory = buildVisualExerciseHistory({
    sessions: lineSessions,
    events: lineEvents,
    lineMeta: new Map([
      [
        lineKey,
        {
          displayName: input.line.displayName,
          folderName: input.line.folderName,
          side: input.line.side,
        },
      ],
    ]),
    lineKeySet: new Set([lineKey]),
    limit: 10,
  });
  const modalityPerformance = buildModalityPerformance({
    sessions: lineSessions,
    events: lineEvents,
  });

  return {
    ...detail,
    mastery,
    pedagogy,
    validation,
    visualHistory,
    performance: buildPedagogyPerformance({
      sessions: filterSessionsByPeriod(lineSessions, period),
      events: filterEventsByPeriod(lineEvents, period),
      modes: UNIFIED_RATE_MODES,
      lineKeySet: new Set([lineKey]),
    }),
    modalityPerformance,
    firstTryRate: evaluated > 0 ? firstTry / evaluated : null,
    autonomousRate: evaluated > 0 ? autonomous / evaluated : null,
    completedSessions,
    totalErrors,
    avgErrorsPerSession,
    lastFirstTryRate,
    bestFirstTryRate,
    lastTrainedAtIso,
    progressTone,
    progressDeltaPoints,
    lineLength: input.line.pathSans.length,
  };
}
