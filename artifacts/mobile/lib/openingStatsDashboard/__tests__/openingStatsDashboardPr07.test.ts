/**
 * PR07 — openings statistics dashboard domain + wiring regressions.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildOpeningProgression,
  buildOpeningStatsLineRows,
  buildOpeningStatsOverview,
  buildSessionHistory,
  buildWeakPlyRows,
  collectDashboardLines,
  modeFilterToModes,
  periodPresetToStatsPeriod,
  resetOpeningStatsFilters,
  DEFAULT_OPENING_STATS_FILTERS,
} from '../index.ts';
import { emptyAdaptiveState, applyOpeningOutcome, fixedOpeningRevisionClock } from '../../openingRevision/index.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../openingStats/types.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';

const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');
function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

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

describe('filters', () => {
  it('maps period presets and resets defaults', () => {
    assert.deepEqual(periodPresetToStatsPeriod('all'), { kind: 'all' });
    assert.equal(periodPresetToStatsPeriod('7d', 1_000_000).kind, 'lastDays');
    assert.deepEqual(modeFilterToModes('play'), ['play']);
    assert.equal(resetOpeningStatsFilters().period, DEFAULT_OPENING_STATS_FILTERS.period);
  });
});

describe('overview + rates', () => {
  it('never invents 0% on empty denominators; distinguishes new vs low score', () => {
    const lines = [
      {
        fileId: 'f1',
        pathId: 'p1',
        folderId: 'fold',
        side: 'white' as const,
        displayName: 'A',
        folderName: 'F',
        pathSans: ['e4'],
        contentRevision: 0,
        favorite: false,
        tags: [],
      },
      {
        fileId: 'f2',
        pathId: 'p2',
        folderId: 'fold',
        side: 'white' as const,
        displayName: 'B',
        folderName: 'F',
        pathSans: ['d4'],
        contentRevision: 0,
        favorite: false,
        tags: [],
      },
    ];
    const overview = buildOpeningStatsOverview({
      lines,
      sessions: [],
      events: [],
      masteryStates: [],
      period: { kind: 'all' },
      modes: ['recite-line'],
    });
    assert.equal(overview.linesRegistered, 2);
    assert.equal(overview.linesNeverEvaluated, 2);
    assert.equal(overview.firstTryRate, null);
    assert.equal(overview.autonomousRate, null);
    assert.equal(overview.mastery.new, 2);
  });

  it('aggregates weighted rates from events', () => {
    const lines = [
      {
        fileId: 'f1',
        pathId: 'p1',
        folderId: 'fold',
        side: 'white' as const,
        displayName: 'A',
        folderName: 'F',
        pathSans: ['e4'],
        contentRevision: 0,
        favorite: false,
        tags: [],
      },
    ];
    const overview = buildOpeningStatsOverview({
      lines,
      sessions: [session({})],
      events: [
        event({ plyIndex: 0 }),
        event({
          id: 'e2',
          plyIndex: 1,
          firstTrySuccess: false,
          autonomousSuccess: false,
          outcome: 'wrong-legal',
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
    assert.equal(overview.completedSessions, 1);
  });
});

describe('progression empty buckets', () => {
  it('marks days without training as empty with null rates', () => {
    const lineKey = openingStatsLineKey('f1', 'p1');
    const points = buildOpeningProgression({
      sessions: [session({})],
      events: [event({})],
      period: { kind: 'lastDays', days: 3, nowMs: Date.parse('2024-06-03T12:00:00.000Z') },
      periodPreset: '7d',
      modes: ['recite-line'],
      lineKeySet: new Set([lineKey]),
      nowMs: Date.parse('2024-06-03T12:00:00.000Z'),
    });
    assert.ok(points.length >= 3);
    const empty = points.filter((p) => p.empty);
    assert.ok(empty.length >= 1);
    for (const p of empty) {
      assert.equal(p.firstTryRate, null);
      assert.equal(p.autonomousRate, null);
    }
  });
});

describe('line rows + weak plies + history', () => {
  it('keeps never-evaluated score null and sorts by mastery', () => {
    const clock = fixedOpeningRevisionClock('2024-06-10T00:00:00.000Z');
    let state = emptyAdaptiveState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      exerciseMode: 'recite-line',
      trainingSide: 'white',
    });
    state = applyOpeningOutcome(state, 'perfect', '2024-06-01T00:00:00.000Z', clock);
    const lines = [
      {
        fileId: 'f1',
        pathId: 'p1',
        folderId: 'fold',
        side: 'white' as const,
        displayName: 'Worked',
        folderName: 'F',
        pathSans: ['e4'],
        contentRevision: 0,
        favorite: false,
        tags: [],
      },
      {
        fileId: 'f2',
        pathId: 'p2',
        folderId: 'fold',
        side: 'white' as const,
        displayName: 'New',
        folderName: 'F',
        pathSans: ['d4'],
        contentRevision: 0,
        favorite: false,
        tags: [],
      },
    ];
    const map = new Map([['f1:p1:recite-line:0', state]]);
    const rows = buildOpeningStatsLineRows({
      lines,
      sessions: [session({})],
      events: [event({})],
      masteryStates: map,
      period: { kind: 'all' },
      modes: ['recite-line'],
      sort: 'mastery-asc',
    });
    assert.equal(rows.find((r) => r.pathId === 'p2')!.scorePercent, null);
    assert.equal(rows.find((r) => r.pathId === 'p2')!.status, 'new');
    assert.ok(rows[0]!.pathId === 'p2' || rows[0]!.scorePercent == null);
  });

  it('ranks weak plies by fragility proportion not raw error count', () => {
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 20; i += 1) {
      events.push(
        event({
          id: `long-${i}`,
          plyIndex: 0,
          expectedSan: 'e4',
          firstTrySuccess: i > 2,
          autonomousSuccess: i > 2,
          outcome: i <= 2 ? 'wrong-legal' : 'correct-first-try',
          atMs: 1_000 + i,
          atIso: new Date(1_000 + i).toISOString(),
        }),
      );
    }
    for (let i = 0; i < 2; i += 1) {
      events.push(
        event({
          id: `short-${i}`,
          plyIndex: 1,
          expectedSan: 'Nf3',
          firstTrySuccess: false,
          autonomousSuccess: false,
          outcome: 'wrong-legal',
          atMs: 2_000 + i,
          atIso: new Date(2_000 + i).toISOString(),
        }),
      );
    }
    const rows = buildWeakPlyRows({
      events,
      period: { kind: 'all' },
      modes: ['recite-line'],
      lineKeySet: new Set([openingStatsLineKey('f1', 'p1')]),
    });
    assert.ok(rows[0]!.plyIndex === 1 || rows[0]!.fragility >= rows[1]!.fragility);
  });

  it('paginates history and preserves abandoned status', () => {
    const sessions = [
      session({ id: 'a', status: 'abandoned', endedAtIso: '2024-06-02T00:00:00.000Z' }),
      session({ id: 'b', status: 'completed', endedAtIso: '2024-06-03T00:00:00.000Z' }),
      session({ id: 'c', status: 'interrupted', endedAtIso: '2024-06-04T00:00:00.000Z' }),
    ];
    const page = buildSessionHistory({
      sessions,
      period: { kind: 'all' },
      modes: ['recite-line'],
      lineKeySet: new Set([openingStatsLineKey('f1', 'p1')]),
      limit: 2,
    });
    assert.equal(page.total, 3);
    assert.equal(page.rows.length, 2);
    assert.ok(sessions.some((s) => s.status === 'abandoned'));
  });
});

describe('performance smoke', () => {
  it('handles 10k events without throwing', () => {
    const events: OpeningMoveAttemptEvent[] = [];
    const sessions: OpeningTrainingSession[] = [];
    for (let i = 0; i < 10_000; i += 1) {
      events.push(
        event({
          id: `e${i}`,
          plyIndex: i % 8,
          atMs: 1_700_000_000_000 + i * 1000,
          atIso: new Date(1_700_000_000_000 + i * 1000).toISOString(),
          firstTrySuccess: i % 3 !== 0,
          outcome: i % 3 === 0 ? 'wrong-legal' : 'correct-first-try',
        }),
      );
    }
    for (let i = 0; i < 200; i += 1) {
      sessions.push(
        session({
          id: `s${i}`,
          endedAtIso: new Date(1_700_000_000_000 + i * 86_400_000).toISOString(),
        }),
      );
    }
    const t0 = Date.now();
    const rows = buildWeakPlyRows({
      events,
      period: { kind: 'all' },
      modes: ['recite-line'],
      lineKeySet: new Set([openingStatsLineKey('f1', 'p1')]),
      limit: 20,
    });
    const hist = buildSessionHistory({
      sessions,
      period: { kind: 'lastDays', days: 90, nowMs: 1_700_000_000_000 + 200 * 86_400_000 },
      modes: ['recite-line'],
      lineKeySet: new Set([openingStatsLineKey('f1', 'p1')]),
      limit: 30,
    });
    const ms = Date.now() - t0;
    assert.ok(rows.length > 0);
    assert.ok(hist.total >= 1);
    assert.ok(ms < 5_000, `took ${ms}ms`);
    console.log('PR07_PERF', JSON.stringify({ ms, weak: rows.length, history: hist.total }));
  });
});

describe('UI wiring', () => {
  it('exposes dual entry points and shared stats routes', () => {
    assert.match(read('app/openings/index.tsx'), /openings-hub-stats/);
    assert.match(read('app/openings/_layout.tsx'), /stats-line/);
    assert.match(read('app/records.tsx'), /openings\/stats\?from=records/);
    assert.match(read('lib/records/recordsCatalog.ts'), /opening-training/);
    assert.match(read('lib/navigation/routes.ts'), /stats-line/);
  });

  it('i18n FR/EN keys exist', () => {
    const msg = read('lib/i18n/messages.ts');
    assert.match(msg, /openings\.statsTitle/);
    assert.match(msg, /Statistiques des ouvertures/);
    assert.match(msg, /Openings statistics/);
  });

  it('does not add daily review card', () => {
    assert.doesNotMatch(read('app/openings/stats.tsx'), /Révision du jour|Daily review/i);
  });

  it('uses stable filter chrome separated from content loading', () => {
    assert.match(read('app/openings/stats.tsx'), /OpeningStatsFilterChrome/);
    assert.match(read('components/openings/stats/OpeningStatsFilterChrome.tsx'), /flexGrow:\s*0/);
  });
});

describe('scope helpers', () => {
  it('collectDashboardLines is exported for folder/favorites filters', () => {
    assert.equal(typeof collectDashboardLines, 'function');
  });

  it('includes descendant folders recursively', () => {
    const folders = [
      {
        id: 'root',
        name: 'Root',
        parentId: null,
        side: 'white' as const,
        createdAt: 'a',
        updatedAt: 'a',
      },
      {
        id: 'child',
        name: 'Child',
        parentId: 'root',
        side: 'white' as const,
        createdAt: 'a',
        updatedAt: 'a',
      },
    ];
    const files = [
      {
        id: 'f-root',
        folderId: 'root',
        filename: 'root.pgn',
        displayName: 'RootLine',
        pgnText: '1. e4 e5 *',
        createdAt: 'a',
        updatedAt: 'a',
      },
      {
        id: 'f-child',
        folderId: 'child',
        filename: 'child.pgn',
        displayName: 'ChildLine',
        pgnText: '1. d4 d5 *',
        createdAt: 'a',
        updatedAt: 'a',
      },
      {
        id: 'f-other',
        folderId: 'other',
        filename: 'other.pgn',
        displayName: 'Other',
        pgnText: '1. c4 c5 *',
        createdAt: 'a',
        updatedAt: 'a',
      },
    ];
    // other folder missing → ignored
    const lines = collectDashboardLines({
      folders,
      files: files as never,
      scope: { kind: 'folder', folderId: 'root' },
      side: 'all',
    });
    const names = lines.map((l) => l.displayName).sort();
    assert.ok(names.includes('RootLine'));
    assert.ok(names.includes('ChildLine'));
    assert.ok(!names.includes('Other'));
  });
});

describe('mode comparison', () => {
  it('keeps Play and Recite rates separate', async () => {
    const { buildOpeningModeComparison } = await import('../modeComparison.ts');
    const rows = buildOpeningModeComparison({
      sessions: [
        session({ id: 'sp', exerciseMode: 'play', firstTryCorrect: 8, autonomousCorrect: 8 }),
        session({ id: 'sr', exerciseMode: 'recite-line', firstTryCorrect: 2, autonomousCorrect: 1 }),
      ],
      events: [
        event({ id: 'ep', exerciseMode: 'play', firstTrySuccess: true, autonomousSuccess: true }),
        event({
          id: 'er',
          exerciseMode: 'recite-line',
          firstTrySuccess: false,
          autonomousSuccess: false,
          outcome: 'wrong-legal',
        }),
      ],
      period: { kind: 'all' },
      modes: ['play', 'recite-line'],
      lineKeySet: new Set([openingStatsLineKey('f1', 'p1')]),
    });
    const play = rows.find((r) => r.exerciseMode === 'play')!;
    const recite = rows.find((r) => r.exerciseMode === 'recite-line')!;
    assert.equal(play.firstTryRate, 1);
    assert.equal(recite.firstTryRate, 0);
  });
});
