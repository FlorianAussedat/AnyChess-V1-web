/**
 * Frequent errors: ≥3 distinct presentations with a miss on the same line ply.
 * Multiple wrong tries in one session count as one occurrence.
 *
 * current: miss in at least one of the last two evaluable presentations
 * corrected: last two evaluable presentations succeeded without help/error
 * stale: qualified as frequent but neither current nor corrected (e.g. idle)
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';

export type FrequentErrorStatus = 'current' | 'corrected' | 'stale';

export type FrequentErrorCandidate = {
  fileId: string;
  pathId: string;
  contentRevision: number;
  plyIndex: number;
  expectedSan: string | null;
  distinctPresentations: number;
  presentationsWithError: number;
  lastErrorAtIso: string | null;
  fenBefore: string | null;
  status: FrequentErrorStatus;
};

type SessionAgg = {
  sessionId: string;
  atIso: string;
  hadMiss: boolean;
  hadCleanSuccess: boolean;
  expectedSan: string | null;
  fenBefore: string | null;
};

function isMiss(e: OpeningMoveAttemptEvent): boolean {
  return (
    e.outcome === 'wrong-legal' ||
    e.revealed ||
    e.outcome === 'revealed' ||
    e.outcome === 'correct-after-reveal'
  );
}

export function buildFrequentErrorCandidates(input: {
  events: readonly OpeningMoveAttemptEvent[];
  minDistinctErrorPresentations?: number;
}): FrequentErrorCandidate[] {
  const min = input.minDistinctErrorPresentations ?? 3;
  const byKey = new Map<string, Map<string, SessionAgg>>();
  const meta = new Map<
    string,
    {
      fileId: string;
      pathId: string;
      contentRevision: number;
      plyIndex: number;
      expectedSan: string | null;
      fenBefore: string | null;
    }
  >();

  for (const e of input.events) {
    if (isTechnicalOutcome(e.outcome)) continue;
    const lineKey = openingStatsLineKey(e.line.fileId, e.line.pathId);
    const key = `${lineKey}:${e.line.contentRevision}:${e.plyIndex}`;
    if (!meta.has(key)) {
      meta.set(key, {
        fileId: e.line.fileId,
        pathId: e.line.pathId,
        contentRevision: e.line.contentRevision,
        plyIndex: e.plyIndex,
        expectedSan: e.expectedSan,
        fenBefore: e.fenBefore,
      });
    } else {
      const m = meta.get(key)!;
      if (e.expectedSan && !m.expectedSan) m.expectedSan = e.expectedSan;
      if (e.fenBefore && !m.fenBefore) m.fenBefore = e.fenBefore;
    }

    let sessions = byKey.get(key);
    if (!sessions) {
      sessions = new Map();
      byKey.set(key, sessions);
    }
    let row = sessions.get(e.sessionId);
    if (!row) {
      row = {
        sessionId: e.sessionId,
        atIso: e.atIso,
        hadMiss: false,
        hadCleanSuccess: false,
        expectedSan: e.expectedSan,
        fenBefore: e.fenBefore,
      };
      sessions.set(e.sessionId, row);
    }
    if (e.atIso > row.atIso) row.atIso = e.atIso;
    if (isMiss(e)) row.hadMiss = true;
    if (
      !e.assisted &&
      !e.hintUsed &&
      !e.revealed &&
      (e.outcome === 'correct-first-try' || e.outcome === 'correct-after-error')
    ) {
      row.hadCleanSuccess = true;
    }
  }

  const out: FrequentErrorCandidate[] = [];
  for (const [key, sessions] of byKey) {
    const m = meta.get(key)!;
    const ordered = [...sessions.values()].sort((a, b) =>
      a.atIso.localeCompare(b.atIso),
    );
    const errorSessions = ordered.filter((s) => s.hadMiss);
    if (errorSessions.length < min) continue;

    const lastTwo = ordered.slice(-2);
    let status: FrequentErrorStatus = 'stale';
    if (lastTwo.some((s) => s.hadMiss)) {
      status = 'current';
    } else if (
      lastTwo.length === 2 &&
      lastTwo.every((s) => !s.hadMiss && s.hadCleanSuccess)
    ) {
      status = 'corrected';
    }

    out.push({
      fileId: m.fileId,
      pathId: m.pathId,
      contentRevision: m.contentRevision,
      plyIndex: m.plyIndex,
      expectedSan: m.expectedSan,
      distinctPresentations: ordered.length,
      presentationsWithError: errorSessions.length,
      lastErrorAtIso: errorSessions[errorSessions.length - 1]?.atIso ?? null,
      fenBefore: m.fenBefore,
      status,
    });
  }

  return out.sort((a, b) => {
    const rank = (s: FrequentErrorStatus) =>
      s === 'current' ? 0 : s === 'stale' ? 1 : 2;
    return (
      rank(a.status) - rank(b.status) ||
      b.presentationsWithError - a.presentationsWithError ||
      (b.lastErrorAtIso ?? '').localeCompare(a.lastErrorAtIso ?? '') ||
      a.pathId.localeCompare(b.pathId) ||
      a.plyIndex - b.plyIndex
    );
  });
}

export function currentFrequentErrors(
  candidates: readonly FrequentErrorCandidate[],
): FrequentErrorCandidate[] {
  return candidates.filter((c) => c.status === 'current');
}
