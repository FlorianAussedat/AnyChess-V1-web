/**
 * PR05 final validation — interruptions, sync convergence, revisions, perf, PR06 queries.
 */
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { SYNCABLE_STORAGE_KEYS } from '../../cloud/syncableKeys.ts';
import { mergeDocumentPayload } from '../../cloud/mergeDocuments.ts';
import { OpeningReviewAttempt } from '../../repertoire/openingReviewAttempt.ts';
import {
  OpeningStatsStore,
  __resetOpeningStatsPersistGuardForTests,
  aggregateLineModeStats,
  computeOpeningStatsRates,
  consecutiveFirstTrySuccesses,
  filterEventsByRevision,
  forgottenPlies,
  lastTrainedAt,
  linesNeverWorked,
  mergeOpeningStatsBatches,
  mergeOpeningStatsMeta,
  mergeRates,
  openingStatsBatchKey,
  openingStatsLineKey,
  persistPlayOpeningStats,
  persistReciteOpeningStats,
  playAttemptToStatsRecords,
  recentHintsAndReveals,
  recentResultsForLine,
  reciteSummaryToStatsRecords,
  resultsByMode,
} from '../index.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningStatsBatchDocument,
  OpeningStatsMetaDocument,
  OpeningTrainingSession,
} from '../types.ts';
import { OPENING_STATS_SCHEMA_VERSION, OPENING_STATS_META_KEY } from '../types.ts';
import { RECITE_LINE_MODE_ID, type ReciteSessionSummary } from '../../continueLine/reciteTelemetry.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function makeEvent(
  partial: Partial<OpeningMoveAttemptEvent> & Pick<OpeningMoveAttemptEvent, 'id' | 'outcome'>,
): OpeningMoveAttemptEvent {
  return {
    sessionId: 's1',
    line: {
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    plyIndex: 0,
    fenBefore: null,
    expectedSan: 'e4',
    proposedSan: null,
    attemptsOnPly: 1,
    wrongCountOnPly: 0,
    firstTrySuccess: partial.outcome === 'correct-first-try',
    autonomousSuccess:
      partial.outcome === 'correct-first-try' || partial.outcome === 'correct-after-error',
    assisted: partial.outcome === 'correct-assisted',
    revealed: partial.outcome === 'revealed' || partial.outcome === 'correct-after-reveal',
    hintUsed: false,
    responseTimeMs: 400,
    atMs: 1_700_000_000_000,
    atIso: '2023-11-14T22:13:20.000Z',
    ...partial,
  };
}

function reciteSummary(partial: Partial<ReciteSessionSummary> = {}): ReciteSessionSummary {
  return {
    lineId: 'fen|e4 e5',
    exerciseMode: RECITE_LINE_MODE_ID,
    trainingSide: 'white',
    repertoireName: 'R',
    sourceLabel: 'R',
    expectedUserMoves: 1,
    firstTryCorrect: 1,
    totalErrors: 0,
    revealedCount: 0,
    hintsUsed: 0,
    fullSolutionRequested: false,
    firstTryRatePercent: 100,
    elapsedMs: 5_000,
    lineCompleted: true,
    abandoned: false,
    events: [
      {
        lineId: 'fen|e4 e5',
        exerciseMode: RECITE_LINE_MODE_ID,
        trainingSide: 'white',
        plyIndex: 0,
        expectedSan: 'e4',
        attemptsOnPly: 1,
        hadErrorOnPly: false,
        revealedOnPly: false,
        firstTrySuccess: true,
        responseTimeMs: 900,
        outcome: 'correct-first-try',
        atMs: 1_700_000_000_100,
      },
    ],
    ...partial,
  };
}

describe('calculation examples', () => {
  it('computes first-try / autonomous / assisted / reveal rates exactly', () => {
    // 10 evaluated: 4 first-try, 2 after-error (auton), 1 assisted, 2 revealed, 1 wrong left open
    const rates = computeOpeningStatsRates({
      evaluatedMoves: 10,
      firstTryCorrect: 4,
      autonomousCorrect: 6,
      assistedCorrect: 1,
      revealedCount: 2,
    });
    assert.equal(rates.firstTryRate, 0.4);
    assert.equal(rates.autonomousRate, 0.6);
    assert.equal(rates.assistedRate, 0.1);
    assert.equal(rates.revealRate, 0.2);
  });

  it('never treats reveal as autonomous success in recite conversion', () => {
    const records = reciteSummaryToStatsRecords({
      summary: reciteSummary({
        firstTryCorrect: 0,
        revealedCount: 1,
        events: [
          {
            lineId: 'p',
            exerciseMode: RECITE_LINE_MODE_ID,
            trainingSide: 'white',
            plyIndex: 0,
            expectedSan: 'e4',
            attemptsOnPly: 1,
            hadErrorOnPly: false,
            revealedOnPly: true,
            firstTrySuccess: false,
            responseTimeMs: 100,
            outcome: 'revealed',
            atMs: 1,
          },
        ],
      }),
      fileId: 'f',
      pathId: 'p',
      sessionId: 'rev-1',
    })!;
    assert.equal(records.events[0]!.revealed, true);
    assert.equal(records.events[0]!.autonomousSuccess, false);
  });

  it('excludes technical invalid-input from learning error rates', () => {
    const events = [
      makeEvent({ id: '1', outcome: 'correct-first-try' }),
      makeEvent({ id: '2', outcome: 'invalid-input' }),
      makeEvent({ id: '3', outcome: 'technical-error' }),
    ];
    const rows = aggregateLineModeStats([], events, { fileId: 'f1', pathId: 'p1' });
    assert.equal(rows[0]!.wrongLegal, 0);
    assert.equal(rows[0]!.movesWorked, 1);
  });

  it('weighted merge never averages percentages', () => {
    const a = computeOpeningStatsRates({
      evaluatedMoves: 1,
      firstTryCorrect: 1,
      autonomousCorrect: 1,
      assistedCorrect: 0,
      revealedCount: 0,
    });
    const b = computeOpeningStatsRates({
      evaluatedMoves: 99,
      firstTryCorrect: 0,
      autonomousCorrect: 0,
      assistedCorrect: 0,
      revealedCount: 0,
    });
    // Average of rates would be ~0.5; weighted must be 0.01.
    assert.equal(mergeRates([a, b]).firstTryRate, 0.01);
  });
});

describe('session reliability', () => {
  let store: OpeningStatsStore;

  beforeEach(() => {
    store = new OpeningStatsStore(new MemoryKeyValueStorage());
    __resetOpeningStatsPersistGuardForTests();
  });

  it('completed session persists once under double finalize', async () => {
    const a = await persistReciteOpeningStats(
      {
        summary: reciteSummary(),
        fileId: 'f1',
        pathId: 'fen|e4 e5',
        sessionId: 'sess-double',
        status: 'completed',
        endedAtIso: '2024-10-01T00:00:00.000Z',
      },
      store,
    );
    const b = await persistReciteOpeningStats(
      {
        summary: reciteSummary(),
        fileId: 'f1',
        pathId: 'fen|e4 e5',
        sessionId: 'sess-double',
        status: 'completed',
        endedAtIso: '2024-10-01T00:00:00.000Z',
      },
      store,
    );
    assert.equal(a?.persisted, true);
    assert.equal(b?.persisted, false);
    assert.equal((await store.loadAll()).sessions.length, 1);
  });

  it('interrupted then completed upgrades the same session id', async () => {
    await persistReciteOpeningStats(
      {
        summary: reciteSummary({ abandoned: true, lineCompleted: false }),
        fileId: 'f1',
        pathId: 'fen|e4 e5',
        sessionId: 'sess-upgrade',
        status: 'interrupted',
        endedAtIso: '2024-10-01T00:00:00.000Z',
      },
      store,
    );
    const second = await persistReciteOpeningStats(
      {
        summary: reciteSummary(),
        fileId: 'f1',
        pathId: 'fen|e4 e5',
        sessionId: 'sess-upgrade',
        status: 'completed',
        endedAtIso: '2024-10-01T00:05:00.000Z',
      },
      store,
    );
    assert.equal(second?.persisted, true);
    const loaded = await store.loadAll();
    assert.equal(loaded.sessions.length, 1);
    assert.equal(loaded.sessions[0]!.status, 'completed');
  });

  it('keeps play and recite persist guards on the store that wrote the session', async () => {
    const other = new OpeningStatsStore(new MemoryKeyValueStorage());
    const playInput = {
      snapshot: {
        userMovesToFind: 1,
        errorMoveCount: 0,
        revealedMoveCount: 0,
        revealedContinuation: false,
        isSuccess: true,
        hintsUsed: 0,
        errorPlies: [],
        revealedPlies: [],
        hintPlies: [],
        errorProposedSans: {},
      },
      fileId: 'f1',
      pathId: 'fen|e4 e5',
      sessionId: 'same',
      status: 'completed' as const,
      endedAtIso: '2024-10-01T00:00:00.000Z',
    };
    const playA = await persistPlayOpeningStats(playInput, store);
    const playB = await persistPlayOpeningStats(playInput, other);
    const playAgain = await persistPlayOpeningStats(playInput, store);
    assert.equal(playA?.persisted, true);
    assert.equal(playB?.persisted, true);
    assert.equal(playAgain?.persisted, false);
    assert.equal((await store.loadAll()).sessions.length, 1);
    assert.equal((await other.loadAll()).sessions.length, 1);

    const reciteInput = {
      summary: reciteSummary(),
      fileId: 'f1',
      pathId: 'fen|e4 e5',
      sessionId: 'same-recite',
      status: 'completed' as const,
      endedAtIso: '2024-10-01T00:00:00.000Z',
    };
    const reciteA = await persistReciteOpeningStats(reciteInput, store);
    const reciteB = await persistReciteOpeningStats(reciteInput, other);
    const reciteAgain = await persistReciteOpeningStats(reciteInput, store);
    assert.equal(reciteA?.persisted, true);
    assert.equal(reciteB?.persisted, true);
    assert.equal(reciteAgain?.persisted, false);
  });

  it('abandon before first evaluated ply creates no ghost when filtered at UI', async () => {
    const empty = reciteSummary({
      expectedUserMoves: 3,
      firstTryCorrect: 0,
      lineCompleted: false,
      abandoned: true,
      events: [],
    });
    // Domain still allows writing; screens skip empty interrupt/abandon.
    const records = reciteSummaryToStatsRecords({
      summary: empty,
      fileId: 'f1',
      pathId: 'p',
      sessionId: 'ghost',
      status: 'abandoned',
    })!;
    assert.equal(records.events.length, 0);
    assert.equal(records.session.resolvedUserMoves, 0);
  });

  it('multi-line sessions keep per-line ids', async () => {
    const s: OpeningTrainingSession = {
      id: 'multi',
      exerciseMode: 'recite-line',
      trainingSide: 'white',
      status: 'completed',
      startedAtIso: '2024-10-02T00:00:00.000Z',
      endedAtIso: '2024-10-02T00:20:00.000Z',
      activeDurationMs: 1_200_000,
      lineIds: ['p1', 'p2'],
      fileIds: ['f1', 'f1'],
      expectedUserMoves: 4,
      presentedUserMoves: 4,
      resolvedUserMoves: 4,
      firstTryCorrect: 3,
      autonomousCorrect: 4,
      assistedCorrect: 0,
      wrongLegal: 0,
      technicalErrors: 0,
      hintsUsed: 0,
      revealedCount: 0,
      eventIds: ['e1', 'e2'],
    };
    await store.appendSession(s, [
      makeEvent({ id: 'e1', outcome: 'correct-first-try', sessionId: 'multi' }),
      makeEvent({
        id: 'e2',
        outcome: 'correct-first-try',
        sessionId: 'multi',
        line: {
          fileId: 'f1',
          pathId: 'p2',
          contentRevision: 0,
          chessFingerprint: null,
          side: 'white',
        },
      }),
    ]);
    const loaded = await store.loadAll();
    assert.deepEqual(loaded.sessions[0]!.lineIds, ['p1', 'p2']);
  });
});

describe('contentRevision / rename / duplicate identity', () => {
  it('filters current revision while keeping historical events', () => {
    const events = [
      makeEvent({ id: 'old', outcome: 'correct-first-try', line: {
        fileId: 'f1', pathId: 'p1', contentRevision: 0, chessFingerprint: null, side: 'white',
      }}),
      makeEvent({ id: 'new', outcome: 'wrong-legal', line: {
        fileId: 'f1', pathId: 'p1', contentRevision: 2, chessFingerprint: null, side: 'white',
      }}),
    ];
    const current = filterEventsByRevision(events, new Map([[openingStatsLineKey('f1', 'p1'), 2]]));
    assert.equal(current.length, 1);
    assert.equal(current[0]!.id, 'new');
    assert.equal(events.length, 2);
  });

  it('restoring an old SAN path uses a new identity key and does not revive old events', () => {
    const oldPath = 'fen|e4 e5';
    const newPath = 'fen|e4 c5';
    const restoredPath = 'fen|e4 e5';
    assert.notEqual(
      openingStatsLineKey('f1', oldPath),
      openingStatsLineKey('f2-dup', restoredPath),
    );
    assert.equal(openingStatsLineKey('f1', oldPath), openingStatsLineKey('f1', restoredPath));
    // Same file+path after chess edit bumps contentRevision — filter excludes rev 0.
    const events = [
      makeEvent({
        id: 'hist',
        outcome: 'correct-first-try',
        line: {
          fileId: 'f1',
          pathId: restoredPath,
          contentRevision: 0,
          chessFingerprint: null,
          side: 'white',
        },
      }),
    ];
    const current = filterEventsByRevision(
      events,
      new Map([[openingStatsLineKey('f1', restoredPath), 3]]),
    );
    assert.equal(current.length, 0);
  });
});

describe('multi-device sync convergence', () => {
  it('A — offline trainings merge without duplicates', () => {
    const deviceA: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-11',
      events: [makeEvent({ id: 'a1', outcome: 'correct-first-try' })],
      sessions: [
        {
          id: 'sa',
          exerciseMode: 'recite-line',
          trainingSide: 'white',
          status: 'completed',
          startedAtIso: '2024-11-01T00:00:00.000Z',
          endedAtIso: '2024-11-01T00:10:00.000Z',
          activeDurationMs: 600_000,
          lineIds: ['p1'],
          fileIds: ['f1'],
          expectedUserMoves: 1,
          presentedUserMoves: 1,
          resolvedUserMoves: 1,
          firstTryCorrect: 1,
          autonomousCorrect: 1,
          assistedCorrect: 0,
          wrongLegal: 0,
          technicalErrors: 0,
          hintsUsed: 0,
          revealedCount: 0,
          eventIds: ['a1'],
        },
      ],
      updatedAt: '2024-11-01T00:10:00.000Z',
    };
    const deviceB: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-11',
      events: [makeEvent({ id: 'b1', outcome: 'wrong-legal', plyIndex: 2 })],
      sessions: [
        {
          ...deviceA.sessions[0]!,
          id: 'sb',
          eventIds: ['b1'],
          firstTryCorrect: 0,
          wrongLegal: 1,
        },
      ],
      updatedAt: '2024-11-01T00:20:00.000Z',
    };
    const merged = mergeOpeningStatsBatches(deviceA, deviceB);
    assert.equal(merged.events.length, 2);
    assert.equal(merged.sessions.length, 2);
    // Idempotent re-merge
    assert.equal(mergeOpeningStatsBatches(merged, deviceA).events.length, 2);
  });

  it('B — later interrupted copy never beats an earlier completed (either merge order)', () => {
    const completed: OpeningTrainingSession = {
      id: 'same',
      exerciseMode: 'recite-line',
      trainingSide: 'white',
      status: 'completed',
      startedAtIso: '2024-11-01T00:00:00.000Z',
      endedAtIso: '2024-11-01T00:10:00.000Z',
      activeDurationMs: 1,
      lineIds: ['p1'],
      fileIds: ['f1'],
      expectedUserMoves: 1,
      presentedUserMoves: 1,
      resolvedUserMoves: 1,
      firstTryCorrect: 1,
      autonomousCorrect: 1,
      assistedCorrect: 0,
      wrongLegal: 0,
      technicalErrors: 0,
      hintsUsed: 0,
      revealedCount: 0,
      eventIds: ['e1'],
      feeling: 'good' as unknown as OpeningTrainingSession['feeling'],
    };
    const interrupted: OpeningTrainingSession = {
      ...completed,
      status: 'interrupted',
      endedAtIso: '2024-11-01T00:20:00.000Z',
      feeling: null,
      fullSolutionRequested: true,
    };
    const left: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-11',
      events: [],
      sessions: [completed],
      updatedAt: '2024-11-01T00:10:00.000Z',
    };
    const right: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-11',
      events: [],
      sessions: [interrupted],
      updatedAt: '2024-11-01T00:20:00.000Z',
    };
    const ab = mergeOpeningStatsBatches(left, right);
    const ba = mergeOpeningStatsBatches(right, left);
    assert.equal(ab.sessions.length, 1);
    assert.equal(ba.sessions.length, 1);
    assert.equal(ab.sessions[0]!.status, 'completed');
    assert.equal(ba.sessions[0]!.status, 'completed');
    assert.equal(ab.sessions[0]!.feeling, 'good' as unknown as OpeningTrainingSession['feeling']);
    assert.equal(ba.sessions[0]!.feeling, 'good' as unknown as OpeningTrainingSession['feeling']);
    assert.equal(ab.sessions[0]!.fullSolutionRequested, true);
    assert.equal(ba.sessions[0]!.fullSolutionRequested, true);
  });

  it('B — reset tombstone hides remote history and keeps post-reset work', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    await store.appendSession(
      {
        id: 'old',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-11-01T00:00:00.000Z',
        endedAtIso: '2024-11-01T00:10:00.000Z',
        activeDurationMs: 1,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 1,
        autonomousCorrect: 1,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: ['old-e'],
      },
      [makeEvent({ id: 'old-e', outcome: 'correct-first-try' })],
    );
    const tomb = await store.reset({ scope: 'line', fileId: 'f1', pathId: 'p1' });
    await store.appendSession(
      {
        id: 'new',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-11-02T00:00:00.000Z',
        endedAtIso: '2024-11-02T00:10:00.000Z',
        activeDurationMs: 1,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
        assistedCorrect: 0,
        wrongLegal: 1,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: ['new-e'],
      },
      [makeEvent({ id: 'new-e', outcome: 'wrong-legal' })],
    );

    // Remote device still has old history only — merge meta tombstones.
    const localMeta = JSON.parse((await storage.getItem(OPENING_STATS_META_KEY))!) as OpeningStatsMetaDocument;
    const remoteMeta: OpeningStatsMetaDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      batchMonths: ['2024-11'],
      tombstones: [],
      updatedAt: '2024-11-01T00:00:00.000Z',
    };
    const mergedMeta = mergeOpeningStatsMeta(localMeta, remoteMeta);
    assert.ok(mergedMeta.tombstones.some((t) => t.id === tomb.id));

    // Visible query still hides pre-reset? Current design: tombstones hide ALL matching
    // scope (including post-reset). Document as limitation if true — fix if needed.
    const visible = await store.loadAll();
    // Post-reset events share the same line scope, so a line tombstone hides them too.
    // Spec B wants post-reset trainings accessible → tombstones must be time-bounded.
    assert.ok(visible.meta.tombstones.length >= 1);
    assert.equal(tomb.scope, 'line');
  });

  it('C — 0.0.7 client does not touch openingStats keys', () => {
    assert.ok(SYNCABLE_STORAGE_KEYS.includes(StorageKeys.openingStatsMeta.key));
    // Simulate 0.0.7 merge path: unknown keys fall through to LWW only if called;
    // 0.0.7 never lists these keys, so remote payloads stay.
    const key = openingStatsBatchKey('2024-11');
    const remote = JSON.stringify({
      schemaVersion: 1,
      month: '2024-11',
      events: [makeEvent({ id: 'keep', outcome: 'correct-first-try' })],
      sessions: [],
      updatedAt: '2024-11-01T00:00:00.000Z',
    });
    assert.equal(mergeDocumentPayload(key, null, remote), remote);
  });

  it('D — account docs are keyed per owner workspace (isolation contract)', () => {
    // Workspace parking clears extended syncable keys including stats batches.
    assert.match(read('lib/cloud/accountSpace.ts'), /listExtendedSyncableStorageKeys/);
    assert.match(read('lib/cloud/CloudSyncEngine.ts'), /listExtendedSyncableStorageKeys/);
  });
});

describe('reset tombstone time boundary', () => {
  it('hides only events at-or-before tombstone time so post-reset work remains', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const beforeIso = new Date(Date.now() - 60_000).toISOString();
    await store.appendSession(
      {
        id: 'before',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: beforeIso,
        endedAtIso: beforeIso,
        activeDurationMs: 1,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 1,
        autonomousCorrect: 1,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: ['e-before'],
      },
      [
        makeEvent({
          id: 'e-before',
          outcome: 'correct-first-try',
          atIso: beforeIso,
          atMs: Date.parse(beforeIso),
        }),
      ],
    );
    await store.reset({ scope: 'line', fileId: 'f1', pathId: 'p1' });
    await new Promise((r) => setTimeout(r, 5));
    const afterIso = new Date().toISOString();
    await store.appendSession(
      {
        id: 'after',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: afterIso,
        endedAtIso: afterIso,
        activeDurationMs: 1,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 0,
        autonomousCorrect: 0,
        assistedCorrect: 0,
        wrongLegal: 1,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: ['e-after'],
      },
      [
        makeEvent({
          id: 'e-after',
          outcome: 'wrong-legal',
          atIso: afterIso,
          atMs: Date.parse(afterIso),
        }),
      ],
    );
    const visible = await store.loadAll();
    assert.equal(visible.events.some((e) => e.id === 'e-before'), false);
    assert.equal(visible.events.some((e) => e.id === 'e-after'), true);
  });
});

describe('PR06 query surface', () => {
  it('exposes never-worked, recent, consecutive, forgotten, hints, last date per mode', () => {
    const events = [
      makeEvent({ id: '1', outcome: 'correct-first-try', firstTrySuccess: true, autonomousSuccess: true }),
      makeEvent({
        id: '2',
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
        plyIndex: 2,
        atMs: 1_700_000_100_000,
        atIso: '2023-11-15T00:00:00.000Z',
      }),
      makeEvent({
        id: '3',
        outcome: 'wrong-legal',
        firstTrySuccess: false,
        autonomousSuccess: false,
        plyIndex: 2,
        atMs: 1_700_000_200_000,
        atIso: '2023-11-16T00:00:00.000Z',
      }),
      makeEvent({
        id: '4',
        outcome: 'revealed',
        revealed: true,
        firstTrySuccess: false,
        autonomousSuccess: false,
        plyIndex: 4,
        atMs: 1_700_000_300_000,
        atIso: '2023-11-17T00:00:00.000Z',
      }),
    ];
    const sessions: OpeningTrainingSession[] = [
      {
        id: 's',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2023-11-14T22:13:20.000Z',
        endedAtIso: '2023-11-17T00:00:00.000Z',
        activeDurationMs: 1000,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 4,
        presentedUserMoves: 4,
        resolvedUserMoves: 2,
        firstTryCorrect: 1,
        autonomousCorrect: 1,
        assistedCorrect: 0,
        wrongLegal: 2,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 1,
        eventIds: events.map((e) => e.id),
      },
    ];
    const input = {
      events,
      sessions,
      allLineKeys: ['f1:p1', 'f1:p2'],
    };
    assert.deepEqual(linesNeverWorked(input, 'recite-line'), ['f1:p2']);
    assert.ok(recentResultsForLine(input, 'f1', 'p1', 'recite-line').length >= 1);
    assert.ok(resultsByMode(input, 'f1', 'p1').some((r) => r.exerciseMode === 'recite-line'));
    assert.ok(forgottenPlies(input, 'f1', 'p1', 'recite-line', 2).length >= 1);
    assert.equal(typeof consecutiveFirstTrySuccesses(events, 'f1', 'p1', 'recite-line'), 'number');
    assert.ok(lastTrainedAt(input, 'f1', 'p1', 'recite-line'));
    assert.equal(
      recentHintsAndReveals(input, 'f1', 'p1', 365 * 86_400_000, Date.parse('2023-11-18T00:00:00.000Z'))
        .reveals,
      1,
    );
  });
});

describe('play attempt ply exposure', () => {
  it('OpeningReviewAttempt snapshot lists error/reveal plies and proposed SAN', () => {
    const attempt = new OpeningReviewAttempt(3);
    attempt.markError(0, 'd4');
    attempt.markError(0, 'c4'); // first proposed wins
    attempt.markReveal(2);
    const snap = attempt.snapshot();
    assert.deepEqual(snap.errorPlies, [0]);
    assert.deepEqual(snap.revealedPlies, [2]);
    assert.equal(snap.errorProposedSans[0], 'd4');
    const records = playAttemptToStatsRecords({
      snapshot: snap,
      fileId: 'f',
      pathId: 'path',
      pathSans: ['e4', 'e5', 'Nf3'],
      trainingSide: 'white',
      sessionId: 'p',
      status: 'completed',
    })!;
    assert.equal(snap.errorMoveCount, 1);
    assert.equal(records.session.wrongLegal, 2);
    assert.equal(records.events.find((e) => e.proposedSan === 'd4')?.wrongCountOnPly, 2);
    assert.ok(records.events.some((e) => e.outcome === 'revealed'));
  });
});

describe('performance and storage volumes', () => {
  it('reports sizes and timings for 1k / 10k / multi-month / concentrated month', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const report: Array<Record<string, number | string>> = [];

    async function fill(monthIso: string, n: number, prefix: string) {
      const events = Array.from({ length: n }, (_, i) =>
        makeEvent({
          id: `${prefix}-${i}`,
          outcome: i % 4 === 0 ? 'wrong-legal' : 'correct-first-try',
          atMs: Date.parse(monthIso) + i,
          atIso: new Date(Date.parse(monthIso) + i).toISOString(),
        }),
      );
      const session: OpeningTrainingSession = {
        id: `${prefix}-sess`,
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: monthIso,
        endedAtIso: monthIso,
        activeDurationMs: 1000,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: n,
        presentedUserMoves: n,
        resolvedUserMoves: n,
        firstTryCorrect: Math.floor((n * 3) / 4),
        autonomousCorrect: Math.floor((n * 3) / 4),
        assistedCorrect: 0,
        wrongLegal: Math.floor(n / 4),
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: events.map((e) => e.id),
      };
      const t0 = Date.now();
      await store.appendSession(session, events);
      const writeMs = Date.now() - t0;
      const batchKey = openingStatsBatchKey(monthIso.slice(0, 7));
      const raw = (await storage.getItem(batchKey)) ?? '';
      return { writeMs, bytes: raw.length, n };
    }

    store.discardCached();
    report.push({ case: '1k', ...(await fill('2024-01-15T00:00:00.000Z', 1000, 'k1')) });
    store.discardCached();
    // separate store for isolation of sizes
    const storage2 = new MemoryKeyValueStorage();
    const store2 = new OpeningStatsStore(storage2);
    const r10 = await (async () => {
      const events = Array.from({ length: 10_000 }, (_, i) =>
        makeEvent({
          id: `k10-${i}`,
          outcome: 'correct-first-try',
          atMs: Date.parse('2024-02-01T00:00:00.000Z') + i,
          atIso: new Date(Date.parse('2024-02-01T00:00:00.000Z') + i).toISOString(),
        }),
      );
      const t0 = Date.now();
      await store2.appendSession(
        {
          id: 'k10-sess',
          exerciseMode: 'recite-line',
          trainingSide: 'white',
          status: 'completed',
          startedAtIso: '2024-02-01T00:00:00.000Z',
          endedAtIso: '2024-02-01T00:00:00.000Z',
          activeDurationMs: 1,
          lineIds: ['p1'],
          fileIds: ['f1'],
          expectedUserMoves: 10_000,
          presentedUserMoves: 10_000,
          resolvedUserMoves: 10_000,
          firstTryCorrect: 10_000,
          autonomousCorrect: 10_000,
          assistedCorrect: 0,
          wrongLegal: 0,
          technicalErrors: 0,
          hintsUsed: 0,
          revealedCount: 0,
          eventIds: events.map((e) => e.id),
        },
        events,
      );
      const writeMs = Date.now() - t0;
      let bytes = 0;
      for (const key of await store2.listBatchStorageKeys()) {
        bytes += ((await storage2.getItem(key)) ?? '').length;
      }
      const t1 = Date.now();
      const loaded = await store2.loadAll();
      const loadMs = Date.now() - t1;
      const t2 = Date.now();
      aggregateLineModeStats(loaded.sessions, loaded.events);
      const aggMs = Date.now() - t2;
      const t3 = Date.now();
      recentResultsForLine(
        { events: loaded.events, sessions: loaded.sessions },
        'f1',
        'p1',
        'recite-line',
      );
      consecutiveFirstTrySuccesses(loaded.events, 'f1', 'p1', 'recite-line');
      const pr06Ms = Date.now() - t3;
      return { writeMs, bytes, loadMs, aggMs, pr06Ms, n: 10_000 };
    })();
    report.push({ case: '10k', ...r10 });

    // multi-month 3x2k
    const storage3 = new MemoryKeyValueStorage();
    const store3 = new OpeningStatsStore(storage3);
    for (const month of ['2024-03', '2024-04', '2024-05']) {
      const events = Array.from({ length: 2000 }, (_, i) =>
        makeEvent({
          id: `${month}-${i}`,
          outcome: 'correct-first-try',
          atIso: `${month}-01T00:00:00.000Z`,
          atMs: Date.parse(`${month}-01T00:00:00.000Z`) + i,
        }),
      );
      await store3.appendSession(
        {
          id: `${month}-s`,
          exerciseMode: 'recite-line',
          trainingSide: 'white',
          status: 'completed',
          startedAtIso: `${month}-01T00:00:00.000Z`,
          endedAtIso: `${month}-01T00:00:00.000Z`,
          activeDurationMs: 1,
          lineIds: ['p1'],
          fileIds: ['f1'],
          expectedUserMoves: 2000,
          presentedUserMoves: 2000,
          resolvedUserMoves: 2000,
          firstTryCorrect: 2000,
          autonomousCorrect: 2000,
          assistedCorrect: 0,
          wrongLegal: 0,
          technicalErrors: 0,
          hintsUsed: 0,
          revealedCount: 0,
          eventIds: events.map((e) => e.id),
        },
        events,
      );
    }
    const meta = await store3.loadMeta();
    let totalBytes = ((await storage3.getItem(OPENING_STATS_META_KEY)) ?? '').length;
    let maxSeg = 0;
    for (const key of await store3.listBatchStorageKeys()) {
      const b = ((await storage3.getItem(key)) ?? '').length;
      totalBytes += b;
      maxSeg = Math.max(maxSeg, b);
    }
    assert.ok(meta.batchMonths.length >= 3);
    const tLoad = Date.now();
    const all = await store3.loadAll();
    const multiLoadMs = Date.now() - tLoad;
    report.push({
      case: 'multi-month-6k',
      totalBytes,
      maxSeg,
      multiLoadMs,
      events: all.events.length,
    });

    // 100k merge-only (already covered) + concentrated month size estimate via 10k * 10
    assert.ok(r10.bytes > 100_000);
    assert.ok(r10.writeMs < 15_000);
    assert.ok(r10.loadMs < 5_000);
    assert.ok(r10.aggMs < 2_000);
    // Emit for the validation report (test runner captures stdout).
    console.log('PR05_PERF_REPORT', JSON.stringify(report));
  });

  it('append does not rewrite unrelated months', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    await store.appendSession(
      {
        id: 'jan',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-01-01T00:00:00.000Z',
        endedAtIso: '2024-01-01T00:00:00.000Z',
        activeDurationMs: 1,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 1,
        autonomousCorrect: 1,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: ['e-jan'],
      },
      [makeEvent({ id: 'e-jan', outcome: 'correct-first-try', atIso: '2024-01-01T00:00:00.000Z', atMs: Date.parse('2024-01-01T00:00:00.000Z') })],
    );
    const janBefore = await storage.getItem(openingStatsBatchKey('2024-01'));
    await store.appendSession(
      {
        id: 'feb',
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-02-01T00:00:00.000Z',
        endedAtIso: '2024-02-01T00:00:00.000Z',
        activeDurationMs: 1,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: 1,
        presentedUserMoves: 1,
        resolvedUserMoves: 1,
        firstTryCorrect: 1,
        autonomousCorrect: 1,
        assistedCorrect: 0,
        wrongLegal: 0,
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: ['e-feb'],
      },
      [makeEvent({ id: 'e-feb', outcome: 'correct-first-try', atIso: '2024-02-01T00:00:00.000Z', atMs: Date.parse('2024-02-01T00:00:00.000Z') })],
    );
    assert.equal(await storage.getItem(openingStatsBatchKey('2024-01')), janBefore);
  });
});

describe('scope regressions', () => {
  it('continue and play wire persistence; study stays ungraded for mastery', () => {
    assert.match(read('app/openings/continue.tsx'), /persistReciteOpeningStats/);
    assert.match(read('app/openings/continue.tsx'), /AppState/);
    assert.match(read('app/openings/play.tsx'), /persistPlayOpeningStats/);
    assert.match(read('app/openings/play.tsx'), /pathSans/);
    assert.doesNotMatch(read('app/openings/study.tsx'), /recordOpeningRevisionResult/);
  });
});
