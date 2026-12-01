/**
 * Reconstruct adaptive mastery states from the PR05 opening-stats ledger.
 * Ledger remains source of truth; this projection is pure and cacheable.
 */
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
};

function stateKey(
  fileId: string,
  pathId: string,
  mode: OpeningExerciseModeId,
  revision: number,
): string {
  return `${fileId}:${pathId}:${mode}:${revision}`;
}

export function reconstructAdaptiveMastery(
  input: ReconstructInput,
): Map<string, OpeningAdaptiveMasteryState> {
  const clock = input.clock ?? systemOpeningRevisionClock();
  const modes = new Set(
    input.modes ?? (['recite-line', 'review', 'play'] as OpeningExerciseModeId[]),
  );
  const eventsBySession = new Map<string, OpeningMoveAttemptEvent[]>();
  for (const e of input.events ?? []) {
    const list = eventsBySession.get(e.sessionId) ?? [];
    list.push(e);
    eventsBySession.set(e.sessionId, list);
  }

  const ordered = [...input.sessions].sort((a, b) => {
    const at = a.endedAtIso || a.startedAtIso;
    const bt = b.endedAtIso || b.startedAtIso;
    if (at !== bt) return at.localeCompare(bt);
    return a.id.localeCompare(b.id);
  });

  const map = new Map<string, OpeningAdaptiveMasteryState>();

  for (const session of ordered) {
    if (!modes.has(session.exerciseMode)) continue;
    for (let i = 0; i < session.lineIds.length; i += 1) {
      const pathId = session.lineIds[i]!;
      const fileId = session.fileIds[i] ?? session.fileIds[0];
      if (!fileId) continue;
      const sessionEvents = (eventsBySession.get(session.id) ?? []).filter(
        (e) => e.line.fileId === fileId && e.line.pathId === pathId,
      );
      const revision =
        sessionEvents[0]?.line.contentRevision ??
        input.currentRevisionByLine?.get(openingStatsLineKey(fileId, pathId)) ??
        0;
      const current = input.currentRevisionByLine?.get(openingStatsLineKey(fileId, pathId));
      if (current != null && revision !== current) {
        // Historical revision — still reconstruct under its own key, not “current”.
      }

      const key = stateKey(fileId, pathId, session.exerciseMode, revision);
      let state =
        map.get(key) ??
        emptyAdaptiveState({
          fileId,
          pathId,
          contentRevision: revision,
          exerciseMode: session.exerciseMode,
          trainingSide: session.trainingSide,
        });

      // Content revision bump vs previous projected state for same line/mode:
      if (state.contentRevision !== revision) {
        state = emptyAdaptiveState({
          fileId,
          pathId,
          contentRevision: revision,
          exerciseMode: session.exerciseMode,
          trainingSide: session.trainingSide,
        });
      }

      const outcome = qualifyOpeningSession({
        session,
        requirePlyDetail: session.exerciseMode === 'play',
        hasPlyEvents: sessionEvents.length > 0,
      });
      const at = session.endedAtIso || session.startedAtIso;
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
