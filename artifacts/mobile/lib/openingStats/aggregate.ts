/**
 * Pure aggregations over opening-stats events and sessions.
 */
import { computeOpeningStatsRates, isEvaluatedMoveOutcome, isTechnicalOutcome } from './rates.ts';
import { openingStatsLineKey } from './identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningLineModeStats,
  OpeningMoveAttemptEvent,
  OpeningPlyStats,
  OpeningTrainingSession,
  OpeningTrainingSide,
} from './types.ts';

export type StatsPeriod =
  | { kind: 'all' }
  | { kind: 'lastDays'; days: number; nowMs?: number }
  | { kind: 'range'; fromIso: string; toIso: string };

function inPeriod(iso: string, period: StatsPeriod): boolean {
  if (period.kind === 'all') return true;
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return false;
  if (period.kind === 'lastDays') {
    const now = period.nowMs ?? Date.now();
    return t >= now - period.days * 86_400_000 && t <= now;
  }
  const from = Date.parse(period.fromIso);
  const to = Date.parse(period.toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return false;
  return t >= from && t <= to;
}

export function filterSessionsByPeriod(
  sessions: readonly OpeningTrainingSession[],
  period: StatsPeriod,
): OpeningTrainingSession[] {
  return sessions.filter((s) => inPeriod(s.endedAtIso || s.startedAtIso, period));
}

export function filterEventsByPeriod(
  events: readonly OpeningMoveAttemptEvent[],
  period: StatsPeriod,
): OpeningMoveAttemptEvent[] {
  return events.filter((e) => inPeriod(e.atIso, period));
}

/** Keep only events for the current contentRevision when revision filter is set. */
export function filterEventsByRevision(
  events: readonly OpeningMoveAttemptEvent[],
  currentRevisionByLine: ReadonlyMap<string, number> | null,
): OpeningMoveAttemptEvent[] {
  if (!currentRevisionByLine) return [...events];
  return events.filter((e) => {
    const key = openingStatsLineKey(e.line.fileId, e.line.pathId);
    const current = currentRevisionByLine.get(key);
    if (current == null) return true;
    return e.line.contentRevision === current;
  });
}

export function aggregateLineModeStats(
  sessions: readonly OpeningTrainingSession[],
  events: readonly OpeningMoveAttemptEvent[],
  options?: {
    fileId?: string;
    pathId?: string;
    exerciseMode?: OpeningExerciseModeId;
    period?: StatsPeriod;
    currentRevisionByLine?: ReadonlyMap<string, number> | null;
  },
): OpeningLineModeStats[] {
  const period = options?.period ?? { kind: 'all' };
  const sess = filterSessionsByPeriod(sessions, period).filter((s) => {
    if (options?.exerciseMode && s.exerciseMode !== options.exerciseMode) return false;
    if (options?.fileId && !s.fileIds.includes(options.fileId)) return false;
    if (options?.pathId && !s.lineIds.includes(options.pathId)) return false;
    return true;
  });
  let evs = filterEventsByPeriod(events, period);
  evs = filterEventsByRevision(evs, options?.currentRevisionByLine ?? null);
  if (options?.fileId) evs = evs.filter((e) => e.line.fileId === options.fileId);
  if (options?.pathId) evs = evs.filter((e) => e.line.pathId === options.pathId);
  if (options?.exerciseMode) evs = evs.filter((e) => e.exerciseMode === options.exerciseMode);

  type Acc = OpeningLineModeStats & { responseSum: number; responseN: number };
  const map = new Map<string, Acc>();

  const touch = (
    fileId: string,
    pathId: string,
    mode: OpeningExerciseModeId,
    revision: number | null,
  ): Acc => {
    const key = `${fileId}:${pathId}:${mode}`;
    let row = map.get(key);
    if (!row) {
      row = {
        fileId,
        pathId,
        exerciseMode: mode,
        contentRevision: revision,
        completedSessions: 0,
        abandonedSessions: 0,
        movesWorked: 0,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
        assistedCorrect: 0,
        revealedCount: 0,
        wrongLegal: 0,
        lastTrainedAtIso: null,
        meanResponseTimeMs: null,
        rates: computeOpeningStatsRates({
          evaluatedMoves: 0,
          firstTryCorrect: 0,
          autonomousCorrect: 0,
          assistedCorrect: 0,
          revealedCount: 0,
        }),
        responseSum: 0,
        responseN: 0,
      };
      map.set(key, row);
    }
    return row;
  };

  for (const s of sess) {
    for (const pathId of s.lineIds) {
      const fileId = s.fileIds[0] ?? options?.fileId ?? '';
      if (!fileId) continue;
      const row = touch(fileId, pathId, s.exerciseMode, null);
      if (s.status === 'completed') row.completedSessions += 1;
      if (s.status === 'abandoned' || s.status === 'interrupted') row.abandonedSessions += 1;
      const at = s.endedAtIso || s.startedAtIso;
      if (!row.lastTrainedAtIso || at > row.lastTrainedAtIso) row.lastTrainedAtIso = at;
    }
  }

  // Ply-dedupe first-try / evaluated moves (same contract as firstTryCountsFromEvents).
  const plySeenByRow = new Map<string, Set<string>>();
  const orderedEvs = [...evs].sort((a, b) => {
    if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
    if (a.atMs !== b.atMs) return a.atMs - b.atMs;
    return a.id.localeCompare(b.id);
  });
  for (const e of orderedEvs) {
    if (isTechnicalOutcome(e.outcome)) continue;
    const row = touch(e.line.fileId, e.line.pathId, e.exerciseMode, e.line.contentRevision);
    const rowKey = `${e.line.fileId}:${e.line.pathId}:${e.exerciseMode}`;
    if (e.outcome === 'wrong-legal') row.wrongLegal += 1;
    if (e.assisted) row.assistedCorrect += 1;
    if (e.revealed) row.revealedCount += 1;
    if (e.responseTimeMs != null && e.responseTimeMs >= 0) {
      row.responseSum += e.responseTimeMs;
      row.responseN += 1;
    }
    if (!row.lastTrainedAtIso || e.atIso > row.lastTrainedAtIso) row.lastTrainedAtIso = e.atIso;

    if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
    let seen = plySeenByRow.get(rowKey);
    if (!seen) {
      seen = new Set();
      plySeenByRow.set(rowKey, seen);
    }
    const plyKey = `${e.sessionId}:${e.line.fileId}:${e.line.pathId}:${e.plyIndex}`;
    if (seen.has(plyKey)) continue;
    seen.add(plyKey);
    row.movesWorked += 1;
    if (e.firstTrySuccess) row.firstTryCorrect += 1;
    if (e.autonomousSuccess) row.autonomousCorrect += 1;
  }

  return [...map.values()].map((row) => {
    const { responseSum, responseN, ...rest } = row;
    return {
      ...rest,
      meanResponseTimeMs: responseN > 0 ? responseSum / responseN : null,
      rates: computeOpeningStatsRates({
        evaluatedMoves: row.movesWorked,
        firstTryCorrect: row.firstTryCorrect,
        autonomousCorrect: row.autonomousCorrect,
        assistedCorrect: row.assistedCorrect,
        revealedCount: row.revealedCount,
      }),
    };
  });
}

export function aggregatePlyStats(
  events: readonly OpeningMoveAttemptEvent[],
  options?: {
    fileId?: string;
    pathId?: string;
    exerciseMode?: OpeningExerciseModeId;
    period?: StatsPeriod;
  },
): OpeningPlyStats[] {
  const period = options?.period ?? { kind: 'all' };
  let evs = filterEventsByPeriod(events, period).filter((e) => !isTechnicalOutcome(e.outcome));
  if (options?.fileId) evs = evs.filter((e) => e.line.fileId === options.fileId);
  if (options?.pathId) evs = evs.filter((e) => e.line.pathId === options.pathId);
  if (options?.exerciseMode) evs = evs.filter((e) => e.exerciseMode === options.exerciseMode);

  type Acc = OpeningPlyStats & { responseSum: number; responseN: number };
  const map = new Map<string, Acc>();
  for (const e of evs) {
    const key = `${e.line.fileId}:${e.line.pathId}:${e.exerciseMode}:${e.plyIndex}`;
    let row = map.get(key);
    if (!row) {
      row = {
        fileId: e.line.fileId,
        pathId: e.line.pathId,
        exerciseMode: e.exerciseMode,
        plyIndex: e.plyIndex,
        expectedSan: e.expectedSan,
        timesAsked: 0,
        firstTryCorrect: 0,
        wrongLegal: 0,
        hintsUsed: 0,
        revealedCount: 0,
        lastAttemptAtIso: null,
        meanResponseTimeMs: null,
        responseSum: 0,
        responseN: 0,
      };
      map.set(key, row);
    }
    row.timesAsked += 1;
    if (e.firstTrySuccess) row.firstTryCorrect += 1;
    if (e.outcome === 'wrong-legal') row.wrongLegal += 1;
    if (e.hintUsed) row.hintsUsed += 1;
    if (e.revealed) row.revealedCount += 1;
    if (e.responseTimeMs != null && e.responseTimeMs >= 0) {
      row.responseSum += e.responseTimeMs;
      row.responseN += 1;
    }
    if (!row.lastAttemptAtIso || e.atIso > row.lastAttemptAtIso) row.lastAttemptAtIso = e.atIso;
    if (!row.expectedSan && e.expectedSan) row.expectedSan = e.expectedSan;
  }
  return [...map.values()].map(({ responseSum, responseN, ...rest }) => ({
    ...rest,
    meanResponseTimeMs: responseN > 0 ? responseSum / responseN : null,
  }));
}

export function aggregateBySide(
  sessions: readonly OpeningTrainingSession[],
  period: StatsPeriod = { kind: 'all' },
): Record<OpeningTrainingSide, { sessions: number; activeMs: number }> {
  const out: Record<OpeningTrainingSide, { sessions: number; activeMs: number }> = {
    white: { sessions: 0, activeMs: 0 },
    black: { sessions: 0, activeMs: 0 },
  };
  for (const s of filterSessionsByPeriod(sessions, period)) {
    if (s.trainingSide !== 'white' && s.trainingSide !== 'black') continue;
    out[s.trainingSide].sessions += 1;
    out[s.trainingSide].activeMs += Math.max(0, s.activeDurationMs);
  }
  return out;
}

/** Never-worked lines: path ids present in repertoire but absent from sessions. */
export function neverWorkedPathIds(
  allPathKeys: readonly string[],
  sessions: readonly OpeningTrainingSession[],
  exerciseMode?: OpeningExerciseModeId,
): string[] {
  const seen = new Set<string>();
  for (const s of sessions) {
    if (exerciseMode && s.exerciseMode !== exerciseMode) continue;
    for (let i = 0; i < s.lineIds.length; i += 1) {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      const pathId = s.lineIds[i]!;
      if (fileId) seen.add(openingStatsLineKey(fileId, pathId));
    }
  }
  return allPathKeys.filter((k) => !seen.has(k));
}

/**
 * Aggregate stats for a folder by unioning line keys that belong to it
 * (including nested folders — caller supplies the flattened path key list).
 * Rates are recomputed from totals (never average of percentages).
 */
export function aggregateFolderStats(
  sessions: readonly OpeningTrainingSession[],
  events: readonly OpeningMoveAttemptEvent[],
  lineKeysInFolder: ReadonlySet<string>,
  period: StatsPeriod = { kind: 'all' },
): {
  linesWorked: number;
  linesNeverEvaluated: number;
  totalSessions: number;
  activeMs: number;
  rates: ReturnType<typeof computeOpeningStatsRates>;
  bySide: ReturnType<typeof aggregateBySide>;
} {
  const sess = filterSessionsByPeriod(sessions, period).filter((s) =>
    s.lineIds.some((pathId, i) => {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      return fileId ? lineKeysInFolder.has(openingStatsLineKey(fileId, pathId)) : false;
    }),
  );
  const evs = filterEventsByPeriod(events, period).filter((e) =>
    lineKeysInFolder.has(openingStatsLineKey(e.line.fileId, e.line.pathId)),
  );
  const worked = new Set<string>();
  for (const s of sess) {
    for (let i = 0; i < s.lineIds.length; i += 1) {
      const fileId = s.fileIds[i] ?? s.fileIds[0];
      const pathId = s.lineIds[i]!;
      if (fileId) worked.add(openingStatsLineKey(fileId, pathId));
    }
  }
  let firstTry = 0;
  let autonomous = 0;
  let assisted = 0;
  let revealed = 0;
  let evaluated = 0;
  for (const e of evs) {
    if (isTechnicalOutcome(e.outcome)) continue;
    if (!isEvaluatedMoveOutcome(e.outcome) && e.outcome !== 'revealed') continue;
    evaluated += 1;
    if (e.firstTrySuccess) firstTry += 1;
    if (e.autonomousSuccess) autonomous += 1;
    if (e.assisted) assisted += 1;
    if (e.revealed) revealed += 1;
  }
  let activeMs = 0;
  for (const s of sess) activeMs += Math.max(0, s.activeDurationMs);
  return {
    linesWorked: worked.size,
    linesNeverEvaluated: Math.max(0, lineKeysInFolder.size - worked.size),
    totalSessions: sess.length,
    activeMs,
    rates: computeOpeningStatsRates({
      evaluatedMoves: evaluated,
      firstTryCorrect: firstTry,
      autonomousCorrect: autonomous,
      assistedCorrect: assisted,
      revealedCount: revealed,
    }),
    bySide: aggregateBySide(sess, { kind: 'all' }),
  };
}

export function consecutiveFirstTrySuccesses(
  events: readonly OpeningMoveAttemptEvent[],
  fileId: string,
  pathId: string,
  exerciseMode: OpeningExerciseModeId,
): number {
  const ordered = events
    .filter(
      (e) =>
        e.line.fileId === fileId &&
        e.line.pathId === pathId &&
        e.exerciseMode === exerciseMode &&
        (isEvaluatedMoveOutcome(e.outcome) || e.outcome === 'revealed'),
    )
    .sort((a, b) => a.atMs - b.atMs);
  let streak = 0;
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    if (ordered[i]!.firstTrySuccess) streak += 1;
    else break;
  }
  return streak;
}
