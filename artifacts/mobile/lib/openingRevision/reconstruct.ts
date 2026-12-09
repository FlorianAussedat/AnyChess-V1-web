/**
 * Reconstruct adaptive mastery states from the PR05 opening-stats ledger.
 * Ledger remains source of truth; this projection is pure and cacheable.
 */
import { deduplicateOpeningLedger } from '../openingStats/deduplicateLedger.ts';
import { sessionSliceForLine } from '../openingPedagogy/qualifyPresentation.ts';
import { resolveSessionLineRefs } from '../openingPedagogy/sessionLineIdentity.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type {
  OpeningExerciseModeId,
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import type { OpeningRevisionClock } from './clock.ts';
import { systemOpeningRevisionClock } from './clock.ts';
import { applyOpeningOutcome } from './applyOutcome.ts';
import { qualifyOpeningSession } from './qualify.ts';
import { emptyAdaptiveState, refreshScoreAndStatus } from './score.ts';
import type { OpeningAdaptiveMasteryState } from './types.ts';

export type ReconstructInput = {
  sessions: readonly OpeningTrainingSession[];
  events?: readonly OpeningMoveAttemptEvent[];
  /** Current contentRevision per `${fileId}:${pathId}` — drops older revisions from “current”. */
  currentRevisionByLine?: ReadonlyMap<string, number> | null;
  clock?: OpeningRevisionClock;
  /** Modes to project (default: recite-line + review + play). */
  modes?: readonly OpeningExerciseModeId[];
  shared?: boolean;
};

function stateKey(
  fileId: string,
  pathId: string,
  mode: OpeningExerciseModeId,
  revision: number,
): string {
  return `${fileId}:${pathId}:${mode}:${revision}`;
}

/** Synthetic projection key. It is never written as an attempt modality. */
export const SHARED_OPENING_MODE = 'review' as const;
export const SHARED_OPENING_SOURCE_MODES = ['play', 'recite-line', 'review'] as const;

export function reconstructSharedOpeningMastery(input: Omit<ReconstructInput, 'modes' | 'shared'>) {
  return reconstructAdaptiveMastery({ ...input, shared: true, modes: SHARED_OPENING_SOURCE_MODES });
}

export function reconstructAdaptiveMastery(
  input: ReconstructInput,
): Map<string, OpeningAdaptiveMasteryState> {
  const clock = input.clock ?? systemOpeningRevisionClock();
  const modes = new Set(
    input.modes ?? (['recite-line', 'review', 'play'] as OpeningExerciseModeId[]),
  );
  const ledger = input.shared
    ? deduplicateOpeningLedger(input.sessions, input.events ?? [])
    : { sessions: input.sessions, events: input.events ?? [] };
  const eventsBySession = new Map<string, OpeningMoveAttemptEvent[]>();
  for (const e of ledger.events) {
    const list = eventsBySession.get(e.sessionId) ?? [];
    list.push(e);
    eventsBySession.set(e.sessionId, list);
  }

  const ordered = [...ledger.sessions].sort((a, b) => {
    const at = a.endedAtIso || a.startedAtIso;
    const bt = b.endedAtIso || b.startedAtIso;
    if (at !== bt) return at.localeCompare(bt);
    return a.id.localeCompare(b.id);
  });

  const map = new Map<string, OpeningAdaptiveMasteryState>();

  for (const session of ordered) {
    const mode = input.shared ? SHARED_OPENING_MODE : session.exerciseMode;
    const seenLines = new Set<string>();
    if (!modes.has(session.exerciseMode)) continue;
    const lineRefs = resolveSessionLineRefs(session);
    if (lineRefs.length === 0) continue;
    const multiLine = lineRefs.length > 1;
    const normalizedSession = {
      ...session,
      lineIds: lineRefs.map((r) => r.pathId),
      fileIds: lineRefs.map((r) => r.fileId),
    };
    for (const ref of lineRefs) {
      const { fileId, pathId } = ref;
      const allSessionEvents = eventsBySession.get(session.id) ?? [];
      const sessionEvents = allSessionEvents.filter(
        (e) => e.line.fileId === fileId && e.line.pathId === pathId,
      );
      const lineKey = openingStatsLineKey(fileId, pathId);
      if (input.shared && seenLines.has(lineKey)) continue;
      seenLines.add(lineKey);
      if (input.shared && multiLine && sessionEvents.length === 0) continue;
      const scoped =
        input.shared
          ? sessionSliceForLine({
              session: normalizedSession,
              events: sessionEvents,
              allSessionEvents,
            })
          : multiLine
            ? sessionSliceForLine({
                session: normalizedSession,
                events: sessionEvents,
                allSessionEvents,
              })
            : normalizedSession;
      const revision = sessionEvents[0]?.line.contentRevision ??
        (input.shared ? 0 : input.currentRevisionByLine?.get(lineKey) ?? 0);
      // Coarse rows can describe the legacy revision, never an edited PGN.
      if (input.shared && sessionEvents.some((event) => event.line.contentRevision !== revision)) continue;

      const key = stateKey(fileId, pathId, mode, revision);
      let state =
        map.get(key) ??
        emptyAdaptiveState({
          fileId,
          pathId,
          contentRevision: revision,
          exerciseMode: mode,
          trainingSide: session.trainingSide,
        });

      // Content revision bump vs previous projected state for same line/mode:
      if (state.contentRevision !== revision) {
        state = emptyAdaptiveState({
          fileId,
          pathId,
          contentRevision: revision,
          exerciseMode: mode,
          trainingSide: session.trainingSide,
        });
      }

      const outcome = qualifyOpeningSession({
        session:
          input.shared &&
          !multiLine &&
          scoped.fullSolutionRequested &&
          scoped.revealedCount === 0
            ? { ...scoped, revealedCount: 1 }
            : scoped,
        requirePlyDetail: session.exerciseMode === 'play',
        hasPlyEvents: sessionEvents.length > 0,
      });
      const at = session.endedAtIso || session.startedAtIso;
      if (input.shared && !Number.isFinite(Date.parse(at))) continue;
      // Multi-line without per-line ply events is skipped above. With events,
      // sessionSliceForLine already scoped counters — keep demonstrated perfects.
      state = applyOpeningOutcome(state, outcome, at, clock);
      map.set(key, state);
    }
  }

  // Refresh due statuses at “now”.
  for (const [key, state] of map) {
    map.set(key, refreshScoreAndStatus(state, clock));
  }
  return map;
}

export function currentStatesByLineMode(
  reconstructed: Map<string, OpeningAdaptiveMasteryState>,
  currentRevisionByLine: ReadonlyMap<string, number> | null | undefined,
): OpeningAdaptiveMasteryState[] {
  const out: OpeningAdaptiveMasteryState[] = [];
  for (const state of reconstructed.values()) {
    const cur = currentRevisionByLine?.get(openingStatsLineKey(state.fileId, state.pathId));
    if (cur != null && state.contentRevision !== cur) continue;
    out.push(state);
  }
  return out;
}

export function adaptiveStateKey(
  fileId: string,
  pathId: string,
  mode: OpeningExerciseModeId,
  revision: number,
): string {
  return stateKey(fileId, pathId, mode, revision);
}
