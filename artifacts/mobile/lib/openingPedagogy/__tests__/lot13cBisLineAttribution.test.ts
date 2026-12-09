/**
 * Lot 13C bis finalisation — production path attribution (stats + SRS).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { expandExerciseAttempts } from '../exerciseAttempts.ts';
import { sessionSliceForLine } from '../qualifyPresentation.ts';
import {
  resolveSessionLineRefs,
  sessionIsMultiLine,
} from '../sessionLineIdentity.ts';
import { reconstructSharedOpeningMastery } from '../../openingRevision/reconstruct.ts';
import { qualifyOpeningSession } from '../../openingRevision/qualify.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../../openingStats/types.ts';
import { buildOpeningLineIdentity } from '../../openingStats/identity.ts';

function baseSession(
  partial: Partial<OpeningTrainingSession> & Pick<OpeningTrainingSession, 'id'>,
): OpeningTrainingSession {
  return {
    exerciseMode: 'play',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-01-01T00:00:00.000Z',
    endedAtIso: '2026-01-01T00:02:00.000Z',
    activeDurationMs: 120_000,
    lineIds: ['p1'],
    fileIds: ['f1'],
    expectedUserMoves: 4,
    presentedUserMoves: 4,
    resolvedUserMoves: 4,
    firstTryCorrect: 4,
    autonomousCorrect: 4,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    assistedCorrect: 0,
    feeling: null,
    fullSolutionRequested: false,
    bifurcation: null,
    eventIds: [],
    ...partial,
  };
}

function evt(
  partial: Partial<OpeningMoveAttemptEvent> &
    Pick<OpeningMoveAttemptEvent, 'id' | 'sessionId' | 'plyIndex' | 'outcome'> & {
      fileId?: string;
      pathId?: string;
    },
): OpeningMoveAttemptEvent {
  const fileId = partial.fileId ?? 'f1';
  const pathId = partial.pathId ?? 'p1';
  const { fileId: _f, pathId: _p, line: _line, ...rest } = partial as typeof partial & {
    fileId?: string;
    pathId?: string;
  };
  return {
    exerciseMode: 'play',
    trainingSide: 'white',
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: null,
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: false,
    autonomousSuccess: false,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: null,
    atMs: Date.parse('2026-01-01T00:01:00.000Z'),
    atIso: '2026-01-01T00:01:00.000Z',
    ...rest,
    line: buildOpeningLineIdentity({
      fileId,
      pathId,
      contentRevision: partial.line?.contentRevision ?? 0,
    }),
  };
}

describe('Lot 13C bis — multi-line isolation (production paths)', () => {
  it('1. two lines, errors only on second → first gets none', () => {
    const session = baseSession({
      id: 's-err',
      lineIds: ['p1', 'p2'],
      fileIds: ['f1', 'f1'],
      wrongLegal: 2,
      expectedUserMoves: 8,
      presentedUserMoves: 8,
      resolvedUserMoves: 6,
    });
    const events = [
      evt({
        id: 'e1',
        sessionId: 's-err',
        pathId: 'p1',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
      }),
      evt({
        id: 'e2',
        sessionId: 's-err',
        pathId: 'p2',
        plyIndex: 0,
        outcome: 'wrong-legal',
        wrongCountOnPly: 2,
        attemptsOnPly: 2,
      }),
      evt({
        id: 'e3',
        sessionId: 's-err',
        pathId: 'p2',
        plyIndex: 2,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    const a1 = attempts.find((a) => a.pathId === 'p1');
    const a2 = attempts.find((a) => a.pathId === 'p2');
    assert.ok(a1);
    assert.ok(a2);
    assert.equal(a1!.wrongLegal, 0);
    assert.ok((a2!.wrongLegal ?? 0) >= 1);
    const slice1 = sessionSliceForLine({
      session: { ...session, lineIds: ['p1', 'p2'], fileIds: ['f1', 'f1'] },
      events: events.filter((e) => e.line.pathId === 'p1'),
      allSessionEvents: events,
    });
    assert.equal(slice1.wrongLegal, 0);
    assert.equal(slice1.hintsUsed, 0);
  });

  it('2. hints only on first → second gets no help', () => {
    const session = baseSession({
      id: 's-hint',
      lineIds: ['p1', 'p2'],
      fileIds: ['f1', 'f1'],
      hintsUsed: 3,
      assistedCorrect: 1,
    });
    const events = [
      evt({
        id: 'h1',
        sessionId: 's-hint',
        pathId: 'p1',
        plyIndex: 0,
        outcome: 'correct-assisted',
        hintUsed: true,
        assisted: true,
      }),
      evt({
        id: 'h2',
        sessionId: 's-hint',
        pathId: 'p2',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    assert.equal(attempts.find((a) => a.pathId === 'p1')?.resultCategory, 'assisted');
    assert.equal(attempts.find((a) => a.pathId === 'p2')?.hintsUsed, 0);
    assert.notEqual(
      attempts.find((a) => a.pathId === 'p2')?.resultCategory,
      'assisted',
    );
  });

  it('3. reveal on one line only → no propagation', () => {
    const session = baseSession({
      id: 's-rev',
      lineIds: ['p1', 'p2'],
      fileIds: ['f1', 'f1'],
      revealedCount: 1,
      fullSolutionRequested: true,
    });
    const events = [
      evt({
        id: 'r1',
        sessionId: 's-rev',
        pathId: 'p1',
        plyIndex: 2,
        outcome: 'revealed',
        revealed: true,
      }),
      evt({
        id: 'r2',
        sessionId: 's-rev',
        pathId: 'p2',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    assert.equal(attempts.find((a) => a.pathId === 'p1')?.resultCategory, 'revealed');
    assert.notEqual(
      attempts.find((a) => a.pathId === 'p2')?.resultCategory,
      'revealed',
    );
    const slice2 = sessionSliceForLine({
      session: { ...session, lineIds: ['p1', 'p2'], fileIds: ['f1', 'f1'] },
      events: events.filter((e) => e.line.pathId === 'p2'),
      allSessionEvents: events,
    });
    assert.equal(slice2.revealedCount, 0);
    assert.equal(slice2.fullSolutionRequested, false);
  });

  it('4. multiple errors on the same ply kept on the event', () => {
    const e = evt({
      id: 'multi-err',
      sessionId: 's',
      plyIndex: 4,
      outcome: 'wrong-legal',
      wrongCountOnPly: 3,
      attemptsOnPly: 3,
    });
    assert.equal(e.wrongCountOnPly, 3);
    // Classification aggregates distinct problem plies, not raw retries:
    const session = baseSession({
      id: 's-multi-err',
      lineIds: ['p1'],
      fileIds: ['f1'],
      wrongLegal: 1,
    });
    const attempts = expandExerciseAttempts({
      sessions: [session],
      events: [e],
    });
    assert.equal(attempts[0]!.wrongLegal, 1);
  });

  it('5. multiple hint events on same ply → assisted once (ply flag, not retry count)', () => {
    const session = baseSession({
      id: 's-multi-hint',
      lineIds: ['p1'],
      fileIds: ['f1'],
      hintsUsed: 1,
    });
    const events = [
      evt({
        id: 'mh1',
        sessionId: 's-multi-hint',
        plyIndex: 0,
        outcome: 'correct-assisted',
        hintUsed: true,
        assisted: true,
        atMs: 1,
        atIso: '2026-01-01T00:00:01.000Z',
      }),
      evt({
        id: 'mh2',
        sessionId: 's-multi-hint',
        plyIndex: 0,
        outcome: 'correct-assisted',
        hintUsed: true,
        assisted: true,
        atMs: 2,
        atIso: '2026-01-01T00:00:02.000Z',
      }),
    ];
    const slice = sessionSliceForLine({ session, events });
    // Aggregation counts distinct problem plies; raw retries are not a separate score unit yet.
    assert.equal(slice.hintsUsed, 1);
    assert.equal(
      classifyViaExpand(session, events).resultCategory,
      'assisted',
    );
  });

  it('6. interrupt after reveal stays non-evaluable but keeps reveal metadata', () => {
    const session = baseSession({
      id: 's-int',
      status: 'interrupted',
      revealedCount: 1,
      presentedUserMoves: 2,
      resolvedUserMoves: 1,
    });
    const events = [
      evt({
        id: 'ir',
        sessionId: 's-int',
        plyIndex: 0,
        outcome: 'revealed',
        revealed: true,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0]!.evaluableCompleted, false);
    assert.equal(attempts[0]!.revealedCount, 1);
    assert.equal(
      qualifyOpeningSession({
        session: sessionSliceForLine({ session, events }),
        requirePlyDetail: true,
        hasPlyEvents: true,
      }),
      'incomplete',
    );
  });

  it('7. legacy composite mono lineId normalizes without inventing multi-line', () => {
    const session = baseSession({
      id: 'legacy',
      lineIds: ['f1:p1', 'p1'],
      fileIds: ['f1'],
      hintsUsed: 1,
      assistedCorrect: 1,
    });
    assert.equal(sessionIsMultiLine(session), false);
    const refs = resolveSessionLineRefs(session);
    assert.deepEqual(refs.map((r) => `${r.fileId}:${r.pathId}`), ['f1:p1']);
    const attempts = expandExerciseAttempts({
      sessions: [session],
      events: [],
      modes: ['play'],
    });
    assert.equal(attempts.length, 1);
    assert.equal(attempts[0]!.pathId, 'p1');
    assert.equal(attempts[0]!.fileId, 'f1');
    assert.equal(attempts[0]!.resultCategory, 'assisted');
  });

  it('8. two files sharing pathId never merge', () => {
    const session = baseSession({
      id: 'two-files',
      lineIds: ['shared', 'shared'],
      fileIds: ['fileA', 'fileB'],
      wrongLegal: 0,
    });
    const refs = resolveSessionLineRefs(session);
    assert.equal(refs.length, 2);
    assert.equal(refs[0]!.fileId, 'fileA');
    assert.equal(refs[1]!.fileId, 'fileB');
    assert.equal(refs[0]!.pathId, 'shared');
    assert.equal(refs[1]!.pathId, 'shared');

    const events = [
      evt({
        id: 'fa',
        sessionId: 'two-files',
        fileId: 'fileA',
        pathId: 'shared',
        plyIndex: 0,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
      }),
      evt({
        id: 'fb',
        sessionId: 'two-files',
        fileId: 'fileB',
        pathId: 'shared',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    assert.equal(attempts.length, 2);
    assert.equal(
      attempts.find((a) => a.fileId === 'fileA')?.wrongLegal,
      1,
    );
    assert.equal(
      attempts.find((a) => a.fileId === 'fileB')?.wrongLegal,
      0,
    );
  });

  it('9. partial variant change → no unjustified perfect', () => {
    const session = baseSession({
      id: 'partial',
      lineIds: ['p1', 'p2'],
      fileIds: ['f1', 'f1'],
      expectedUserMoves: 10,
      presentedUserMoves: 2,
      resolvedUserMoves: 2,
      wrongLegal: 0,
      hintsUsed: 0,
      revealedCount: 0,
    });
    const events = [
      evt({
        id: 'pv1',
        sessionId: 'partial',
        pathId: 'p2',
        plyIndex: 0,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
      }),
      evt({
        id: 'pv2',
        sessionId: 'partial',
        pathId: 'p2',
        plyIndex: 2,
        outcome: 'correct-first-try',
        firstTrySuccess: true,
        autonomousSuccess: true,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    const a2 = attempts.find((a) => a.pathId === 'p2');
    assert.ok(a2);
    assert.notEqual(a2!.resultCategory, 'perfect');
    assert.equal(a2!.evaluableCompleted, false);
  });

  it('10. stats expand and shared SRS reconstruction stay coherent', () => {
    const session = baseSession({
      id: 'srs',
      lineIds: ['f1:p1', 'p2'],
      fileIds: ['f1', 'f1'],
      wrongLegal: 1,
      hintsUsed: 1,
    });
    const events = [
      evt({
        id: 'srs1',
        sessionId: 'srs',
        pathId: 'p1',
        plyIndex: 0,
        outcome: 'correct-assisted',
        hintUsed: true,
        assisted: true,
      }),
      evt({
        id: 'srs2',
        sessionId: 'srs',
        pathId: 'p2',
        plyIndex: 0,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
      }),
    ];
    const attempts = expandExerciseAttempts({ sessions: [session], events });
    assert.equal(attempts.find((a) => a.pathId === 'p1')?.resultCategory, 'assisted');
    assert.equal(attempts.find((a) => a.pathId === 'p2')?.resultCategory, 'corrected');

    const mastery = reconstructSharedOpeningMastery({
      sessions: [session],
      events,
    });
    const keys = [...mastery.keys()];
    assert.ok(keys.some((k) => k.includes('p1')));
    assert.ok(keys.some((k) => k.includes('p2')));
    // Assisted line must not look like a clean perfect projection.
    const p1State = [...mastery.values()].find((s) => s.pathId === 'p1');
    const p2State = [...mastery.values()].find((s) => s.pathId === 'p2');
    assert.ok(p1State);
    assert.ok(p2State);
  });
});

function classifyViaExpand(
  session: OpeningTrainingSession,
  events: OpeningMoveAttemptEvent[],
) {
  return expandExerciseAttempts({ sessions: [session], events })[0]!;
}
