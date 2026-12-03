/**
 * Per-opening rows for the stats list (PR07).
 * Never-evaluated lines keep scorePercent null (not 0%).
 */
import { aggregateLineModeStats, type StatsPeriod } from '../openingStats/aggregate.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import type { OpeningAdaptiveMasteryState, OpeningMasteryStatus } from '../openingRevision/types.ts';
import { adaptiveStateKey } from '../openingRevision/reconstruct.ts';
import type { PedagogicalStateId } from '../openingPedagogy/types.ts';
import type { DashboardLineRef } from './scope.ts';

export type OpeningStatsLineSort =
  | 'name'
  | 'mastery-asc'
  | 'mastery-desc'
  | 'errors'
  | 'last-trained'
  | 'next-due'
  | 'sessions';

export type OpeningStatsLineRow = {
  fileId: string;
  pathId: string;
  folderId: string;
  folderName: string;
  displayName: string;
  side: DashboardLineRef['side'];
  contentRevision: number;
  scorePercent: number | null;
  status: OpeningMasteryStatus;
  /** Pedagogical exclusive state (acquisition SoT). */
  pedagogicalState: PedagogicalStateId;
  /** SRS due is orthogonal to pedagogicalState. */
  due: boolean;
  nextDueAtIso: string | null;
  lastTrainedAtIso: string | null;
  completedSessions: number;
  firstTryRate: number | null;
  autonomousRate: number | null;
  wrongLegal: number;
  revealedCount: number;
  hintsUsed: number;
  evaluatedMoves: number;
  /** Mode used for the displayed mastery cell. */
  masteryMode: OpeningExerciseModeId;
};

function pickMastery(
  states: Map<string, OpeningAdaptiveMasteryState>,
  line: DashboardLineRef,
  modes: readonly OpeningExerciseModeId[],
): OpeningAdaptiveMasteryState | null {
  const rows: OpeningAdaptiveMasteryState[] = [];
  for (const mode of modes) {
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
  return [...rows].sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return (a.scorePercent ?? 101) - (b.scorePercent ?? 101);
  })[0]!;
}

export function buildOpeningStatsLineRows(input: {
  lines: readonly DashboardLineRef[];
  sessions: readonly OpeningTrainingSession[];
  events: readonly OpeningMoveAttemptEvent[];
  masteryStates: Map<string, OpeningAdaptiveMasteryState>;
  /** Optional pedagogical projection — defaults to unworked when omitted. */
  pedagogicalStates?: ReadonlyMap<string, { state: PedagogicalStateId }>;
  period: StatsPeriod;
  modes: readonly OpeningExerciseModeId[];
  sort: OpeningStatsLineSort;
  search?: string;
}): OpeningStatsLineRow[] {
  const mode = input.modes.length === 1 ? input.modes[0]! : undefined;
  const aggregates = aggregateLineModeStats(input.sessions, input.events, {
    exerciseMode: mode,
    period: input.period,
  });
  const byLine = new Map<string, typeof aggregates>();
  for (const row of aggregates) {
    if (!input.modes.includes(row.exerciseMode)) continue;
    const key = openingStatsLineKey(row.fileId, row.pathId);
    const list = byLine.get(key) ?? [];
    list.push(row);
    byLine.set(key, list);
  }

  const q = (input.search ?? '').trim().toLocaleLowerCase('fr');
  const rows: OpeningStatsLineRow[] = [];
  for (const line of input.lines) {
    if (
      q &&
      !line.displayName.toLocaleLowerCase('fr').includes(q) &&
      !line.folderName.toLocaleLowerCase('fr').includes(q)
    ) {
      continue;
    }
    const key = openingStatsLineKey(line.fileId, line.pathId);
    const stats = byLine.get(key) ?? [];
    let completedSessions = 0;
    let firstTry = 0;
    let autonomous = 0;
    let wrongLegal = 0;
    let revealedCount = 0;
    let hintsUsed = 0;
    let evaluatedMoves = 0;
    let lastTrainedAtIso: string | null = null;
    for (const s of stats) {
      completedSessions += s.completedSessions;
      firstTry += s.firstTryCorrect;
      autonomous += s.autonomousCorrect;
      wrongLegal += s.wrongLegal;
      revealedCount += s.revealedCount;
      evaluatedMoves += s.movesWorked;
      if (!lastTrainedAtIso || (s.lastTrainedAtIso && s.lastTrainedAtIso > lastTrainedAtIso)) {
        lastTrainedAtIso = s.lastTrainedAtIso;
      }
    }
    // hints are on events; approximate from assisted when mode-aggregated
    for (const s of stats) hintsUsed += s.assistedCorrect;

    const mastery = pickMastery(input.masteryStates, line, input.modes);
    const ped = input.pedagogicalStates?.get(key);
    rows.push({
      fileId: line.fileId,
      pathId: line.pathId,
      folderId: line.folderId,
      folderName: line.folderName,
      displayName: line.displayName,
      side: line.side,
      contentRevision: line.contentRevision,
      scorePercent: mastery?.scorePercent ?? null,
      status: mastery?.status ?? 'new',
      pedagogicalState: ped?.state ?? 'unworked',
      due: mastery?.status === 'due',
      nextDueAtIso: mastery?.nextDueAtIso ?? null,
      lastTrainedAtIso,
      completedSessions,
      firstTryRate: evaluatedMoves > 0 ? firstTry / evaluatedMoves : null,
      autonomousRate: evaluatedMoves > 0 ? autonomous / evaluatedMoves : null,
      wrongLegal,
      revealedCount,
      hintsUsed,
      evaluatedMoves,
      masteryMode: mastery?.exerciseMode ?? input.modes[0] ?? 'recite-line',
    });
  }

  const cmp = (a: OpeningStatsLineRow, b: OpeningStatsLineRow) => {
    switch (input.sort) {
      case 'mastery-asc':
        // Never-evaluated (null) sorts as weakest — before any scored line.
        return (a.scorePercent ?? -1) - (b.scorePercent ?? -1) || a.displayName.localeCompare(b.displayName);
      case 'mastery-desc':
        return (b.scorePercent ?? -1) - (a.scorePercent ?? -1) || a.displayName.localeCompare(b.displayName);
      case 'errors':
        return b.wrongLegal + b.revealedCount - (a.wrongLegal + a.revealedCount) ||
          a.displayName.localeCompare(b.displayName);
      case 'last-trained':
        return (b.lastTrainedAtIso ?? '').localeCompare(a.lastTrainedAtIso ?? '') ||
          a.displayName.localeCompare(b.displayName);
      case 'next-due':
        return (a.nextDueAtIso ?? '9999').localeCompare(b.nextDueAtIso ?? '9999') ||
          a.displayName.localeCompare(b.displayName);
      case 'sessions':
        return b.completedSessions - a.completedSessions || a.displayName.localeCompare(b.displayName);
      case 'name':
      default:
        return a.displayName.localeCompare(b.displayName, 'fr');
    }
  };
  return rows.sort(cmp);
}
