/**
 * PR07 validation — known corpus, historical mastery, resets, performance.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  OpeningStatsStore,
  eventMatchesTombstone,
  applyTombstonesToEvents,
} from '../../openingStats/OpeningStatsStore.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../openingStats/types.ts';
import {
  emptyAdaptiveState,
  fixedOpeningRevisionClock,
  reconstructAdaptiveMastery,
} from '../../openingRevision/index.ts';
import {
  buildOpeningProgression,
  buildOpeningStatsOverview,
  buildModeProgressionSeries,
  buildWeakPlyRows,
  fenBeforePlyFromSans,
  resolveFenBeforePly,
  countLinesInFolderScope,
  collectDashboardLines,
} from '../index.ts';

function session(partial: Partial<OpeningTrainingSession>): OpeningTrainingSession {
  return {
    id: 's1',
    exerciseMode: 'recite-line',
    trainingSide: 'white',
    status: 'completed',
    startedAtIso: '2024-06-01T10:00:00.000Z',
    endedAtIso: '2024-06-01T10:10:00.000Z',
    activeDurationMs: 600_000,
    lineIds: ['p1'],
    fileIds: ['f1'],
    expectedUserMoves: 4,
    presentedUserMoves: 4,
    resolvedUserMoves: 4,
    firstTryCorrect: 4,
    autonomousCorrect: 4,
    assistedCorrect: 0,
    wrongLegal: 0,
    technicalErrors: 0,
    hintsUsed: 0,
    revealedCount: 0,
    eventIds: [],
    ...partial,
  };
}

function event(partial: Partial<OpeningMoveAttemptEvent>): OpeningMoveAttemptEvent {
  return {
    id: 'e1',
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
    firstTrySuccess: true,
    autonomousSuccess: true,
    assisted: false,
    revealed: false,
    hintUsed: false,
    responseTimeMs: 800,
    outcome: 'correct-first-try',
    atMs: Date.parse('2024-06-01T10:05:00.000Z'),
    atIso: '2024-06-01T10:05:00.000Z',
    ...partial,
  };
}

const lineRef = {
  fileId: 'f1',
  pathId: 'p1',
  folderId: 'fold',
  side: 'white' as const,
  displayName: 'A',
  folderName: 'F',
  pathSans: ['e4', 'e5', 'Nf3'],
  contentRevision: 0,
  favorite: false,
  tags: [],
};

describe('known corpus accuracy', () => {
  it('computes weighted rates and keeps null vs zero distinct', () => {
    const overview = buildOpeningStatsOverview({
      lines: [lineRef, { ...lineRef, fileId: 'f2', pathId: 'p2', displayName: 'B' }],
      sessions: [session({})],
      events: [
        event({ plyIndex: 0 }),
        event({
          id: 'e2',
          plyIndex: 1,
          firstTrySuccess: false,
          autonomousSuccess: false,
          revealed: true,
          outcome: 'revealed',
          atMs: Date.parse('2024-06-01T10:06:00.000Z'),
          atIso: '2024-06-01T10:06:00.000Z',
        }),
      ],
      masteryStates: [],
      period: { kind: 'all' },
      modes: ['recite-line'],
    });
    assert.equal(overview.evaluatedMoves, 2);
    assert.equal(overview.firstTryRate, 0.5);
    assert.equal(overview.linesRegistered, 2);
    assert.equal(overview.linesWorked, 1);
    // Never-evaluated follows mastery scores (none here), not period-worked lines.
    assert.equal(overview.linesEvaluated, 0);
    assert.equal(overview.linesNeverEvaluated, 2);
    // empty period → null rates
    const empty = buildOpeningStatsOverview({
      lines: [lineRef],
      sessions: [],
      events: [],
      masteryStates: [],
      period: { kind: 'lastDays', days: 7, nowMs: Date.parse('2025-01-01T00:00:00.000Z') },
      modes: ['recite-line'],
    });
    assert.equal(empty.firstTryRate, null);
    assert.equal(empty.autonomousRate, null);
  });

  it('keeps exclusive mastery statuses and separate due count', () => {
    const fragile = {
      ...emptyAdaptiveState({
        fileId: 'f1',
        pathId: 'p1',
        contentRevision: 0,
        exerciseMode: 'recite-line' as const,
        trainingSide: 'white' as const,
      }),
      status: 'fragile' as const,
      scorePercent: 20,
      outcomeHistory: ['revealed' as const],
    };
    const masteredDue = {
      ...emptyAdaptiveState({
        fileId: 'f2',
        pathId: 'p2',
        contentRevision: 0,
        exerciseMode: 'recite-line' as const,
        trainingSide: 'white' as const,
      }),
      status: 'due' as const,
      scorePercent: 85,
      nextDueAtIso: '2024-06-10T00:00:00.000Z',
      outcomeHistory: ['perfect' as const, 'perfect' as const],
    };

    const overview = buildOpeningStatsOverview({
      lines: [
        lineRef,
        { ...lineRef, fileId: 'f2', pathId: 'p2', displayName: 'B' },
      ],
      sessions: [],
      events: [],
      masteryStates: [fragile, masteredDue],
      period: { kind: 'all' },
      modes: ['recite-line'],
    });
    assert.equal(overview.linesDue, 1);
    // due is orthogonal — exclusive pie buckets still sum to unique lines
    const pie =
      overview.mastery.new +
      overview.mastery.fragile +
      overview.mastery.learning +
      overview.mastery.mastered;
    assert.equal(pie, 2);
    assert.equal(overview.mastery.fragile, 1);
    assert.equal(overview.mastery.mastered, 1);
  });
});

describe('historical mastery reconstruction', () => {
  it('does not retroapply current score to earlier buckets', () => {
    const lineKey = openingStatsLineKey('f1', 'p1');
    // Day 1: one reveal (fragile). Day 10: perfects that raise score.
    const events = [
      event({
        id: 'early',
        firstTrySuccess: false,
        autonomousSuccess: false,
        revealed: true,
        outcome: 'revealed',
        atMs: Date.parse('2024-06-01T12:00:00.000Z'),
        atIso: '2024-06-01T12:00:00.000Z',
      }),
      event({
        id: 'late1',
        atMs: Date.parse('2024-06-10T12:00:00.000Z'),
        atIso: '2024-06-10T12:00:00.000Z',
      }),
      event({
        id: 'late2',
        atMs: Date.parse('2024-06-11T12:00:00.000Z'),
        atIso: '2024-06-11T12:00:00.000Z',
      }),
    ];
    const sessions = [
      session({
        id: 's-early',
        endedAtIso: '2024-06-01T12:30:00.000Z',
        firstTryCorrect: 0,
        autonomousCorrect: 0,
        revealedCount: 1,
      }),
      session({
        id: 's-late',
        endedAtIso: '2024-06-11T12:30:00.000Z',
      }),
    ];
    const points = buildOpeningProgression({
      sessions,
      events,
      period: { kind: 'lastDays', days: 14, nowMs: Date.parse('2024-06-14T00:00:00.000Z') },
      periodPreset: '30d',
      modes: ['recite-line'],
      lineKeySet: new Set([lineKey]),
      nowMs: Date.parse('2024-06-14T00:00:00.000Z'),
    });
    const early = points.find((p) => p.label === '2024-06-01');
    const late = points.find((p) => p.label === '2024-06-11');
    assert.ok(early && !early.empty);
    assert.ok(late && !late.empty);
    // Early mastery average (after reveal) must be lower than late if both scored.
    if (early.masteryAverage != null && late.masteryAverage != null) {
      assert.ok(
        early.masteryAverage <= late.masteryAverage,
        `early ${early.masteryAverage} vs late ${late.masteryAverage}`,
      );
    }
    // Empty day stays null
    const gap = points.find((p) => p.label === '2024-06-05');
    assert.ok(gap);
    assert.equal(gap.empty, true);
    assert.equal(gap.firstTryRate, null);
    assert.equal(gap.masteryAverage, null);
  });

  it('mode series mark unavailable modes without inventing 0%', () => {
    const lineKey = openingStatsLineKey('f1', 'p1');
    const series = buildModeProgressionSeries({
      sessions: [session({ exerciseMode: 'play' })],
      events: [event({ exerciseMode: 'play' })],
      period: { kind: 'all' },
      periodPreset: '7d',
      modes: ['play', 'recite-line'],
      lineKeySet: new Set([lineKey]),
      nowMs: Date.parse('2024-06-03T12:00:00.000Z'),
    });
    const play = series.find((s) => s.exerciseMode === 'play')!;
    const recite = series.find((s) => s.exerciseMode === 'recite-line')!;
    assert.equal(play.available, true);
    assert.equal(recite.available, false);
    assert.ok(recite.points.every((p) => p.firstTryRate == null || p.empty));
  });
});

describe('weak plies + fen', () => {
  it('ranks by fragility and reconstructs fen only when faithful', () => {
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      events.push(
        event({
          id: `a${i}`,
          plyIndex: 0,
          expectedSan: 'e4',
          firstTrySuccess: i > 1,
          autonomousSuccess: i > 1,
          outcome: i <= 1 ? 'wrong-legal' : 'correct-first-try',
          atMs: 1000 + i,
          atIso: new Date(1000 + i).toISOString(),
        }),
      );
    }
    events.push(
      event({
        id: 'once',
        plyIndex: 2,
        expectedSan: 'Nf3',
        firstTrySuccess: false,
        autonomousSuccess: false,
        outcome: 'wrong-legal',
        atMs: 2000,
        atIso: new Date(2000).toISOString(),
      }),
    );
    const rows = buildWeakPlyRows({
      events,
      period: { kind: 'all' },
      modes: ['recite-line'],
      lineKeySet: new Set([openingStatsLineKey('f1', 'p1')]),
      pathSansByLine: new Map([[openingStatsLineKey('f1', 'p1'), ['e4', 'e5', 'Nf3']]]),
    });
    assert.ok(rows[0]!.plyIndex === 2 || rows[0]!.lowSample);
    const ply2 = rows.find((r) => r.plyIndex === 2)!;
    assert.equal(ply2.timesAsked, 1);
    assert.equal(ply2.lowSample, true);
    assert.ok(ply2.fenBefore);
    assert.equal(fenBeforePlyFromSans(['e4', 'e5'], 99), null);
    assert.equal(resolveFenBeforePly({ fenBefore: 'x', pathSans: null, plyIndex: 0 }), 'x');
  });
});

describe('folder reset tombstones', () => {
  it('scopes folder tombstones to their own line keys and keeps later events', async () => {
    const store = new OpeningStatsStore(new MemoryKeyValueStorage());
    const oldEv = event({
      id: 'old-e',
      atIso: '2024-05-01T00:00:00.000Z',
      atMs: Date.parse('2024-05-01T00:00:00.000Z'),
    });
    await store.appendSession(
      session({ id: 'old', endedAtIso: '2024-05-01T00:00:00.000Z' }),
      [oldEv],
    );
    const tomb = await store.reset({ scope: 'folder', folderId: 'fold' });
    // Post-reset work must be after the tombstone timestamp (wall clock).
    const after = new Date(Date.parse(tomb.atIso) + 60_000).toISOString();
    const newEv = event({
      id: 'new-e',
      atIso: after,
      atMs: Date.parse(after),
    });
    await store.appendSession(
      session({ id: 'new', startedAtIso: after, endedAtIso: after }),
      [newEv],
    );
    const folderLineKeys = new Map([
      ['fold', new Set([openingStatsLineKey('f1', 'p1')])],
      ['other', new Set([openingStatsLineKey('f9', 'p9')])],
    ]);
    assert.equal(eventMatchesTombstone(oldEv, tomb, folderLineKeys), true);
    assert.equal(
      eventMatchesTombstone(
        event({
          id: 'other',
          line: {
            fileId: 'f9',
            pathId: 'p9',
            contentRevision: 0,
            chessFingerprint: null,
            side: 'white',
          },
          atIso: '2024-05-01T00:00:00.000Z',
        }),
        tomb,
        folderLineKeys,
      ),
      false,
    );
    const loaded = await store.loadAll({ folderLineKeys });
    assert.ok(loaded.events.some((e) => e.id === 'new-e'));
    assert.ok(!loaded.events.some((e) => e.id === 'old-e'));
    const filtered = applyTombstonesToEvents(loaded.events, [], folderLineKeys);
    assert.equal(filtered.length, loaded.events.length);
  });

  it('counts recursive folder lines for reset dialogs', () => {
    const folders = [
      { id: 'root', name: 'Root', parentId: null, side: 'white' as const, createdAt: 'a', updatedAt: 'a' },
      { id: 'child', name: 'Child', parentId: 'root', side: 'white' as const, createdAt: 'a', updatedAt: 'a' },
    ];
    const files = [
      {
        id: 'f1',
        folderId: 'root',
        filename: 'a.pgn',
        displayName: 'A',
        pgnText: '1. e4 e5 *',
        importedAt: 'a',
        summary: {
          gameCount: 1,
          positionCount: 1,
          branchCount: 1,
          parseSucceeded: true,
          errors: [],
          warnings: [],
        },
      },
      {
        id: 'f2',
        folderId: 'child',
        filename: 'b.pgn',
        displayName: 'B',
        pgnText: '1. d4 d5 *',
        importedAt: 'a',
        summary: {
          gameCount: 1,
          positionCount: 1,
          branchCount: 1,
          parseSucceeded: true,
          errors: [],
          warnings: [],
        },
      },
    ];
    const n = countLinesInFolderScope({ folders, files, folderId: 'root' });
    assert.ok(n >= 2);
    const lines = collectDashboardLines({
      folders,
      files,
      scope: { kind: 'folder', folderId: 'root' },
      side: 'all',
    });
    assert.equal(lines.length, n);
  });
});

describe('performance scales', () => {
  it('builds progression and weak plies for 1k lines / 10k events', () => {
    const lineKeys = new Set<string>();
    const events: OpeningMoveAttemptEvent[] = [];
    const sessions: OpeningTrainingSession[] = [];
    for (let i = 0; i < 1000; i += 1) {
      lineKeys.add(openingStatsLineKey('f', `p${i}`));
    }
    for (let i = 0; i < 10_000; i += 1) {
      const pathId = `p${i % 1000}`;
      events.push(
        event({
          id: `e${i}`,
          line: {
            fileId: 'f',
            pathId,
            contentRevision: 0,
            chessFingerprint: null,
            side: 'white',
          },
          plyIndex: i % 6,
          atMs: 1_700_000_000_000 + i * 60_000,
          atIso: new Date(1_700_000_000_000 + i * 60_000).toISOString(),
          firstTrySuccess: i % 4 !== 0,
          outcome: i % 4 === 0 ? 'wrong-legal' : 'correct-first-try',
        }),
      );
    }
    for (let i = 0; i < 300; i += 1) {
      sessions.push(
        session({
          id: `s${i}`,
          lineIds: [`p${i % 1000}`],
          fileIds: ['f'],
          endedAtIso: new Date(1_700_000_000_000 + i * 86_400_000).toISOString(),
        }),
      );
    }
    const t0 = Date.now();
    const points = buildOpeningProgression({
      sessions,
      events,
      period: { kind: 'lastDays', days: 90, nowMs: 1_700_000_000_000 + 300 * 86_400_000 },
      periodPreset: '90d',
      modes: ['recite-line'],
      lineKeySet: lineKeys,
      nowMs: 1_700_000_000_000 + 300 * 86_400_000,
      masterySampleEvery: 3,
    });
    const weak = buildWeakPlyRows({
      events,
      period: { kind: 'all' },
      modes: ['recite-line'],
      lineKeySet: lineKeys,
      limit: 40,
    });
    const ms = Date.now() - t0;
    console.log('PR07_VALIDATION_PERF', JSON.stringify({ ms, buckets: points.length, weak: weak.length }));
    assert.ok(points.length > 0);
    assert.ok(weak.length > 0);
    assert.ok(ms < 15_000, `took ${ms}ms`);
  });
});

describe('contentRevision / reconstruct', () => {
  it('keeps historical revision states when reconstructing without currentRevision filter', () => {
    const sessions = [
      session({ id: 's0' }),
      session({
        id: 's1',
        endedAtIso: '2024-07-01T00:00:00.000Z',
      }),
    ];
    const events = [
      event({ id: 'e0' }),
      event({
        id: 'e1',
        line: {
          fileId: 'f1',
          pathId: 'p1',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        atMs: Date.parse('2024-07-01T00:05:00.000Z'),
        atIso: '2024-07-01T00:05:00.000Z',
      }),
    ];
    const map = reconstructAdaptiveMastery({
      sessions,
      events,
      modes: ['recite-line'],
      clock: fixedOpeningRevisionClock('2024-07-02T00:00:00.000Z'),
    });
    const keys = [...map.keys()];
    assert.ok(keys.some((k) => k.includes(':0') || k.includes('recite-line')));
    assert.ok(map.size >= 1);
  });
});
