/**
 * Feasibility helper for the next “erreurs fréquentes” PR.
 *
 * Target rule: a ply becomes a frequent error when it was missed on at least
 * three *distinct presentations* (sessions) of the same line — not three
 * wrong tries during a single presentation.
 *
 * Isolated misses stay in the ledger; this helper only ranks candidates.
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';

export type FrequentErrorCandidate = {
  fileId: string;
  pathId: string;
  plyIndex: number;
  expectedSan: string | null;
  distinctPresentations: number;
  presentationsWithError: number;
  lastErrorAtIso: string | null;
  fenBefore: string | null;
};

export function buildFrequentErrorCandidates(input: {
  events: readonly OpeningMoveAttemptEvent[];
  /** Minimum distinct sessions with an error on the ply (product target = 3). */
  minDistinctErrorPresentations?: number;
}): FrequentErrorCandidate[] {
  const min = input.minDistinctErrorPresentations ?? 3;
  type Acc = {
    fileId: string;
    pathId: string;
    plyIndex: number;
    expectedSan: string | null;
    fenBefore: string | null;
    sessions: Set<string>;
    errorSessions: Set<string>;
    lastErrorAtIso: string | null;
  };
  const map = new Map<string, Acc>();

  for (const e of input.events) {
    if (isTechnicalOutcome(e.outcome)) continue;
    const lineKey = openingStatsLineKey(e.line.fileId, e.line.pathId);
    const key = `${lineKey}:${e.plyIndex}`;
    let row = map.get(key);
    if (!row) {
      row = {
        fileId: e.line.fileId,
        pathId: e.line.pathId,
        plyIndex: e.plyIndex,
        expectedSan: e.expectedSan,
        fenBefore: e.fenBefore,
        sessions: new Set(),
        errorSessions: new Set(),
        lastErrorAtIso: null,
      };
      map.set(key, row);
    }
    row.sessions.add(e.sessionId);
    if (e.expectedSan && !row.expectedSan) row.expectedSan = e.expectedSan;
    if (e.fenBefore && !row.fenBefore) row.fenBefore = e.fenBefore;
    const missed =
      e.outcome === 'wrong-legal' ||
      e.revealed ||
      e.outcome === 'revealed' ||
      e.outcome === 'correct-after-reveal';
    if (missed) {
      row.errorSessions.add(e.sessionId);
      if (!row.lastErrorAtIso || e.atIso > row.lastErrorAtIso) {
        row.lastErrorAtIso = e.atIso;
      }
    }
  }

  return [...map.values()]
    .filter((r) => r.errorSessions.size >= min)
    .map((r) => ({
      fileId: r.fileId,
      pathId: r.pathId,
      plyIndex: r.plyIndex,
      expectedSan: r.expectedSan,
      distinctPresentations: r.sessions.size,
      presentationsWithError: r.errorSessions.size,
      lastErrorAtIso: r.lastErrorAtIso,
      fenBefore: r.fenBefore,
    }))
    .sort(
      (a, b) =>
        b.presentationsWithError - a.presentationsWithError ||
        a.pathId.localeCompare(b.pathId) ||
        a.plyIndex - b.plyIndex,
    );
}
