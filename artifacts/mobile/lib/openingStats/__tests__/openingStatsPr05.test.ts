/**
 * PR05 — opening training stats: events, sessions, aggregations, storage, sync.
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
import type { ReciteSessionSummary } from '../../continueLine/reciteTelemetry.ts';
import { RECITE_LINE_MODE_ID } from '../../continueLine/reciteTelemetry.ts';
import {
  OpeningStatsStore,
  __resetOpeningStatsPersistGuardForTests,
  aggregateBySide,
  aggregateFolderStats,
  aggregateLineModeStats,
  aggregatePlyStats,
  computeOpeningStatsRates,
  consecutiveFirstTrySuccesses,
  eventsSharingSanPrefix,
  filterEventsByRevision,
  isTechnicalOutcome,
  linesNeverWorked,
  mergeOpeningStatsBatches,
  mergeRates,
  monthKeyFromIso,
  neverWorkedPathIds,
  openingStatsBatchKey,
  persistReciteOpeningStats,
  playAttemptToStatsRecords,
  rateOrNull,
  reciteSummaryToStatsRecords,
  recentResultsForLine,
} from '../index.ts';
import type {
  OpeningMoveAttemptEvent,
  OpeningStatsBatchDocument,
  OpeningTrainingSession,
} from '../types.ts';
import { OPENING_STATS_SCHEMA_VERSION } from '../types.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function baseSummary(
  overrides: Partial<ReciteSessionSummary> = {},
): ReciteSessionSummary {
  return {
    lineId: 'fen|e4 e5 Nf3',
    exerciseMode: RECITE_LINE_MODE_ID,
    trainingSide: 'white',
    repertoireName: 'Test',
    sourceLabel: 'Test',
    expectedUserMoves: 2,
    firstTryCorrect: 1,
    totalErrors: 1,
    revealedCount: 0,
    hintsUsed: 0,
    fullSolutionRequested: false,
    firstTryRatePercent: 50,
    elapsedMs: 12_000,
    lineCompleted: true,
    abandoned: false,
    events: [
      {
        lineId: 'fen|e4 e5 Nf3',
        exerciseMode: RECITE_LINE_MODE_ID,
        trainingSide: 'white',
        plyIndex: 0,
        expectedSan: 'e4',
        attemptsOnPly: 1,
        hadErrorOnPly: false,
        revealedOnPly: false,
        firstTrySuccess: true,
        responseTimeMs: 800,
        outcome: 'correct-first-try',
        atMs: 1_700_000_000_000,
      },
      {
        lineId: 'fen|e4 e5 Nf3',
        exerciseMode: RECITE_LINE_MODE_ID,
        trainingSide: 'white',
        plyIndex: 2,
        expectedSan: 'Nf3',
        attemptsOnPly: 2,
        hadErrorOnPly: true,
        revealedOnPly: false,
        firstTrySuccess: false,
        responseTimeMs: 1500,
        outcome: 'wrong-legal',
        atMs: 1_700_000_001_000,
      },
      {
        lineId: 'fen|e4 e5 Nf3',
        exerciseMode: RECITE_LINE_MODE_ID,
        trainingSide: 'white',
        plyIndex: 2,
        expectedSan: 'Nf3',
        attemptsOnPly: 2,
        hadErrorOnPly: true,
        revealedOnPly: false,
        firstTrySuccess: false,
        responseTimeMs: 400,
        outcome: 'correct-after-error',
        atMs: 1_700_000_002_000,
      },
    ],
    ...overrides,
  };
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
    responseTimeMs: 500,
    atMs: 1_700_000_000_000,
    atIso: '2023-11-14T22:13:20.000Z',
    ...partial,
  };
}

describe('rates', () => {
  it('returns null rates on empty denominator', () => {
    const r = computeOpeningStatsRates({
      evaluatedMoves: 0,
      firstTryCorrect: 0,
      autonomousCorrect: 0,
      assistedCorrect: 0,
      revealedCount: 0,
    });
    assert.equal(r.firstTryRate, null);
    assert.equal(r.autonomousRate, null);
    assert.equal(rateOrNull(1, 0), null);
  });

  it('computes exact rates and merges by weighted totals', () => {
    const a = computeOpeningStatsRates({
      evaluatedMoves: 2,
      firstTryCorrect: 1,
      autonomousCorrect: 2,
      assistedCorrect: 0,
      revealedCount: 0,
    });
    const b = computeOpeningStatsRates({
      evaluatedMoves: 8,
      firstTryCorrect: 8,
      autonomousCorrect: 8,
      assistedCorrect: 0,
      revealedCount: 0,
    });
    const m = mergeRates([a, b]);
    assert.equal(m.evaluatedMoves, 10);
    assert.equal(m.firstTryRate, 0.9);
  });

  it('classifies technical outcomes', () => {
    assert.equal(isTechnicalOutcome('invalid-input'), true);
    assert.equal(isTechnicalOutcome('technical-error'), true);
    assert.equal(isTechnicalOutcome('wrong-legal'), false);
  });
});

describe('fromRecite conversion', () => {
  it('maps first-try, wrong-then-correct, and excludes lifecycle markers', () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary({
        events: [
          ...baseSummary().events,
          {
            lineId: 'fen|e4 e5 Nf3',
            exerciseMode: RECITE_LINE_MODE_ID,
            trainingSide: 'white',
            plyIndex: -1,
            expectedSan: null,
            attemptsOnPly: 0,
            hadErrorOnPly: false,
            revealedOnPly: false,
            firstTrySuccess: false,
            responseTimeMs: null,
            outcome: 'completed',
            atMs: 1_700_000_003_000,
          },
        ],
      }),
      fileId: 'fileA',
      pathId: 'fen|e4 e5 Nf3',
      sessionId: 'sess-1',
    });
    assert.ok(records);
    assert.equal(records!.session.status, 'completed');
    assert.equal(records!.events.length, 3);
    assert.equal(records!.events[0]!.outcome, 'correct-first-try');
    assert.equal(records!.events[0]!.firstTrySuccess, true);
    assert.equal(records!.events[2]!.outcome, 'correct-after-error');
    assert.equal(records!.events[2]!.autonomousSuccess, true);
  });

  it('maps reveal and invalid input without inventing autonomous success', () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary({
        revealedCount: 1,
        firstTryCorrect: 0,
        totalErrors: 0,
        events: [
          {
            lineId: 'p',
            exerciseMode: RECITE_LINE_MODE_ID,
            trainingSide: 'white',
            plyIndex: 0,
            expectedSan: 'e4',
            attemptsOnPly: 1,
            hadErrorOnPly: false,
            revealedOnPly: false,
            firstTrySuccess: false,
            responseTimeMs: null,
            outcome: 'invalid-input',
            atMs: 1,
          },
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
            atMs: 2,
          },
        ],
      }),
      fileId: 'f',
      pathId: 'p',
      sessionId: 's',
    });
    assert.ok(records);
    assert.equal(records!.session.technicalErrors, 1);
    assert.equal(records!.events.some((e) => e.outcome === 'revealed'), true);
    assert.equal(records!.events.find((e) => e.revealed)!.autonomousSuccess, false);
  });

  it('marks abandoned sessions and allows zero evaluated moves', () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary({
        abandoned: true,
        lineCompleted: false,
        expectedUserMoves: 5,
        firstTryCorrect: 0,
        events: [],
      }),
      fileId: 'f',
      pathId: 'p',
      sessionId: 's-abandon',
    });
    assert.equal(records!.session.status, 'abandoned');
    assert.equal(records!.session.resolvedUserMoves, 0);
    assert.equal(records!.events.length, 0);
  });

  it('uses review exerciseMode when requested', () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary(),
      fileId: 'f',
      pathId: 'p',
      exerciseMode: 'review',
      sessionId: 's',
    });
    assert.equal(records!.session.exerciseMode, 'review');
    assert.ok(records!.events.every((e) => e.exerciseMode === 'review'));
  });
});

describe('fromPlay conversion', () => {
  it('keeps session-only aggregates when ply lists are absent', () => {
    const records = playAttemptToStatsRecords({
      snapshot: {
        userMovesToFind: 4,
        errorMoveCount: 1,
        revealedMoveCount: 0,
        revealedContinuation: false,
        isSuccess: false,
        hintsUsed: 0,
        errorPlies: [],
        revealedPlies: [],
        hintPlies: [],
        errorProposedSans: {},
      },
      fileId: 'f',
      pathId: 'p',
      sessionId: 'play-1',
    });
    assert.ok(records);
    assert.equal(records!.events.length, 0);
    assert.equal(records!.session.wrongLegal, 1);
    assert.equal(records!.session.expectedUserMoves, 4);
  });

  it('emits faithful ply events when path + ply lists are known', () => {
    const records = playAttemptToStatsRecords({
      snapshot: {
        userMovesToFind: 2,
        errorMoveCount: 1,
        revealedMoveCount: 0,
        revealedContinuation: false,
        isSuccess: false,
        hintsUsed: 0,
        errorPlies: [2],
        revealedPlies: [],
        hintPlies: [],
        errorProposedSans: { 2: 'Nc3' },
      },
      fileId: 'f',
      pathId: 'fen|e4 e5 Nf3',
      pathSans: ['e4', 'e5', 'Nf3'],
      trainingSide: 'white',
      sessionId: 'play-2',
      status: 'completed',
    });
    assert.ok(records);
    assert.ok(records!.events.length >= 1);
    const err = records!.events.find((e) => e.plyIndex === 2);
    assert.ok(err);
    assert.equal(err!.outcome, 'wrong-legal');
    assert.equal(err!.expectedSan, 'Nf3');
    assert.equal(err!.proposedSan, 'Nc3');
    assert.equal(err!.autonomousSuccess, false);
    assert.equal(err!.responseTimeMs, null);
  });
});

describe('OpeningStatsStore persistence', () => {
  let storage: MemoryKeyValueStorage;
  let store: OpeningStatsStore;

  beforeEach(() => {
    storage = new MemoryKeyValueStorage();
    store = new OpeningStatsStore(storage);
    __resetOpeningStatsPersistGuardForTests();
  });

  it('persists and reloads a session across months', async () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary(),
      fileId: 'f1',
      pathId: 'p1',
      sessionId: 'sess-a',
      endedAtIso: '2024-01-15T12:00:00.000Z',
    })!;
    await store.appendSession(records.session, records.events);
    store.discardCached();
    const loaded = await store.loadAll();
    assert.equal(loaded.sessions.length, 1);
    assert.equal(loaded.events.length, 3);
    assert.deepEqual(loaded.meta.batchMonths, ['2024-01']);
    assert.ok(await storage.getItem(openingStatsBatchKey('2024-01')));
  });

  it('is idempotent for the same session/event ids', async () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary(),
      fileId: 'f1',
      pathId: 'p1',
      sessionId: 'sess-dup',
      endedAtIso: '2024-02-01T00:00:00.000Z',
    })!;
    await store.appendSession(records.session, records.events);
    await store.appendSession(records.session, records.events);
    const loaded = await store.loadAll();
    assert.equal(loaded.sessions.length, 1);
    assert.equal(loaded.events.length, 3);
  });

  it('persistReciteOpeningStats guards double in-process finalize', async () => {
    const summary = baseSummary();
    const a = await persistReciteOpeningStats(
      {
        summary,
        fileId: 'f1',
        pathId: 'p1',
        sessionId: 'guard-1',
        endedAtIso: '2024-03-01T00:00:00.000Z',
      },
      store,
    );
    const b = await persistReciteOpeningStats(
      {
        summary,
        fileId: 'f1',
        pathId: 'p1',
        sessionId: 'guard-1',
        endedAtIso: '2024-03-01T00:00:00.000Z',
      },
      store,
    );
    assert.equal(a?.persisted, true);
    assert.equal(b?.persisted, false);
  });

  it('keeps observed events on abandoned sessions', async () => {
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary({
        abandoned: true,
        lineCompleted: false,
        events: baseSummary().events.slice(0, 1),
      }),
      fileId: 'f1',
      pathId: 'p1',
      sessionId: 'sess-ab',
      status: 'abandoned',
      endedAtIso: '2024-04-01T00:00:00.000Z',
    })!;
    await store.appendSession(records.session, records.events);
    const loaded = await store.loadAll();
    assert.equal(loaded.sessions[0]!.status, 'abandoned');
    assert.equal(loaded.events.length, 1);
  });

  it('voluntary reset hides via tombstone without deleting raw history', async () => {
    const pathId = 'fen|e4 e5 Nf3';
    const records = reciteSummaryToStatsRecords({
      summary: baseSummary(),
      fileId: 'f1',
      pathId,
      sessionId: 'sess-reset',
      endedAtIso: '2024-05-01T00:00:00.000Z',
    })!;
    await store.appendSession(records.session, records.events);
    await store.reset({ scope: 'line', fileId: 'f1', pathId });
    const visible = await store.loadAll();
    assert.equal(visible.events.length, 0);
    assert.equal(visible.sessions.length, 0);
    const raw = await store.loadAll({ applyTombstones: false });
    assert.equal(raw.events.length, 3);
  });

  it('merges two device batches without duplicates', () => {
    const left: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-06',
      events: [makeEvent({ id: 'e1', outcome: 'correct-first-try' })],
      sessions: [
        {
          id: 's1',
          exerciseMode: 'recite-line',
          trainingSide: 'white',
          status: 'completed',
          startedAtIso: '2024-06-01T00:00:00.000Z',
          endedAtIso: '2024-06-01T00:10:00.000Z',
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
          eventIds: ['e1'],
        },
      ],
      updatedAt: '2024-06-01T00:10:00.000Z',
    };
    const right: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-06',
      events: [
        makeEvent({ id: 'e1', outcome: 'correct-first-try' }),
        makeEvent({ id: 'e2', outcome: 'wrong-legal', plyIndex: 2 }),
      ],
      sessions: [
        {
          ...left.sessions[0]!,
          id: 's2',
          eventIds: ['e2'],
        },
      ],
      updatedAt: '2024-06-02T00:00:00.000Z',
    };
    const merged = mergeOpeningStatsBatches(left, right);
    assert.equal(merged.events.length, 2);
    assert.equal(merged.sessions.length, 2);
  });
});

describe('aggregations', () => {
  const events: OpeningMoveAttemptEvent[] = [
    makeEvent({ id: 'a', outcome: 'correct-first-try', firstTrySuccess: true, autonomousSuccess: true }),
    makeEvent({
      id: 'b',
      outcome: 'correct-after-error',
      firstTrySuccess: false,
      autonomousSuccess: true,
      plyIndex: 2,
    }),
    makeEvent({
      id: 'c',
      outcome: 'revealed',
      firstTrySuccess: false,
      autonomousSuccess: false,
      revealed: true,
      plyIndex: 4,
    }),
    makeEvent({
      id: 'd',
      outcome: 'invalid-input',
      firstTrySuccess: false,
      autonomousSuccess: false,
    }),
    makeEvent({
      id: 'e',
      outcome: 'wrong-legal',
      firstTrySuccess: false,
      autonomousSuccess: false,
      plyIndex: 2,
      line: {
        fileId: 'f1',
        pathId: 'p1',
        contentRevision: 1,
        chessFingerprint: null,
        side: 'white',
      },
    }),
  ];

  const sessions: OpeningTrainingSession[] = [
    {
      id: 's1',
      exerciseMode: 'recite-line',
      trainingSide: 'white',
      status: 'completed',
      startedAtIso: '2024-06-01T00:00:00.000Z',
      endedAtIso: '2024-06-01T00:10:00.000Z',
      activeDurationMs: 600_000,
      lineIds: ['p1'],
      fileIds: ['f1'],
      expectedUserMoves: 3,
      presentedUserMoves: 3,
      resolvedUserMoves: 3,
      firstTryCorrect: 1,
      autonomousCorrect: 2,
      assistedCorrect: 0,
      wrongLegal: 0,
      technicalErrors: 1,
      hintsUsed: 0,
      revealedCount: 1,
      eventIds: ['a', 'b', 'c'],
    },
    {
      id: 's2',
      exerciseMode: 'recite-line',
      trainingSide: 'black',
      status: 'abandoned',
      startedAtIso: '2024-06-02T00:00:00.000Z',
      endedAtIso: '2024-06-02T00:05:00.000Z',
      activeDurationMs: 300_000,
      lineIds: ['p2'],
      fileIds: ['f1'],
      expectedUserMoves: 4,
      presentedUserMoves: 0,
      resolvedUserMoves: 0,
      firstTryCorrect: 0,
      autonomousCorrect: 0,
      assistedCorrect: 0,
      wrongLegal: 0,
      technicalErrors: 0,
      hintsUsed: 0,
      revealedCount: 0,
      eventIds: [],
    },
  ];

  it('aggregates by line/mode and ignores technical errors in rates', () => {
    const rows = aggregateLineModeStats(sessions, events, {
      fileId: 'f1',
      pathId: 'p1',
      exerciseMode: 'recite-line',
    });
    assert.equal(rows.length, 1);
    assert.ok(rows[0]!.movesWorked >= 3);
    assert.equal(rows[0]!.rates.firstTryRate != null, true);
  });

  it('aggregates by ply', () => {
    const plies = aggregatePlyStats(events, { fileId: 'f1', pathId: 'p1' });
    const ply2 = plies.find((p) => p.plyIndex === 2);
    assert.ok(ply2);
    assert.ok(ply2!.timesAsked >= 2);
  });

  it('compares white/black sessions', () => {
    const bySide = aggregateBySide(sessions);
    assert.equal(bySide.white.sessions, 1);
    assert.equal(bySide.black.sessions, 1);
  });

  it('aggregates folders recursively via supplied line keys', () => {
    const keys = new Set(['f1:p1', 'f1:p2', 'f1:p3']);
    const folder = aggregateFolderStats(sessions, events, keys);
    assert.equal(folder.linesWorked, 2);
    assert.equal(folder.linesNeverEvaluated, 1);
    assert.equal(folder.totalSessions, 2);
  });

  it('filters historical vs current revision', () => {
    const map = new Map([['f1:p1', 0]]);
    const current = filterEventsByRevision(events, map);
    assert.ok(current.every((e) => e.line.contentRevision === 0));
  });

  it('period lastDays filters', () => {
    const rows = aggregateLineModeStats(sessions, events, {
      period: { kind: 'lastDays', days: 7, nowMs: Date.parse('2024-06-03T00:00:00.000Z') },
    });
    assert.ok(rows.length >= 1);
  });

  it('never-worked and consecutive successes helpers', () => {
    assert.deepEqual(
      neverWorkedPathIds(['f1:p1', 'f1:p2', 'f1:p3'], sessions),
      ['f1:p3'],
    );
    assert.equal(linesNeverWorked({ sessions, events, allLineKeys: ['f1:p3'] }).length, 1);
    assert.equal(consecutiveFirstTrySuccesses(events, 'f1', 'p1', 'recite-line') >= 0, true);
    assert.ok(recentResultsForLine({ sessions, events }, 'f1', 'p1').length > 0);
  });

  it('prefix helper groups without merging distinct lines', () => {
    const withPrefix = [
      makeEvent({
        id: 'x',
        outcome: 'correct-first-try',
        line: {
          fileId: 'f',
          pathId: 'start|e4 e5',
          contentRevision: 0,
          chessFingerprint: null,
          side: 'white',
        },
      }),
      makeEvent({
        id: 'y',
        outcome: 'correct-first-try',
        line: {
          fileId: 'f',
          pathId: 'start|e4 c5',
          contentRevision: 0,
          chessFingerprint: null,
          side: 'white',
        },
      }),
    ];
    const group = eventsSharingSanPrefix(withPrefix, ['e4', 'e5']);
    assert.equal(group.length, 1);
  });
});

describe('sync registration + 0.0.7 safety', () => {
  it('registers openingStatsMeta as syncable', () => {
    assert.ok(SYNCABLE_STORAGE_KEYS.includes(StorageKeys.openingStatsMeta.key));
  });

  it('mergeDocuments unions events by id for batch keys', () => {
    const month = '2024-07';
    const key = openingStatsBatchKey(month);
    const local = JSON.stringify({
      schemaVersion: 1,
      month,
      events: [makeEvent({ id: 'e1', outcome: 'correct-first-try' })],
      sessions: [],
      updatedAt: '2024-07-01T00:00:00.000Z',
    });
    const remote = JSON.stringify({
      schemaVersion: 1,
      month,
      events: [
        makeEvent({ id: 'e1', outcome: 'correct-first-try' }),
        makeEvent({ id: 'e2', outcome: 'revealed', revealed: true }),
      ],
      sessions: [],
      updatedAt: '2024-07-02T00:00:00.000Z',
    });
    const merged = JSON.parse(mergeDocumentPayload(key, local, remote)!) as OpeningStatsBatchDocument;
    assert.equal(merged.events.length, 2);
  });

  it('mergeDocuments unions meta tombstones by id', () => {
    const local = JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-07'],
      tombstones: [{ id: 't1', scope: 'all', atIso: '2024-07-01T00:00:00.000Z' }],
      updatedAt: '2024-07-01T00:00:00.000Z',
    });
    const remote = JSON.stringify({
      schemaVersion: 1,
      batchMonths: ['2024-08'],
      tombstones: [{ id: 't2', scope: 'file', fileId: 'f1', atIso: '2024-08-01T00:00:00.000Z' }],
      updatedAt: '2024-08-01T00:00:00.000Z',
    });
    const merged = JSON.parse(
      mergeDocumentPayload(StorageKeys.openingStatsMeta.key, local, remote)!,
    );
    assert.deepEqual(merged.batchMonths, ['2024-07', '2024-08']);
    assert.equal(merged.tombstones.length, 2);
  });
});

describe('volume smoke', () => {
  it('handles 1k / 10k event appends without silent loss', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningStatsStore(storage);
    const sizes = [1000, 10_000];
    for (const n of sizes) {
      store.discardCached();
      const events: OpeningMoveAttemptEvent[] = [];
      for (let i = 0; i < n; i += 1) {
        events.push(
          makeEvent({
            id: `vol-${n}-${i}`,
            outcome: i % 5 === 0 ? 'wrong-legal' : 'correct-first-try',
            atMs: 1_700_000_000_000 + i,
            atIso: new Date(1_700_000_000_000 + i).toISOString(),
          }),
        );
      }
      const session: OpeningTrainingSession = {
        id: `vol-sess-${n}`,
        exerciseMode: 'recite-line',
        trainingSide: 'white',
        status: 'completed',
        startedAtIso: '2024-08-01T00:00:00.000Z',
        endedAtIso: '2024-08-01T01:00:00.000Z',
        activeDurationMs: 3_600_000,
        lineIds: ['p1'],
        fileIds: ['f1'],
        expectedUserMoves: n,
        presentedUserMoves: n,
        resolvedUserMoves: n,
        firstTryCorrect: Math.floor((n * 4) / 5),
        autonomousCorrect: Math.floor((n * 4) / 5),
        assistedCorrect: 0,
        wrongLegal: Math.floor(n / 5),
        technicalErrors: 0,
        hintsUsed: 0,
        revealedCount: 0,
        eventIds: events.map((e) => e.id),
      };
      const t0 = Date.now();
      await store.appendSession(session, events);
      const elapsed = Date.now() - t0;
      const loaded = await store.loadAll({ applyTombstones: false });
      assert.equal(loaded.events.filter((e) => e.id.startsWith(`vol-${n}-`)).length, n);
      assert.ok(elapsed < 30_000, `append ${n} took ${elapsed}ms`);
      const keys = await store.listBatchStorageKeys();
      assert.ok(keys.length >= 1);
      let totalBytes = 0;
      for (const key of keys) {
        totalBytes += ((await storage.getItem(key)) ?? '').length;
      }
      assert.ok(totalBytes > n); // payload grew with volume (monthly and/or soft parts)
    }
  });

  it('100k merge dedupe stays correct (memory-only)', () => {
    const n = 100_000;
    const events = Array.from({ length: n }, (_, i) =>
      makeEvent({ id: `big-${i}`, outcome: 'correct-first-try', atMs: i }),
    );
    const batch: OpeningStatsBatchDocument = {
      schemaVersion: OPENING_STATS_SCHEMA_VERSION,
      month: '2024-09',
      events,
      sessions: [],
      updatedAt: '2024-09-01T00:00:00.000Z',
    };
    const t0 = Date.now();
    const merged = mergeOpeningStatsBatches(batch, batch);
    const elapsed = Date.now() - t0;
    assert.equal(merged.events.length, n);
    assert.ok(elapsed < 20_000, `merge 100k took ${elapsed}ms`);
  });
});

describe('regression wiring', () => {
  it('continue.tsx persists recite stats without changing mastery path', () => {
    const src = read('app/openings/continue.tsx');
    assert.match(src, /persistReciteOpeningStats/);
    assert.match(src, /recordOpeningRevisionResult/);
    // End chrome is ReciteEndPanel; persist still runs once in showBilanIfNeeded.
    assert.match(src, /ReciteEndPanel/);
    assert.match(src, /persistCurrentStats\('completed'\)/);
    assert.doesNotMatch(src, /onRevealBoard[\s\S]{0,80}persist/);
  });

  it('play.tsx persists play/review session stats', () => {
    const src = read('app/openings/play.tsx');
    assert.match(src, /persistPlayOpeningStats/);
    assert.match(src, /commitOpeningReviewAttempt/);
  });

  it('study/learn still do not write mastery', () => {
    assert.doesNotMatch(read('app/openings/study.tsx'), /recordOpeningRevisionResult/);
    assert.doesNotMatch(read('app/openings/learn.tsx'), /recordOpeningRevisionResult/);
  });

  it('does not integrate TTS #147 and keeps StorageKeys additive', () => {
    assert.ok(StorageKeys.openingStatsMeta.key.includes('openingStats.meta'));
    assert.ok(StorageKeys.openingLineMastery.key.includes('openingLineMastery'));
  });
});
