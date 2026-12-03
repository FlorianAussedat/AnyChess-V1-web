/**
 * Lightweight phase markers for Openings hub load auditing.
 * Used by tests and optional debug instrumentation — no UI coupling.
 */

export type OpeningsHubPhase =
  | 'shell'
  | 'local_repertoire'
  | 'session_ready'
  | 'background_sync'
  | 'stats_deferred'
  | 'tree_deferred';

type Mark = { phase: OpeningsHubPhase; at: number };

const marks: Mark[] = [];

export function resetOpeningsHubMarks(): void {
  marks.length = 0;
}

export function markOpeningsHubPhase(phase: OpeningsHubPhase, at = Date.now()): void {
  marks.push({ phase, at });
}

export function measureOpeningsHubPhases(from = marks[0]?.at ?? Date.now()): {
  shellMs: number | null;
  localRepertoireMs: number | null;
  sessionReadyMs: number | null;
  backgroundSyncMs: number | null;
} {
  const find = (phase: OpeningsHubPhase) =>
    marks.find((m) => m.phase === phase)?.at ?? null;
  const delta = (at: number | null) => (at == null ? null : Math.max(0, at - from));
  return {
    shellMs: delta(find('shell')),
    localRepertoireMs: delta(find('local_repertoire')),
    sessionReadyMs: delta(find('session_ready')),
    backgroundSyncMs: delta(find('background_sync')),
  };
}

export function listOpeningsHubMarks(): readonly Mark[] {
  return marks.slice();
}
