import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { OpeningStatsStore } from '../../openingStats/OpeningStatsStore.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../openingStats/types.ts';
import { buildAttemptDetail } from '../attemptErrors.ts';
import { classifyExerciseResult } from '../exerciseOutcome.ts';

function session(partial: Partial<OpeningTrainingSession> & { id: string }): OpeningTrainingSession {
  return {
    exerciseMode: 'play',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2026-12-03T10:00:00.000Z',
    endedAtIso: '2026-12-03T10:05:00.000Z',
    activeDurationMs: 60_000,
    lineIds: ['path-a'],
    fileIds: ['file-a'],
    expectedUserMoves: 4,
    presentedUserMoves: 4,
    resolvedUserMoves: 4,
    firstTryCorrect: 3,
    autonomousCorrect: 3,
    assistedCorrect: 0,
    wrongLegal: 1,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

describe('attempt detail + feeling persistence', () => {
  it('rebuilds wrong/expected SANs when proposedSan is present', () => {
    const s = session({ id: 's1' });
    const events: OpeningMoveAttemptEvent[] = [
      {
        id: 'e1',
        sessionId: 's1',
        line: {
          fileId: 'file-a',
          pathId: 'path-a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'play',
        trainingSide: 'white',
        plyIndex: 2,
        fenBefore: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        expectedSan: 'c5',
        proposedSan: 'e5',
        attemptsOnPly: 1,
        wrongCountOnPly: 1,
        firstTrySuccess: false,
        autonomousSuccess: false,
        assisted: false,
        revealed: false,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'wrong-legal',
        atMs: 1,
        atIso: '2026-12-03T10:01:00.000Z',
      },
    ];
    const detail = buildAttemptDetail({
      session: s,
      events,
      fileId: 'file-a',
      pathId: 'path-a',
      pathSans: ['e4', 'c5', 'Nf3'],
    });
    assert.ok(detail);
    assert.equal(detail!.errors.length, 1);
    assert.equal(detail!.errors[0]!.incorrectSans[0], 'e5');
    assert.equal(detail!.errors[0]!.expectedSan, 'c5');
    assert.equal(detail!.resultCategory, 'corrected');
  });

  it('marks legacy attempts without proposedSan as detailUnavailable', () => {
    const s = session({ id: 's2', wrongLegal: 1 });
    const detail = buildAttemptDetail({
      session: s,
      events: [],
      fileId: 'file-a',
      pathId: 'path-a',
    });
    assert.ok(detail);
    assert.equal(detail!.legacyDetailLimited, true);
  });

  it('keeps wrong moves, missed positions and full-solution distinct', () => {
    const s = session({
      id: 's3',
      wrongLegal: 3,
      revealedCount: 1,
      fullSolutionRequested: true,
    });
    const events: OpeningMoveAttemptEvent[] = [
      {
        id: 'e1',
        sessionId: 's3',
        line: {
          fileId: 'file-a',
          pathId: 'path-a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'play',
        trainingSide: 'white',
        plyIndex: 2,
        fenBefore: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
        expectedSan: 'c5',
        proposedSan: 'e5',
        attemptsOnPly: 2,
        wrongCountOnPly: 2,
        firstTrySuccess: false,
        autonomousSuccess: false,
        assisted: false,
        revealed: false,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'wrong-legal',
        atMs: 1,
        atIso: '2026-12-03T10:01:00.000Z',
      },
      {
        id: 'e2',
        sessionId: 's3',
        line: {
          fileId: 'file-a',
          pathId: 'path-a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'play',
        trainingSide: 'white',
        plyIndex: 4,
        fenBefore: null,
        expectedSan: 'd6',
        proposedSan: 'd5',
        attemptsOnPly: 1,
        wrongCountOnPly: 1,
        firstTrySuccess: false,
        autonomousSuccess: false,
        assisted: false,
        revealed: true,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'revealed',
        atMs: 2,
        atIso: '2026-12-03T10:02:00.000Z',
      },
    ];
    const detail = buildAttemptDetail({
      session: s,
      events,
      fileId: 'file-a',
      pathId: 'path-a',
      pathSans: ['e4', 'c5', 'Nf3', 'd6', 'd4'],
    });
    assert.ok(detail);
    assert.equal(detail!.wrongLegal, 3);
    assert.equal(detail!.revealedCount, 1);
    assert.equal(detail!.fullSolutionRequested, true);
    assert.equal(detail!.errors.length, 2);
    assert.equal(detail!.resultCategory, 'revealed');
  });

  it('does not show NaN when fullSolutionRequested is undefined (historical)', () => {
    // Product bug vc20 review: Coups révélés → NaN via Number(undefined).
    const s = session({
      id: 'hist-nan',
      exerciseMode: 'play',
      wrongLegal: 1,
      revealedCount: 0,
      fullSolutionRequested: undefined,
    });
    const detail = buildAttemptDetail({
      session: s,
      events: [],
      fileId: 'file-a',
      pathId: 'path-a',
    });
    assert.ok(detail);
    assert.equal(detail!.revealedCount, 0);
    assert.equal(Number.isNaN(detail!.revealedCount as number), false);
    assert.equal(detail!.fullSolutionRequested, null);
  });

  it('keeps revealedCount null when the ledger field is invalid and no events exist', () => {
    const s = session({
      id: 'invalid-reveals',
      revealedCount: Number.NaN as unknown as number,
      fullSolutionRequested: null,
    });
    const detail = buildAttemptDetail({
      session: s,
      events: [],
      fileId: 'file-a',
      pathId: 'path-a',
    });
    assert.ok(detail);
    assert.equal(detail!.revealedCount, null);
  });

  it('uses observed event reveals when session.revealedCount is invalid', () => {
    const s = session({
      id: 'obs-reveals',
      revealedCount: Number.NaN as unknown as number,
      status: 'interrupted',
      presentedUserMoves: 2,
      resolvedUserMoves: 1,
      wrongLegal: 0,
    });
    const events: OpeningMoveAttemptEvent[] = [
      {
        id: 'r1',
        sessionId: 'obs-reveals',
        line: {
          fileId: 'file-a',
          pathId: 'path-a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'play',
        trainingSide: 'white',
        plyIndex: 0,
        fenBefore: null,
        expectedSan: 'e4',
        proposedSan: null,
        attemptsOnPly: 1,
        wrongCountOnPly: 0,
        firstTrySuccess: false,
        autonomousSuccess: false,
        assisted: false,
        revealed: true,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'revealed',
        atMs: 1,
        atIso: '2026-12-03T10:01:00.000Z',
      },
    ];
    const detail = buildAttemptDetail({
      session: s,
      events,
      fileId: 'file-a',
      pathId: 'path-a',
    });
    assert.ok(detail);
    assert.equal(detail!.revealedCount, 1);
  });

  it('subtracts full-solution only when explicitly requested on play/review', () => {
    const s = session({
      id: 'full-sol-play',
      exerciseMode: 'play',
      revealedCount: 2,
      fullSolutionRequested: true,
    });
    const events: OpeningMoveAttemptEvent[] = [
      {
        id: 'rev',
        sessionId: 'full-sol-play',
        line: {
          fileId: 'file-a',
          pathId: 'path-a',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'play',
        trainingSide: 'white',
        plyIndex: 0,
        fenBefore: null,
        expectedSan: 'e4',
        proposedSan: null,
        attemptsOnPly: 1,
        wrongCountOnPly: 0,
        firstTrySuccess: false,
        autonomousSuccess: false,
        assisted: false,
        revealed: true,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'revealed',
        atMs: 1,
        atIso: '2026-12-03T10:01:00.000Z',
      },
    ];
    const detail = buildAttemptDetail({
      session: s,
      events,
      fileId: 'file-a',
      pathId: 'path-a',
    });
    assert.ok(detail);
    assert.equal(detail!.revealedCount, 1);
    assert.equal(detail!.fullSolutionRequested, true);
  });

  it('feeling patch does not change objective category', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const s = session({ id: 'feel-1' });
    await store.appendSession(s, []);
    const before = classifyExerciseResult({
      session: s,
      requirePlyDetail: false,
      hasPlyEvents: true,
    }).category;
    assert.equal(before, 'corrected');
    assert.equal((await store.loadAll()).sessions[0]?.feeling ?? null, null);
    assert.equal(await store.patchSessionMeta('feel-1', { feeling: 'hard' }), true);
    const ok = await store.patchSessionMeta('feel-1', { feeling: 'comfortable' });
    assert.equal(ok, true);
    const { sessions } = await new OpeningStatsStore(storage).loadAll();
    assert.equal(sessions.length, 1);
    const loaded = sessions.find((x) => x.id === 'feel-1')!;
    assert.equal(loaded.feeling, 'comfortable');
    assert.equal(
      classifyExerciseResult({
        session: loaded,
        requirePlyDetail: false,
        hasPlyEvents: true,
      }).category,
      'corrected',
    );
  });
});
