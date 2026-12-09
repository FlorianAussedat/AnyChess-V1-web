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
import { sessionIsMultiLine } from './sessionLineIdentity.ts';

export type LineSessionSlice = {
  session: OpeningTrainingSession;
  events: readonly OpeningMoveAttemptEvent[];
  /**
   * When true, prefer event-derived counters for this line and ignore other
   * lines’ contribution to the session aggregates.
   */
  preferLineEvents?: boolean;
  /**
   * Explicit per-line expected user moves (from repertoire / pathSans).
   * When set, overrides multi-line completeness heuristics.
   */
  lineExpectedUserMoves?: number;
  /**
   * All ply events for the session (any line). Used to corroborate whether a
   * multi-line session’s expected total matches the sum of per-line presented
   * counts — never invent line length from this line’s presented plies alone.
   */
  allSessionEvents?: readonly OpeningMoveAttemptEvent[];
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
 *
 * Mono-line: may recover reliable session-level help/reveal counters when ply
 * events omit legacy hint flags.
 * Multi-line: use ONLY events attributable to this line — never Math.max with
 * session globals (that re-contaminates sibling lines).
 * Ambiguous / no line events on multi-line: zero counters; do not invent.
 */
export function sessionSliceForLine(input: LineSessionSlice): OpeningTrainingSession {
  const s = input.session;
  const multiLine = sessionIsMultiLine(s);
  const prefer = input.preferLineEvents !== false;
  if (!prefer || input.events.length === 0) {
    if (multiLine) {
      // Cannot attribute session-wide counters to this line.
      return {
        ...s,
        wrongLegal: 0,
        revealedCount: 0,
        hintsUsed: 0,
        assistedCorrect: 0,
        fullSolutionRequested: false,
        expectedUserMoves: 0,
        presentedUserMoves: 0,
        resolvedUserMoves: 0,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
      };
    }
    // Mono-line: session counters are the only SoT when events are missing.
    return s;
  }
  const sig = lineSignalsFromEvents(input.events);
  const fromEvents = Math.max(sig.presentedUserMoves, sig.resolvedUserMoves);

  if (multiLine) {
    // Strict line isolation — event SoT only.
    const lineReveal =
      sig.revealedCount > 0 ||
      input.events.some(
        (e) =>
          e.revealed ||
          e.outcome === 'revealed' ||
          e.outcome === 'correct-after-reveal',
      );
    return {
      ...s,
      wrongLegal: sig.wrongLegal,
      revealedCount: sig.revealedCount,
      hintsUsed: sig.hintsUsed,
      assistedCorrect: sig.assistedCorrect,
      // fullSolutionRequested is session-wide — only keep when this line shows reveal.
      fullSolutionRequested: lineReveal ? s.fullSolutionRequested : false,
      presentedUserMoves: sig.presentedUserMoves,
      resolvedUserMoves: sig.resolvedUserMoves,
      firstTryCorrect: sig.firstTryCorrect,
      autonomousCorrect: sig.autonomousCorrect,
      expectedUserMoves: resolveLineExpectedUserMoves({
        session: s,
        multiLine: true,
        hasEvaluatedPly: sig.hasEvaluatedPly,
        fromEvents,
        lineExpectedUserMoves: input.lineExpectedUserMoves,
        allSessionEvents: input.allSessionEvents,
      }),
    };
  }

  // Mono-line: recover session help flags wiped by incomplete event writers.
  return {
    ...s,
    wrongLegal: Math.max(s.wrongLegal, sig.wrongLegal),
    revealedCount: Math.max(s.revealedCount, sig.revealedCount),
    hintsUsed: Math.max(s.hintsUsed, sig.hintsUsed),
    assistedCorrect: Math.max(s.assistedCorrect, sig.assistedCorrect),
    fullSolutionRequested: Boolean(s.fullSolutionRequested),
    presentedUserMoves: Math.max(
      s.presentedUserMoves > 0 ? sig.presentedUserMoves : sig.presentedUserMoves,
      sig.presentedUserMoves,
    ),
    resolvedUserMoves: Math.max(sig.resolvedUserMoves, 0),
    firstTryCorrect: sig.firstTryCorrect,
    autonomousCorrect: sig.autonomousCorrect,
    expectedUserMoves: resolveLineExpectedUserMoves({
      session: s,
      multiLine: false,
      hasEvaluatedPly: sig.hasEvaluatedPly,
      fromEvents,
      lineExpectedUserMoves: input.lineExpectedUserMoves,
      allSessionEvents: input.allSessionEvents,
    }),
  };
}

/**
 * Multi-line sessions must not treat “all presented plies resolved” as proof
 * that the whole repertoire line was evaluated (e.g. 2/10 successful plies).
 */
export function resolveLineExpectedUserMoves(input: {
  session: OpeningTrainingSession;
  multiLine: boolean;
  hasEvaluatedPly: boolean;
  fromEvents: number;
  lineExpectedUserMoves?: number;
  allSessionEvents?: readonly OpeningMoveAttemptEvent[];
}): number {
  const explicit = input.lineExpectedUserMoves;
  if (typeof explicit === 'number' && Number.isFinite(explicit) && explicit > 0) {
    return Math.floor(explicit);
  }
  if (!input.multiLine || !input.hasEvaluatedPly) {
    return input.session.expectedUserMoves;
  }
  const fromEvents = Math.max(0, input.fromEvents);
  const sessionExpected = Math.max(0, input.session.expectedUserMoves);
  // Session expected equals this line’s observed ply count — typical for short
  // lines / sessions already scoped to that length.
  if (sessionExpected > 0 && sessionExpected === fromEvents) {
    return fromEvents;
  }
  // Corroborate completeness: every line in the session has ply activity and
  // the sum of per-line presented counts equals the session expected total.
  const allEvents = input.allSessionEvents;
  if (allEvents && allEvents.length > 0 && sessionExpected > 0) {
    const byLine = new Map<string, OpeningMoveAttemptEvent[]>();
    for (const event of allEvents) {
      const key = `${event.line.fileId}:${event.line.pathId}`;
      const list = byLine.get(key) ?? [];
      list.push(event);
      byLine.set(key, list);
    }
    const lineKeys = input.session.lineIds.map(
      (pathId, i) =>
        `${input.session.fileIds[i] ?? input.session.fileIds[0] ?? ''}:${pathId}`,
    );
    const everyLineHasEvents = lineKeys.every((key) => (byLine.get(key)?.length ?? 0) > 0);
    if (everyLineHasEvents) {
      let totalPresented = 0;
      for (const key of lineKeys) {
        totalPresented += lineSignalsFromEvents(byLine.get(key) ?? []).presentedUserMoves;
      }
      if (totalPresented === sessionExpected) {
        return fromEvents;
      }
    }
  }
  // Cannot prove the true line length — expect more than resolved so qualify
  // returns incomplete rather than inventing a perfect.
  if (sessionExpected > fromEvents) {
    return sessionExpected;
  }
  return fromEvents + 1;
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
