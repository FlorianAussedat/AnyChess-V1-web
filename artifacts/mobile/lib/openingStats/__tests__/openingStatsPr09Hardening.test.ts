/**
 * PR09 — multi-line session reset + ledger soft limits.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  OpeningStatsStore,
  applyTombstonesToSessions,
  projectSessionAfterTombstones,
  openingStatsBatchKey,
} from '../index.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningTrainingSession,
} from '../types.ts';
import {
  reconstructAdaptiveMastery,
  adaptiveStateKey,
} from '../../openingRevision/reconstruct.ts';
import {
  OPENING_STATS_SOFT_MAX_EVENTS,
  isOpeningStatsBatchPartKey,
  openingStatsBatchPartKey,
  shouldShardOpeningStatsBatch,
} from '../softLimits.ts';

function session(
  partial: Partial<OpeningTrainingSession> &
    Pick<OpeningTrainingSession, 'id' | 'lineIds' | 'fileIds'>,
): OpeningTrainingSession {
  return {
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2024-06-01T10:00:00.000Z',
    endedAtIso: '2024-06-01T10:05:00.000Z',
    activeDurationMs: 60_000,
    expectedUserMoves: 3,
    presentedUserMoves: 3,
    resolvedUserMoves: 3,
    firstTryCorrect: 3,
    autonomousCorrect: 3,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

function event(input: {
  id: string;
  sessionId: string;
  fileId: string;
  pathId: string;
  outcome?: OpeningMoveAttemptEvent['outcome'];
}): OpeningMoveAttemptEvent {
  const ok = !input.outcome || input.outcome === 'correct-first-try';
  return {
    id: input.id,
    sessionId: input.sessionId,
    line: {
      fileId: input.fileId,
      pathId: input.pathId,
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    plyIndex: 0,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: 'e4',
    attemptsOnPly: 1,
    wrongCountOnPly: ok ? 0 : 1,
    firstTrySuccess: ok,
    autonomousSuccess: ok,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: 400,
    outcome: input.outcome ?? 'correct-first-try',
    atMs: Date.parse('2024-06-01T10:01:00.000Z'),
    atIso: '2024-06-01T10:01:00.000Z',
  };
}

describe('PR09 multi-line session reset', () => {
  it('keeps A and C when B is reset in a shared session', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const multi = session({
      id: 's-multi',
      lineIds: ['A', 'B', 'C'],
      fileIds: ['f', 'f', 'f'],
      eventIds: ['eA', 'eB', 'eC'],
    });
    const events = [
      event({ id: 'eA', sessionId: 's-multi', fileId: 'f', pathId: 'A' }),
      event({
        id: 'eB',
        sessionId: 's-multi',
        fileId: 'f',
        pathId: 'B',
        outcome: 'wrong-legal',
      }),
      event({ id: 'eC', sessionId: 's-multi', fileId: 'f', pathId: 'C' }),
    ];
    await store.appendSession(multi, events);

    await store.reset({ scope: 'line', fileId: 'f', pathId: 'B' });
    const visible = await store.loadAll();
    assert.equal(visible.sessions.length, 1);
    assert.deepEqual(visible.sessions[0]!.lineIds, ['A', 'C']);
    assert.ok(visible.events.every((e) => e.line.pathId !== 'B'));
    assert.ok(visible.events.some((e) => e.line.pathId === 'A'));
    assert.ok(visible.events.some((e) => e.line.pathId === 'C'));

    const mastery = reconstructAdaptiveMastery({
      sessions: visible.sessions,
      events: visible.events,
      modes: ['recite-line'],
    });
    assert.ok(mastery.has(adaptiveStateKey('f', 'A', 'recite-line', 0)));
    assert.ok(mastery.has(adaptiveStateKey('f', 'C', 'recite-line', 0)));
    assert.equal(mastery.has(adaptiveStateKey('f', 'B', 'recite-line', 0)), false);
  });

  it('hides a dedicated single-line session on line reset', () => {
    const s = session({ id: 's1', lineIds: ['B'], fileIds: ['f'] });
    const projected = projectSessionAfterTombstones(s, [
      {
        id: 't1',
        scope: 'line',
        fileId: 'f',
        pathId: 'B',
        atIso: '2024-06-02T00:00:00.000Z',
      },
    ]);
    assert.equal(projected, null);
  });

  it('folder reset keeps lines outside the folder in a mixed session', () => {
    const s = session({
      id: 's2',
      lineIds: ['in', 'out'],
      fileIds: ['fIn', 'fOut'],
    });
    const folderLineKeys = new Map([['fold', new Set(['fIn:in'])]]);
    const out = applyTombstonesToSessions(
      [s],
      [
        {
          id: 't-fold',
          scope: 'folder',
          folderId: 'fold',
          atIso: '2024-06-02T00:00:00.000Z',
        },
      ],
      folderLineKeys,
    );
    assert.equal(out.length, 1);
    assert.deepEqual(out[0]!.lineIds, ['out']);
  });
});

describe('PR09 ledger soft limits', () => {
  it('exposes soft-max constants and part key helpers', () => {
    assert.ok(OPENING_STATS_SOFT_MAX_EVENTS >= 5000);
    assert.equal(shouldShardOpeningStatsBatch({ eventCount: 100 }), false);
    assert.equal(
      shouldShardOpeningStatsBatch({ eventCount: OPENING_STATS_SOFT_MAX_EVENTS }),
      true,
    );
    assert.match(openingStatsBatchKey('2024-06'), /2024-06/);
    assert.equal(openingStatsBatchPartKey('2024-06', 2), 'anychess.openingStats.batch.2024-06.p2.v1');
    assert.equal(isOpeningStatsBatchPartKey(openingStatsBatchPartKey('2024-06', 0)), true);
  });
});
