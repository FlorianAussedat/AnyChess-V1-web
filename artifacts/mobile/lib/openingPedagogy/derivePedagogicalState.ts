/**
 * Deterministic pedagogical state projection from the openings stats ledger.
 *
 * Product rules (PR #175): Q1=A, Q2=A, Q3=A (Acquired-only consolidate), Q4=A.
 * Does not mutate SRS coefficients or write a second mastery ledger.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import {
  PEDAGOGY_ACQUIRED_RCA_REQUIRED,
  PEDAGOGY_DIFFICULTY_MIN_HARD,
  PEDAGOGY_DIFFICULTY_WINDOW,
  PEDAGOGY_INDEPENDENT_GAP_MS,
  PEDAGOGY_RECONSOLIDATE_RCA_REQUIRED,
} from './config.ts';
import { classifyLinePresentation } from './qualifyPresentation.ts';
import type {
  PedagogicalLineState,
  PedagogicalPresentation,
  PedagogicalStateCounts,
  PedagogicalStateId,
} from './types.ts';

const DEFAULT_MODES: OpeningExerciseModeId[] = [
  'play',
  'recite-line',
  'review',
  'learn',
];

export type DerivePedagogyInput = {
  sessions: readonly OpeningTrainingSession[];
  events?: readonly OpeningMoveAttemptEvent[];
  lines: readonly {
    fileId: string;
    pathId: string;
    contentRevision?: number;
  }[];
  /**
   * Optional legacy Learning binary histories keyed by `${fileId}:${pathId}`.
   * Never invents RCA credits — only flags limitedHistoricalData.
   */
  legacyBinaryHistoryByLine?: ReadonlyMap<string, readonly unknown[]>;
  modes?: readonly OpeningExerciseModeId[];
  /** Replay cutoff (inclusive) for historical charts — omit for “now”. */
  asOfIso?: string | null;
};

function eventsForLine(
  events: readonly OpeningMoveAttemptEvent[],
  sessionId: string,
  fileId: string,
  pathId: string,
): OpeningMoveAttemptEvent[] {
  return events.filter(
    (e) =>
      e.sessionId === sessionId &&
      e.line.fileId === fileId &&
      e.line.pathId === pathId,
  );
}

function sessionTouchesLine(
  session: OpeningTrainingSession,
  fileId: string,
  pathId: string,
): boolean {
  for (let i = 0; i < session.lineIds.length; i += 1) {
    if (
      session.lineIds[i] === pathId &&
      (session.fileIds[i] ?? session.fileIds[0]) === fileId
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Mark which RCA presentations count as independent (18h gap + no immediate
 * post-reveal/assist success).
 */
export function markIndependentRca(
  presentations: readonly PedagogicalPresentation[],
): PedagogicalPresentation[] {
  let lastIndependentAtMs = Number.NEGATIVE_INFINITY;
  let lastRevealOrAssistAtMs = Number.NEGATIVE_INFINITY;
  const out: PedagogicalPresentation[] = [];
  for (const p of presentations) {
    const next = { ...p, countsAsIndependentRca: false };
    if (p.revealed || p.assisted) {
      lastRevealOrAssistAtMs = Math.max(lastRevealOrAssistAtMs, p.atMs);
    }
    if (p.kind === 'rca') {
      const gapOk = p.atMs - lastIndependentAtMs >= PEDAGOGY_INDEPENDENT_GAP_MS;
      const afterAssistOk =
        lastRevealOrAssistAtMs < 0 ||
        p.atMs - lastRevealOrAssistAtMs >= PEDAGOGY_INDEPENDENT_GAP_MS;
      if (gapOk && afterAssistOk) {
        next.countsAsIndependentRca = true;
        lastIndependentAtMs = p.atMs;
      }
    }
    out.push(next);
  }
  return out;
}

function hardCountInWindow(
  presentations: readonly PedagogicalPresentation[],
  ignoreDifficultAtOrBeforeIso: string | null,
): number {
  const exploitable = presentations.filter((p) => p.kind !== 'ignored');
  const window = exploitable.slice(-PEDAGOGY_DIFFICULTY_WINDOW);
  let hard = 0;
  for (const p of window) {
    if (p.kind !== 'difficult') continue;
    if (ignoreDifficultAtOrBeforeIso && p.atIso <= ignoreDifficultAtOrBeforeIso) {
      continue;
    }
    hard += 1;
  }
  return hard;
}

/**
 * Replay presentations in order and emit the exclusive pedagogical state.
 */
export function foldPedagogicalState(input: {
  fileId: string;
  pathId: string;
  contentRevision: number;
  presentations: readonly PedagogicalPresentation[];
  limitedHistoricalData?: boolean;
}): PedagogicalLineState {
  const marked = markIndependentRca(input.presentations);
  let state: PedagogicalStateId = 'unworked';
  let independentRcaCount = 0;
  let everAcquired = false;
  let ignoreDifficultAtOrBeforeIso: string | null = null;
  let rcaSinceSurveillanceReset = 0;
  const seen: PedagogicalPresentation[] = [];

  for (const p of marked) {
    seen.push(p);
    if (p.kind === 'ignored') continue;

    if (state === 'unworked') state = 'learning';

    if (p.countsAsIndependentRca) {
      independentRcaCount += 1;
      rcaSinceSurveillanceReset += 1;

      if (!everAcquired && independentRcaCount >= PEDAGOGY_ACQUIRED_RCA_REQUIRED) {
        state = 'acquired';
        everAcquired = true;
        rcaSinceSurveillanceReset = 0;
        // First acquisition opens a fresh difficulty window — learning-phase
        // errors must not flip the line to consolidate immediately.
        ignoreDifficultAtOrBeforeIso = p.atIso;
      } else if (
        everAcquired &&
        state === 'consolidate' &&
        rcaSinceSurveillanceReset >= PEDAGOGY_RECONSOLIDATE_RCA_REQUIRED
      ) {
        state = 'acquired';
        // New surveillance cycle — difficulties at/before this RCA are ignored.
        ignoreDifficultAtOrBeforeIso = p.atIso;
        rcaSinceSurveillanceReset = 0;
      }
    }

    if (everAcquired && state === 'acquired') {
      const hard = hardCountInWindow(seen, ignoreDifficultAtOrBeforeIso);
      if (hard >= PEDAGOGY_DIFFICULTY_MIN_HARD) {
        state = 'consolidate';
        rcaSinceSurveillanceReset = 0;
      }
    }
  }

  const hasExploitable = marked.some((p) => p.kind !== 'ignored');
  return {
    fileId: input.fileId,
    pathId: input.pathId,
    contentRevision: input.contentRevision,
    state: hasExploitable || everAcquired ? state : 'unworked',
    independentRcaCount,
    everAcquired,
    presentations: marked,
    limitedHistoricalData: input.limitedHistoricalData === true,
    independentRcaNeeded: PEDAGOGY_ACQUIRED_RCA_REQUIRED,
  };
}

export function derivePedagogicalStates(
  input: DerivePedagogyInput,
): Map<string, PedagogicalLineState> {
  const modes = new Set(input.modes ?? DEFAULT_MODES);
  const allEvents = input.events ?? [];
  const asOf = input.asOfIso ?? null;

  const ordered = [...input.sessions]
    .filter((s) => modes.has(s.exerciseMode))
    .filter((s) => {
      if (!asOf) return true;
      const at = s.endedAtIso || s.startedAtIso;
      return at <= asOf;
    })
    .sort((a, b) => {
      const at = a.endedAtIso || a.startedAtIso;
      const bt = b.endedAtIso || b.startedAtIso;
      if (at !== bt) return at.localeCompare(bt);
      return a.id.localeCompare(b.id);
    });

  // Index events by session → line for O(E) prep instead of O(lines·E).
  // Sort each bucket deterministically (atIso, atMs, id) so sync order cannot
  // change pedagogical projection or first-try attribution.
  const eventsBySessionLine = new Map<string, OpeningMoveAttemptEvent[]>();
  const eventsBySession = new Map<string, OpeningMoveAttemptEvent[]>();
  for (const e of allEvents) {
    const k = `${e.sessionId}\0${openingStatsLineKey(e.line.fileId, e.line.pathId)}`;
    const list = eventsBySessionLine.get(k) ?? [];
    list.push(e);
    eventsBySessionLine.set(k, list);
    const sessionList = eventsBySession.get(e.sessionId) ?? [];
    sessionList.push(e);
    eventsBySession.set(e.sessionId, sessionList);
  }
  for (const [k, list] of eventsBySessionLine) {
    list.sort((a, b) => {
      if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
      if (a.atMs !== b.atMs) return a.atMs - b.atMs;
      return a.id.localeCompare(b.id);
    });
    eventsBySessionLine.set(k, list);
  }

  // Index sessions touching each line (stable chrono order preserved).
  const sessionsByLine = new Map<string, OpeningTrainingSession[]>();
  for (const session of ordered) {
    for (let i = 0; i < session.lineIds.length; i += 1) {
      const fileId = session.fileIds[i] ?? session.fileIds[0];
      const pathId = session.lineIds[i]!;
      if (!fileId) continue;
      const key = openingStatsLineKey(fileId, pathId);
      const list = sessionsByLine.get(key) ?? [];
      list.push(session);
      sessionsByLine.set(key, list);
    }
  }

  const result = new Map<string, PedagogicalLineState>();

  for (const line of input.lines) {
    const key = openingStatsLineKey(line.fileId, line.pathId);
    const revision = Math.max(0, Math.floor(line.contentRevision ?? 0));
    const presentations: PedagogicalPresentation[] = [];
    const touching = sessionsByLine.get(key) ?? [];
    for (const session of touching) {
      if (!sessionTouchesLine(session, line.fileId, line.pathId)) continue;
      const rawEv =
        eventsBySessionLine.get(`${session.id}\0${key}`) ??
        eventsForLine(allEvents, session.id, line.fileId, line.pathId);
      let ev = rawEv;
      if (revision > 0) {
        if (rawEv.length === 0) {
          // No ply detail: cannot prove the session belongs to the current
          // contentRevision — skip rather than pollute the new revision.
          continue;
        }
        ev = rawEv.filter((e) => e.line.contentRevision === revision);
        if (ev.length === 0) continue;
      }
      presentations.push(
        classifyLinePresentation({
          session,
          events: ev,
          preferLineEvents: true,
          allSessionEvents: eventsBySession.get(session.id) ?? [],
        }),
      );
    }

    const legacy = input.legacyBinaryHistoryByLine?.get(key);
    const limited =
      Array.isArray(legacy) &&
      legacy.length > 0 &&
      !presentations.some((p) => p.kind === 'rca');

    const folded = foldPedagogicalState({
      fileId: line.fileId,
      pathId: line.pathId,
      contentRevision: revision,
      presentations,
      limitedHistoricalData: limited,
    });
    // Legacy Learning history without ledger RCA → learning + limited flag,
    // never invent independent RCA credits.
    result.set(
      key,
      limited && folded.state === 'unworked'
        ? { ...folded, state: 'learning' }
        : folded,
    );
  }

  return result;
}

export function countPedagogicalStates(
  states: Iterable<PedagogicalLineState>,
): PedagogicalStateCounts {
  const counts: PedagogicalStateCounts = {
    unworked: 0,
    learning: 0,
    acquired: 0,
    consolidate: 0,
    total: 0,
  };
  for (const s of states) {
    counts[s.state] += 1;
    counts.total += 1;
  }
  return counts;
}

export function acquiredPercent(counts: PedagogicalStateCounts): number | null {
  if (counts.total <= 0) return null;
  return (100 * counts.acquired) / counts.total;
}
