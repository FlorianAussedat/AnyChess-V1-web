/**
 * Unified openings statistics (0.0.8) — aggregation + board/blind comparison.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOARD_BLIND_MIN_EVALUATED,
  boardBlindAnalysisKind,
  buildBoardBlindComparison,
  buildOpeningProgression,
  buildOpeningStatsOverview,
  buildWeakPlyRows,
  UNIFIED_RATE_MODES,
} from '../index.ts';
import type { OpeningMoveAttemptEvent, OpeningTrainingSession } from '../../openingStats/types.ts';
import { emptyAdaptiveState } from '../../openingRevision/index.ts';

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

const line = {
  fileId: 'f1',
  pathId: 'p1',
  folderId: 'fold',
  side: 'white' as const,
  displayName: 'A',
  folderName: 'F',
  pathSans: ['e4'],
  contentRevision: 0,
  favorite: false,
  tags: [] as string[],
};

describe('unified rate aggregation', () => {
  it('pools Play + Recite by event denominators (not average of percentages)', () => {
    // Play: 9/10 first-try. Recite: 1/10 first-try. Weighted = 10/20 = 50%, not (90+10)/2.
    // Distinct plyIndex per presentation (ply-dedupe contract).
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 10; i += 1) {
      events.push(
        event({
          id: `p${i}`,
          sessionId: 'sp',
          plyIndex: i,
          exerciseMode: 'play',
          firstTrySuccess: i < 9,
          autonomousSuccess: i < 9,
          outcome: i < 9 ? 'correct-first-try' : 'wrong-legal',
          atMs: Date.parse('2024-06-02T10:00:00.000Z') + i,
          atIso: new Date(Date.parse('2024-06-02T10:00:00.000Z') + i).toISOString(),
        }),
      );
      events.push(
        event({
          id: `r${i}`,
          sessionId: 'sr',
          plyIndex: i,
          exerciseMode: 'recite-line',
          firstTrySuccess: i < 1,
          autonomousSuccess: i < 1,
          outcome: i < 1 ? 'correct-first-try' : 'wrong-legal',
          atMs: Date.parse('2024-06-02T11:00:00.000Z') + i,
          atIso: new Date(Date.parse('2024-06-02T11:00:00.000Z') + i).toISOString(),
        }),
      );
    }
    const overview = buildOpeningStatsOverview({
      lines: [line],
      sessions: [
        session({ id: 'sp', exerciseMode: 'play' }),
        session({ id: 'sr', exerciseMode: 'recite-line' }),
      ],
      events,
      masteryStates: [],
      period: { kind: 'all' },
      modes: [...UNIFIED_RATE_MODES],
    });
    assert.equal(overview.evaluatedMoves, 20);
    assert.ok(overview.firstTryRate != null);
    assert.equal(Math.round(overview.firstTryRate! * 100), 50);
  });

  it('handles unequal volumes between modes', () => {
    const events = [
      ...Array.from({ length: 30 }, (_, i) =>
        event({
          id: `p${i}`,
          sessionId: 'sp',
          plyIndex: i,
          exerciseMode: 'play',
          firstTrySuccess: true,
          autonomousSuccess: true,
          outcome: 'correct-first-try',
          atMs: 1_000 + i,
          atIso: new Date(1_000 + i).toISOString(),
        }),
      ),
      event({
        id: 'r0',
        sessionId: 'r',
        plyIndex: 0,
        exerciseMode: 'recite-line',
        firstTrySuccess: false,
        autonomousSuccess: false,
        outcome: 'wrong-legal',
        atMs: 2_000,
        atIso: new Date(2_000).toISOString(),
      }),
    ];
    const overview = buildOpeningStatsOverview({
      lines: [line],
      sessions: [
        session({ id: 'sp', exerciseMode: 'play' }),
        session({ id: 'r', exerciseMode: 'recite-line' }),
      ],
      events,
      masteryStates: [],
      period: { kind: 'all' },
    });
    assert.equal(overview.evaluatedMoves, 31);
    assert.equal(Math.round(overview.firstTryRate! * 100), Math.round((30 / 31) * 100));
  });

  it('excludes revealed outcomes from autonomous success', () => {
    const events = [
      event({
        id: 'ok',
        plyIndex: 0,
        firstTrySuccess: true,
        autonomousSuccess: true,
        outcome: 'correct-first-try',
      }),
      event({
        id: 'rev',
        plyIndex: 1,
        firstTrySuccess: false,
        autonomousSuccess: false,
        revealed: true,
        outcome: 'revealed',
        atMs: Date.parse('2024-06-01T10:06:00.000Z'),
        atIso: '2024-06-01T10:06:00.000Z',
      }),
    ];
    const overview = buildOpeningStatsOverview({
      lines: [line],
      sessions: [session({})],
      events,
      masteryStates: [],
      period: { kind: 'all' },
    });
    assert.equal(overview.evaluatedMoves, 2);
    assert.equal(overview.autonomousRate, 0.5);
    assert.equal(overview.firstTryRate, 0.5);
  });

  it('review sessions count for activity while empty denominators stay null', () => {
    const overview = buildOpeningStatsOverview({
      lines: [line],
      sessions: [
        session({
          id: 'review-only',
          exerciseMode: 'review',
          expectedUserMoves: 0,
          presentedUserMoves: 0,
          resolvedUserMoves: 0,
          firstTryCorrect: 0,
          autonomousCorrect: 0,
        }),
      ],
      events: [],
      masteryStates: [],
      period: { kind: 'all' },
    });
    assert.equal(overview.completedSessions, 1);
    assert.equal(overview.linesWorked, 1);
    assert.equal(overview.firstTryRate, null);
    assert.equal(overview.autonomousRate, null);
  });

  it('single-mode users still get a global rate', () => {
    const events = Array.from({ length: 4 }, (_, i) =>
      event({
        id: `only${i}`,
        plyIndex: i,
        exerciseMode: 'play',
        firstTrySuccess: i < 3,
        autonomousSuccess: i < 3,
        outcome: i < 3 ? 'correct-first-try' : 'wrong-legal',
        atMs: 10_000 + i,
        atIso: new Date(10_000 + i).toISOString(),
      }),
    );
    const overview = buildOpeningStatsOverview({
      lines: [line],
      sessions: [session({ exerciseMode: 'play' })],
      events,
      masteryStates: [],
      period: { kind: 'all' },
    });
    assert.equal(overview.firstTryRate, 0.75);
  });

  it('exposes a single repertoire mastery score from one state per line', () => {
    const masteryStates = [
      {
        ...emptyAdaptiveState({
          fileId: 'f1',
          pathId: 'p1',
          contentRevision: 0,
          exerciseMode: 'play',
          trainingSide: 'white',
        }),
        scorePercent: 80,
        status: 'mastered' as const,
      },
      {
        ...emptyAdaptiveState({
          fileId: 'f1',
          pathId: 'p1',
          contentRevision: 0,
          exerciseMode: 'recite-line',
          trainingSide: 'white',
        }),
        scorePercent: 40,
        status: 'fragile' as const,
      },
    ];
    const overview = buildOpeningStatsOverview({
      lines: [line],
      sessions: [],
      events: [],
      masteryStates,
      period: { kind: 'all' },
    });
    // Fragile recite preferred → score 40, not average of 80 and 40.
    assert.equal(overview.masteryScoreAverage, 40);
    assert.equal(overview.mastery.fragile, 1);
  });
});

describe('board / blind comparison', () => {
  it('computes absolute percentage-point deltas with sufficient samples', () => {
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < BOARD_BLIND_MIN_EVALUATED; i += 1) {
      events.push(
        event({
          id: `board${i}`,
          exerciseMode: 'play',
          plyIndex: i,
          firstTrySuccess: true,
          autonomousSuccess: true,
          outcome: 'correct-first-try',
          atMs: 1_000 + i,
          atIso: new Date(1_000 + i).toISOString(),
        }),
      );
      events.push(
        event({
          id: `blind${i}`,
          exerciseMode: 'recite-line',
          plyIndex: i,
          firstTrySuccess: i < 13, // 13/20 = 65%
          autonomousSuccess: i < 13,
          outcome: i < 13 ? 'correct-first-try' : 'wrong-legal',
          atMs: 2_000 + i,
          atIso: new Date(2_000 + i).toISOString(),
        }),
      );
    }
    const cmp = buildBoardBlindComparison({
      events,
      period: { kind: 'all' },
      lineKeySet: new Set(['f1:p1']),
    });
    assert.equal(cmp.sufficientSample, true);
    assert.equal(cmp.withBoard.firstTryRate, 1);
    assert.equal(Math.round(cmp.withoutBoard.firstTryRate! * 100), 65);
    assert.equal(cmp.deltaPoints, 35);
    assert.equal(boardBlindAnalysisKind(cmp.deltaPoints), 'boardHigher');
    assert.equal(boardBlindAnalysisKind(0), 'equal');
    assert.equal(boardBlindAnalysisKind(-10), 'blindHigher');
    assert.equal(boardBlindAnalysisKind(null), 'insufficient');
  });

  it('refuses conclusions below the documented sample threshold', () => {
    const events = [
      event({ id: 'a', exerciseMode: 'play' }),
      event({
        id: 'b',
        exerciseMode: 'recite-line',
        firstTrySuccess: false,
        autonomousSuccess: false,
        outcome: 'wrong-legal',
        atMs: 2_000,
        atIso: new Date(2_000).toISOString(),
      }),
    ];
    const cmp = buildBoardBlindComparison({
      events,
      period: { kind: 'all' },
      lineKeySet: new Set(['f1:p1']),
    });
    assert.equal(cmp.sufficientSample, false);
    assert.equal(cmp.deltaPoints, null);
    assert.equal(cmp.minEvaluatedRequired, BOARD_BLIND_MIN_EVALUATED);
  });

  it('prefers common lines when both sides have enough shared volume', () => {
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < BOARD_BLIND_MIN_EVALUATED; i += 1) {
      events.push(
        event({
          id: `cplay${i}`,
          exerciseMode: 'play',
          plyIndex: i,
          line: {
            fileId: 'f1',
            pathId: 'p1',
            contentRevision: 0,
            chessFingerprint: null,
            side: 'white',
          },
          firstTrySuccess: true,
          autonomousSuccess: true,
          outcome: 'correct-first-try',
          atMs: 1_000 + i,
          atIso: new Date(1_000 + i).toISOString(),
        }),
      );
      events.push(
        event({
          id: `cblind${i}`,
          exerciseMode: 'recite-line',
          plyIndex: i,
          line: {
            fileId: 'f1',
            pathId: 'p1',
            contentRevision: 0,
            chessFingerprint: null,
            side: 'white',
          },
          firstTrySuccess: false,
          autonomousSuccess: false,
          outcome: 'wrong-legal',
          atMs: 2_000 + i,
          atIso: new Date(2_000 + i).toISOString(),
        }),
      );
    }
    // Extra play-only line that would bias non-common comparison upward.
    for (let i = 0; i < BOARD_BLIND_MIN_EVALUATED; i += 1) {
      events.push(
        event({
          id: `extra${i}`,
          exerciseMode: 'play',
          plyIndex: i,
          line: {
            fileId: 'f2',
            pathId: 'p2',
            contentRevision: 0,
            chessFingerprint: null,
            side: 'white',
          },
          firstTrySuccess: true,
          autonomousSuccess: true,
          outcome: 'correct-first-try',
          atMs: 3_000 + i,
          atIso: new Date(3_000 + i).toISOString(),
        }),
      );
    }
    const cmp = buildBoardBlindComparison({
      events,
      period: { kind: 'all' },
      lineKeySet: new Set(['f1:p1', 'f2:p2']),
    });
    assert.equal(cmp.usedCommonLines, true);
    assert.equal(cmp.commonLineCount, 1);
    assert.equal(cmp.withBoard.evaluatedMoves, BOARD_BLIND_MIN_EVALUATED);
  });
});

describe('unified weak plies + progression', () => {
  it('merges errors across modes for the same ply without double-counting rows', () => {
    const events = [
      event({
        id: 'p',
        exerciseMode: 'play',
        plyIndex: 2,
        firstTrySuccess: false,
        autonomousSuccess: false,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
      }),
      event({
        id: 'r',
        exerciseMode: 'recite-line',
        plyIndex: 2,
        firstTrySuccess: false,
        autonomousSuccess: false,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
        atMs: Date.parse('2024-06-01T10:07:00.000Z'),
        atIso: '2024-06-01T10:07:00.000Z',
      }),
    ];
    const rows = buildWeakPlyRows({
      events,
      period: { kind: 'all' },
      modes: [...UNIFIED_RATE_MODES],
      lineKeySet: new Set(['f1:p1']),
    });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.timesAsked, 2);
    assert.equal(rows[0]!.wrongLegal, 2);
    assert.deepEqual(rows[0]!.exerciseModes.sort(), ['play', 'recite-line']);
  });

  it('does not invent 0% mastery on empty historical buckets', () => {
    const points = buildOpeningProgression({
      sessions: [],
      events: [],
      period: { kind: 'lastDays', days: 7, nowMs: Date.parse('2024-06-10T00:00:00.000Z') },
      periodPreset: '7d',
      modes: [...UNIFIED_RATE_MODES],
      lineKeySet: new Set(['f1:p1']),
      nowMs: Date.parse('2024-06-10T00:00:00.000Z'),
    });
    assert.ok(points.length > 0);
    for (const p of points) {
      assert.equal(p.empty, true);
      assert.equal(p.firstTryRate, null);
      assert.equal(p.autonomousRate, null);
      assert.equal(p.masteryAverage, null);
    }
  });
});

describe('unified UI / i18n contracts', () => {
  it('removes mode filter chips and multi-mode progress overlays', () => {
    const chrome = read('components/openings/stats/OpeningStatsFilterChrome.tsx');
    assert.doesNotMatch(chrome, /stats-mode-row/);
    const src = read('app/openings/stats.tsx');
    assert.doesNotMatch(src, /stats-compare-/);
    assert.doesNotMatch(src, /MODE_COMPARE_COLORS/);
    assert.doesNotMatch(src, /stats-board-blind/);
    assert.match(src, /RevisionScoreProgress/);
    assert.doesNotMatch(src, /stats-period-performance/);
    const score = read('components/openings/RevisionScore.tsx');
    assert.match(score, /\['play', 'recite'\]/);
    assert.match(score, /Qualité des exercices/);
    assert.match(src, /stats-progress-acquisitions/);
  });

  it('scopes OptionChip preventClip to stats chrome (no global flexShrink default)', () => {
    const chip = read('components/ui/OptionChip.tsx');
    assert.match(chip, /preventClip\s*=\s*false/);
    assert.match(chip, /numberOfLines=\{1\}/);
    assert.match(chip, /chipNoClip/);
    const chrome = read('components/openings/stats/OpeningStatsFilterChrome.tsx');
    assert.match(chrome, /preventClip/);
    // Other high-traffic chip hosts keep default behaviour
    assert.doesNotMatch(read('components/openings/tree/OpeningTreeScopePanel.tsx'), /preventClip/);
    assert.doesNotMatch(read('app/parametres.tsx'), /preventClip/);
    assert.doesNotMatch(read('components/puzzles/PuzzleFilterChip.tsx'), /preventClip/);
  });

  it('covers FR/EN board-blind and empty-progress copy with correct direction', () => {
    const msg = read('lib/i18n/messages.ts');
    for (const key of [
      'statsBoardBlindTitle',
      'statsBoardBlindWithBoard',
      'statsBoardBlindWithoutBoard',
      'statsBoardBlindInsufficient',
      'statsBoardBlindEqual',
      'statsBoardBlindBoardHigher',
      'statsBoardBlindBlindHigher',
      'statsProgressNotEnoughData',
      'statsMetricMasteryScore',
    ]) {
      assert.match(msg, new RegExp(`openings\\.${key}`));
    }
    assert.match(msg, /Avec ou sans échiquier/);
    assert.match(msg, /With or without board/);
    assert.match(msg, /Pas encore assez de données/);
    assert.match(msg, /Not enough data yet/);
    // BlindHigher must describe advantage WITHOUT board (not the same as BoardHigher)
    assert.match(
      msg,
      /statsBoardBlindBlindHigher': 'Ton taux de réussite est supérieur de \{\{points\}\} points sans échiquier\./,
    );
    assert.match(
      msg,
      /statsBoardBlindBlindHigher': 'Your success rate is \{\{points\}\} points higher without a board\./,
    );
    assert.doesNotMatch(
      msg,
      /statsBoardBlindBlindHigher': 'Ton taux de réussite est inférieur de \{\{points\}\} points sans échiquier\./,
    );
  });
});
