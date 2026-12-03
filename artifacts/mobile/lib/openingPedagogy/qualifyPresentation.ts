/**
 * Classify a training session touching one line into a pedagogical presentation.
 *
 * Multi-line sessions must use per-line event signals when available — never
 * broadcast session-wide wrongLegal / reveal counters onto every line.
 */
import { qualifyOpeningSession } from '../openingRevision/qualify.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../openingStats/types.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';
import type { PedagogicalPresentation, PedagogicalPresentationKind } from './types.ts';

export type LineSessionSlice = {
  session: OpeningTrainingSession;
  events: readonly OpeningMoveAttemptEvent[];
  /**
   * When true, prefer event-derived counters for this line and ignore other
   * lines’ contribution to the session aggregates.
   */
  preferLineEvents?: boolean;
};

export type LineEventSignals = {
  wrongLegal: number;
  revealedCount: number;
  hintsUsed: number;
  assistedCorrect: number;
  presentedUserMoves: number;
  resolvedUserMoves: number;
  firstTryCorrect: number;
  autonomousCorrect: number;
  hasEvaluatedPly: boolean;
};

export function lineSignalsFromEvents(
  events: readonly OpeningMoveAttemptEvent[],
): LineEventSignals {
  const byPly = new Map<number, OpeningMoveAttemptEvent[]>();
  for (const e of events) {
    if (isTechnicalOutcome(e.outcome)) continue;
    const list = byPly.get(e.plyIndex) ?? [];
    list.push(e);
    byPly.set(e.plyIndex, list);
  }

  let wrongLegal = 0;
  let revealedCount = 0;
  let hintsUsed = 0;
  let assistedCorrect = 0;
  let firstTryCorrect = 0;
  let autonomousCorrect = 0;
  let resolvedUserMoves = 0;
  let hasEvaluatedPly = false;

  for (const [, plyEvents] of byPly) {
    const ordered = [...plyEvents].sort((a, b) => {
      if (a.atIso !== b.atIso) return a.atIso.localeCompare(b.atIso);
      if (a.atMs !== b.atMs) return a.atMs - b.atMs;
      return a.id.localeCompare(b.id);
    });
    hasEvaluatedPly = true;
    let plyWrong = false;
    let plyReveal = false;
    let plyHint = false;
    let plyAssisted = false;
    let plyResolved = false;
    let first = ordered[0]!;
    for (const e of ordered) {
      if (e.outcome === 'wrong-legal') plyWrong = true;
      if (e.revealed || e.outcome === 'revealed' || e.outcome === 'correct-after-reveal') {
        plyReveal = true;
      }
      if (e.hintUsed) plyHint = true;
      if (e.assisted || e.outcome === 'correct-assisted') plyAssisted = true;
      if (
        e.outcome === 'correct-first-try' ||
        e.outcome === 'correct-after-error' ||
        e.outcome === 'correct-assisted' ||
        e.outcome === 'correct-after-reveal'
      ) {
        plyResolved = true;
      }
    }
    if (plyWrong) wrongLegal += 1;
    if (plyReveal) revealedCount += 1;
    if (plyHint) hintsUsed += 1;
    if (plyAssisted) assistedCorrect += 1;
    if (plyResolved) {
      resolvedUserMoves += 1;
      if (first.firstTrySuccess) firstTryCorrect += 1;
      if (!plyAssisted && !plyReveal && !plyHint) autonomousCorrect += 1;
    }
  }

  return {
    wrongLegal,
    revealedCount,
    hintsUsed,
    assistedCorrect,
    presentedUserMoves: byPly.size,
    resolvedUserMoves,
    firstTryCorrect,
    autonomousCorrect,
    hasEvaluatedPly,
  };
}

function hasFailureSignals(s: {
  wrongLegal: number;
  revealedCount: number;
  hintsUsed: number;
  assistedCorrect: number;
}): boolean {
  return (
    s.wrongLegal > 0 ||
    s.revealedCount > 0 ||
    s.hintsUsed > 0 ||
    s.assistedCorrect > 0
  );
}

/**
 * Build a session view scoped to one line when ply events exist.
 * Without line events on a multi-line session, do not inherit other lines’ errors.
 */
export function sessionSliceForLine(input: LineSessionSlice): OpeningTrainingSession {
  const s = input.session;
  const multiLine = s.lineIds.length > 1;
  const prefer = input.preferLineEvents !== false;
  if (!prefer || input.events.length === 0) {
    if (multiLine && input.events.length === 0) {
      // Cannot attribute session-wide counters to this line.
      return {
        ...s,
        wrongLegal: 0,
        revealedCount: 0,
        hintsUsed: 0,
        assistedCorrect: 0,
        expectedUserMoves: 0,
        presentedUserMoves: 0,
        resolvedUserMoves: 0,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
      };
    }
    return s;
  }
  const sig = lineSignalsFromEvents(input.events);
  return {
    ...s,
    wrongLegal: sig.wrongLegal,
    revealedCount: sig.revealedCount,
    hintsUsed: sig.hintsUsed,
    assistedCorrect: sig.assistedCorrect,
    presentedUserMoves: Math.max(s.presentedUserMoves > 0 ? sig.presentedUserMoves : sig.presentedUserMoves, sig.presentedUserMoves),
    resolvedUserMoves: sig.resolvedUserMoves,
    firstTryCorrect: sig.firstTryCorrect,
    autonomousCorrect: sig.autonomousCorrect,
    // Keep expected from session when single-line; for multi-line use presented.
    expectedUserMoves:
      multiLine && sig.hasEvaluatedPly
        ? Math.max(sig.presentedUserMoves, sig.resolvedUserMoves)
        : s.expectedUserMoves,
  };
}

/**
 * Voluntary interrupt / external abandon without evaluated difficulty signals
 * must not count as a “difficult” presentation (product clarification).
 *
 * - No evaluated move → ignored (not exploitable)
 * - Correct moves only → neutral learning activity (not difficult)
 * - Observed errors → difficult
 */
export function classifyLinePresentation(input: LineSessionSlice): PedagogicalPresentation {
  const scoped = sessionSliceForLine(input);
  const s = scoped;
  const raw = input.session;
  const atIso = raw.endedAtIso || raw.startedAtIso;
  const atMs = Date.parse(atIso) || 0;
  const hasPly = input.events.length > 0;
  const outcome = qualifyOpeningSession({
    session: s,
    requirePlyDetail: raw.exerciseMode === 'play',
    hasPlyEvents: hasPly,
  });

  const interrupted =
    raw.status === 'abandoned' || raw.status === 'interrupted';
  const noEvaluatedMove =
    s.presentedUserMoves <= 0 &&
    s.resolvedUserMoves <= 0 &&
    s.wrongLegal <= 0 &&
    !hasPly;
  const failures = hasFailureSignals(s);

  const voluntaryEmpty = interrupted && noEvaluatedMove && !failures;
  const voluntaryWithCorrectOnly =
    interrupted && !noEvaluatedMove && !failures;

  const insufficientData = outcome === 'insufficient-data' || outcome === 'empty';

  let kind: PedagogicalPresentationKind = 'neutral';
  if (voluntaryEmpty || (insufficientData && !failures)) {
    kind = 'ignored';
  } else if (voluntaryWithCorrectOnly) {
    kind = 'neutral';
  } else if (outcome === 'perfect') {
    kind = 'rca';
  } else if (
    outcome === 'autonomous-with-errors' ||
    outcome === 'assisted' ||
    outcome === 'revealed' ||
    (outcome === 'incomplete' && failures) ||
    (interrupted && failures)
  ) {
    kind = 'difficult';
  } else if (outcome === 'incomplete' && !failures) {
    kind = 'neutral';
  } else {
    kind = 'neutral';
  }

  return {
    sessionId: raw.id,
    atIso,
    atMs,
    kind,
    countsAsIndependentRca: false, // filled by derive pass
    revealed: s.revealedCount > 0,
    assisted: s.assistedCorrect > 0 || s.hintsUsed > 0,
    wrongLegal: s.wrongLegal > 0,
    completed: raw.status === 'completed',
    voluntaryInterrupt: voluntaryEmpty || voluntaryWithCorrectOnly,
    insufficientData,
  };
}
