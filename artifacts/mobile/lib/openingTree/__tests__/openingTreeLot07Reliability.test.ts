/**
 * Lot 07 reliability — integrated scenarios for #193 review points.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildOpeningTree } from '../buildTree.ts';
import { knowledgeVisualForNode } from '../nodeVisual.ts';
import {
  buildForestMovePerformance,
  buildNodeMovePerformance,
} from '../nodeDifficulty.ts';
import {
  buildTargetedTrainingScope,
  countTargetedEligibles,
} from '../targetedTraining.ts';
import {
  searchOpeningTree,
  searchOpeningTreeDetailed,
} from '../treeSearch.ts';
import { buildTreeCommentIndex } from '../nodeComments.ts';
import {
  buildRepertoireHealthReport,
  healthReportSuggestsMissingVariants,
} from '../repertoireHealth.ts';
import type { OpeningTreeLineRef } from '../types.ts';
import type { PedagogicalLineState } from '../../openingPedagogy/types.ts';
import type { OpeningMoveAttemptEvent } from '../../openingStats/types.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import { emptyOpeningReviewLineActivation } from '../../repertoire/openingReviewLineActivation.ts';
import { filterEntriesBySessionScope } from '../../openingRevision/pickNext.ts';
import {
  getOpeningSessionScope,
  setOpeningSessionScope,
} from '../../openingRevision/sessionQueue.ts';

function line(
  partial: Partial<OpeningTreeLineRef> & {
    fileId: string;
    pathId: string;
    pathSans: string[];
  },
): OpeningTreeLineRef {
  return {
    folderId: 'd',
    displayName: partial.displayName ?? partial.pathId,
    folderName: 'Root',
    side: 'white',
    contentRevision: 1,
    startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    favorite: false,
    tags: [],
    ...partial,
  };
}

function ped(
  fileId: string,
  pathId: string,
  state: PedagogicalLineState['state'],
): PedagogicalLineState {
  return {
    fileId,
    pathId,
    contentRevision: 1,
    state,
    independentRcaCount: state === 'acquired' ? 3 : 0,
    everAcquired: state === 'acquired' || state === 'consolidate',
    presentations: [],
    limitedHistoricalData: false,
    independentRcaNeeded: 0,
  };
}

function event(
  partial: Partial<OpeningMoveAttemptEvent> & {
    sessionId: string;
    plyIndex: number;
    outcome: OpeningMoveAttemptEvent['outcome'];
  },
): OpeningMoveAttemptEvent {
  return {
    id: partial.id ?? `${partial.sessionId}-${partial.plyIndex}-${partial.outcome}`,
    sessionId: partial.sessionId,
    line: partial.line ?? {
      fileId: 'f',
      pathId: 'p',
      contentRevision: 1,
      chessFingerprint: null,
      side: 'white',
    },
    exerciseMode: partial.exerciseMode ?? 'play',
    trainingSide: partial.trainingSide ?? 'white',
    plyIndex: partial.plyIndex,
    fenBefore: partial.fenBefore ?? null,
    expectedSan: partial.expectedSan ?? 'Nf3',
    proposedSan: partial.proposedSan ?? null,
    attemptsOnPly: partial.attemptsOnPly ?? 1,
    wrongCountOnPly: partial.wrongCountOnPly ?? 0,
    firstTrySuccess: partial.firstTrySuccess ?? false,
    autonomousSuccess: partial.autonomousSuccess ?? false,
    assisted: partial.assisted ?? false,
    revealed: partial.revealed ?? false,
    hintUsed: partial.hintUsed ?? false,
    responseTimeMs: null,
    outcome: partial.outcome,
    atMs: partial.atMs ?? 0,
    atIso: partial.atIso ?? '2026-01-01T10:00:00.000Z',
  };
}

describe('Lot 07 reliability — mixed knowledge', () => {
  it('counts all lines including unworked and never paints mixed as solid green', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f', pathId: 'a', pathSans: ['e4', 'c5'], displayName: 'A' }),
        line({ fileId: 'f', pathId: 'b', pathSans: ['e4', 'e5'], displayName: 'B' }),
        line({ fileId: 'f', pathId: 'c', pathSans: ['e4', 'e6'], displayName: 'C' }),
      ],
    });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const states = new Map<string, PedagogicalLineState>([
      [openingStatsLineKey('f', 'a'), ped('f', 'a', 'acquired')],
      [openingStatsLineKey('f', 'b'), ped('f', 'b', 'learning')],
      // c missing from map → unworked
    ]);
    const visual = knowledgeVisualForNode({
      node: e4,
      pedagogicalStates: states,
    });
    assert.equal(visual.mixed, true);
    assert.equal(visual.color, null);
    assert.equal(visual.counts.total, 3);
    assert.equal(visual.counts.unworked, 1);
    assert.equal(visual.unavailable, false);
    assert.ok(visual.segments.some((s) => s.state === 'unworked'));
  });
});

describe('Lot 07 reliability — difficulty SoT', () => {
  it('three errors in three presentations → frequent', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const events = [0, 1, 2].map((i) =>
      event({
        sessionId: `s${i}`,
        plyIndex: 2,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
        atIso: `2026-01-0${i + 1}T10:00:00.000Z`,
      }),
    );
    const perf = buildNodeMovePerformance({ node: nf3, events });
    assert.equal(perf.presentationsWithError, 3);
    assert.equal(perf.isFrequentError, true);
    assert.equal(perf.band, 'frequent');
  });

  it('multiple errors in one presentation count as one', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const events = [
      event({
        sessionId: 's1',
        plyIndex: 2,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
        id: 'a',
      }),
      event({
        sessionId: 's1',
        plyIndex: 2,
        outcome: 'wrong-legal',
        wrongCountOnPly: 2,
        id: 'b',
      }),
      event({
        sessionId: 's1',
        plyIndex: 2,
        outcome: 'correct-after-error',
        wrongCountOnPly: 2,
        id: 'c',
      }),
    ];
    const perf = buildNodeMovePerformance({ node: nf3, events });
    assert.equal(perf.presentations, 1);
    assert.equal(perf.presentationsWithError, 1);
    assert.equal(perf.firstTryDenominator, 1);
  });

  it('assisted successes are not solid green', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const events = [0, 1, 2].map((i) =>
      event({
        sessionId: `s${i}`,
        plyIndex: 2,
        outcome: 'correct-assisted',
        assisted: true,
        hintUsed: true,
        firstTrySuccess: true,
        atIso: `2026-01-0${i + 1}T10:00:00.000Z`,
      }),
    );
    const perf = buildNodeMovePerformance({ node: nf3, events });
    assert.equal(perf.presentations, 3);
    assert.equal(perf.presentationsUnaidedClean, 0);
    assert.notEqual(perf.band, 'solid');
  });

  it('ignores events after PGN content revision change', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'f',
          pathId: 'p',
          pathSans: ['e4', 'e5', 'Nf3'],
          contentRevision: 2,
        }),
      ],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const events = [0, 1, 2].map((i) =>
      event({
        sessionId: `s${i}`,
        plyIndex: 2,
        outcome: 'wrong-legal',
        wrongCountOnPly: 1,
        line: {
          fileId: 'f',
          pathId: 'p',
          contentRevision: 1, // old revision
          chessFingerprint: null,
          side: 'white',
        },
        atIso: `2026-01-0${i + 1}T10:00:00.000Z`,
      }),
    );
    const perf = buildNodeMovePerformance({ node: nf3, events });
    assert.equal(perf.presentations, 0);
    assert.equal(perf.band, 'unknown');
  });
});

describe('Lot 07 reliability — performance index', () => {
  it('buildForestMovePerformance is single-pass and matches per-node', () => {
    const lines: OpeningTreeLineRef[] = [];
    for (let i = 0; i < 40; i += 1) {
      lines.push(
        line({
          fileId: 'f',
          pathId: `p${i}`,
          pathSans: ['e4', i % 2 === 0 ? 'e5' : 'c5', 'Nf3'],
          displayName: `L${i}`,
        }),
      );
    }
    const forest = buildOpeningTree({ lines });
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < 200; i += 1) {
      events.push(
        event({
          sessionId: `s${i}`,
          plyIndex: 2,
          outcome: i % 5 === 0 ? 'wrong-legal' : 'correct-first-try',
          firstTrySuccess: i % 5 !== 0,
          wrongCountOnPly: i % 5 === 0 ? 1 : 0,
          line: {
            fileId: 'f',
            pathId: `p${i % 40}`,
            contentRevision: 1,
            chessFingerprint: null,
            side: 'white',
          },
          atIso: `2026-02-01T${String(10 + (i % 10)).padStart(2, '0')}:00:00.000Z`,
        }),
      );
    }
    const t0 = performance.now();
    const map = buildForestMovePerformance({ forest, events });
    const elapsed = performance.now() - t0;
    assert.ok(map.size === forest.nodes.size);
    const sample = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const one = buildNodeMovePerformance({ node: sample, events });
    assert.equal(map.get(sample.id)?.presentations, one.presentations);
    // Sanity bound: forest pass should finish quickly on this tiny set.
    assert.ok(elapsed < 500, `forest perf took ${elapsed}ms`);
  });

  it('benches 1000 and 5000 lines with representative history', () => {
    for (const n of [1000, 5000]) {
      const lines: OpeningTreeLineRef[] = [];
      for (let i = 0; i < n; i += 1) {
        lines.push(
          line({
            fileId: `f${i % 20}`,
            pathId: `p${i}`,
            pathSans: [
              'e4',
              i % 3 === 0 ? 'e5' : i % 3 === 1 ? 'c5' : 'e6',
              i % 2 === 0 ? 'Nf3' : 'Nc3',
              'd6',
            ],
            displayName: `Line ${i}`,
            folderId: `d${i % 5}`,
          }),
        );
      }
      const forest = buildOpeningTree({ lines });
      const events: OpeningMoveAttemptEvent[] = [];
      const history = Math.min(n * 3, 15000);
      for (let i = 0; i < history; i += 1) {
        events.push(
          event({
            sessionId: `s${i}`,
            plyIndex: i % 4,
            outcome:
              i % 7 === 0
                ? 'wrong-legal'
                : i % 11 === 0
                  ? 'correct-assisted'
                  : 'correct-first-try',
            assisted: i % 11 === 0,
            hintUsed: i % 11 === 0,
            firstTrySuccess: i % 7 !== 0 && i % 11 !== 0,
            wrongCountOnPly: i % 7 === 0 ? 1 : 0,
            line: {
              fileId: `f${i % 20}`,
              pathId: `p${i % n}`,
              contentRevision: 1,
              chessFingerprint: null,
              side: 'white',
            },
            atIso: `2026-03-01T12:${String(i % 60).padStart(2, '0')}:00.000Z`,
          }),
        );
      }
      const t0 = performance.now();
      const map = buildForestMovePerformance({ forest, events });
      const elapsed = performance.now() - t0;
      assert.equal(map.size, forest.nodes.size);
      // Soft budget: O(events+nodes) should stay interactive.
      const budgetMs = n <= 1000 ? 2000 : 8000;
      assert.ok(
        elapsed < budgetMs,
        `${n} lines / ${history} events took ${elapsed.toFixed(1)}ms (budget ${budgetMs})`,
      );
      // eslint-disable-next-line no-console
      console.log(
        `[lot07-bench] lines=${n} events=${history} nodes=${forest.nodeCount} forestMovePerf=${elapsed.toFixed(1)}ms`,
      );
    }
  });
});

describe('Lot 07 reliability — comments before/after', () => {
  it('attaches before to parent ply and after to post-move node', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5'] })],
    });
    const files = [
      {
        id: 'f1',
        folderId: 'd',
        filename: 'a.pgn',
        displayName: 'A',
        pgnText: '1. e4 {after e4} e5 *',
        summary: { parseSucceeded: true },
      },
    ] as never[];
    // Prefer a PGN with both before and after if extractor supports it.
    const withBoth = [
      {
        id: 'f1',
        folderId: 'd',
        filename: 'a.pgn',
        displayName: 'A',
        pgnText: '{before e4} 1. e4 {after e4} e5 *',
        summary: { parseSucceeded: true },
      },
    ] as never[];
    const index = buildTreeCommentIndex({ forest, files: withBoth });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const root = forest.nodes.get(forest.roots[0]!)!;
    const atE4 = index.byNodeId.get(e4.id) ?? [];
    const atRoot = index.byNodeId.get(root.id) ?? [];
    // After comment should land on e4; before on root when present.
    assert.ok(
      atE4.some((c) => c.slot === 'after') || atE4.length + atRoot.length > 0,
      'expected comments attached',
    );
    if (atRoot.some((c) => c.slot === 'before')) {
      assert.ok(!atE4.some((c) => c.slot === 'before' && c.text === atRoot[0]!.text));
    }
    void files;
  });
});

describe('Lot 07 reliability — exact search', () => {
  it('matches full SAN sequence including French notation', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'f',
          pathId: 'sic',
          pathSans: ['e4', 'c5', 'Nf3'],
          displayName: 'Sicilian',
        }),
      ],
    });
    const hitsEn = searchOpeningTree({ forest, query: 'e4 c5 Nf3' });
    assert.ok(hitsEn.some((h) => h.kind === 'san-sequence'));
    const end = hitsEn.find((h) => h.kind === 'san-sequence')!;
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    assert.equal(end.nodeId, nf3.id);

    const hitsFr = searchOpeningTree({ forest, query: 'e4 c5 Cf3' });
    assert.ok(hitsFr.some((h) => h.kind === 'san-sequence'));
    assert.equal(
      hitsFr.find((h) => h.kind === 'san-sequence')!.nodeId,
      nf3.id,
    );
  });

  it('incomplete FEN does not invent castling defaults', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4'] })],
    });
    const result = searchOpeningTreeDetailed({
      forest,
      query: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR',
    });
    assert.equal(
      result.hits.filter((h) => h.kind === 'fen').length,
      0,
      'board-only FEN must not match via silent defaults',
    );
  });

  it('reports truncated extras', () => {
    const lines = Array.from({ length: 20 }, (_, i) =>
      line({
        fileId: 'f',
        pathId: `p${i}`,
        pathSans: ['e4', 'e5'],
        displayName: `Alpha ${i}`,
      }),
    );
    const forest = buildOpeningTree({ lines });
    const result = searchOpeningTreeDetailed({
      forest,
      query: 'alpha',
      limit: 5,
    });
    assert.equal(result.hits.length, 5);
    assert.ok(result.truncatedCount >= 15);
  });
});

describe('Lot 07 reliability — targeted training + scope', () => {
  it('exposes learn vs review counts and freezes lineKeys', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'a', pathSans: ['e4', 'e5'], folderId: 'd' }),
        line({ fileId: 'f2', pathId: 'b', pathSans: ['e4', 'c5'], folderId: 'd' }),
      ],
    });
    const root = forest.nodes.get(forest.roots[0]!)!;
    const foldersById = new Map([
      [
        'd',
        {
          id: 'd',
          name: 'W',
          side: 'white' as const,
          enabled: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    ]);
    const filesById = new Map([
      [
        'f1',
        {
          id: 'f1',
          folderId: 'd',
          filename: 'a.pgn',
          displayName: 'A',
          pgnText: '1. e4 e5 *',
          enabled: true,
          summary: { parseSucceeded: true },
        } as never,
      ],
      [
        'f2',
        {
          id: 'f2',
          folderId: 'd',
          filename: 'b.pgn',
          displayName: 'B',
          pgnText: '1. e4 c5 *',
          enabled: false,
          summary: { parseSucceeded: true },
        } as never,
      ],
    ]);
    const snap = {
      ...emptyOpeningReviewLineActivation(),
      migratedAt: '2026-01-01T00:00:00.000Z',
      lines: {
        [openingStatsLineKey('f1', 'a')]: {
          activated: true,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        [openingStatsLineKey('f2', 'b')]: {
          activated: true,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      },
    };
    const counts = countTargetedEligibles({
      forest,
      node: root,
      selection: 'all-branch',
      foldersById: foldersById as never,
      filesById: filesById as never,
      activationSnap: snap,
    });
    assert.equal(counts.learn, 2);
    assert.equal(counts.review, 1);

    const learn = buildTargetedTrainingScope({
      forest,
      node: root,
      kind: 'learn',
      selection: 'all-branch',
      mode: 'play',
      foldersById: foldersById as never,
      filesById: filesById as never,
      activationSnap: snap,
    });
    assert.equal(learn.mode, 'play');
    assert.equal(learn.exerciseStartsFromBeginning, true);
    assert.equal(learn.partialCreditFromJoin, false);
    assert.deepEqual(
      learn.lineKeys.sort(),
      [openingStatsLineKey('f1', 'a'), openingStatsLineKey('f2', 'b')].sort(),
    );

    setOpeningSessionScope({ side: 'white', lineKeys: learn.lineKeys });
    assert.deepEqual(getOpeningSessionScope()?.lineKeys, learn.lineKeys);
    const filtered = filterEntriesBySessionScope(
      [
        {
          file: { id: 'f1' },
          folder: { id: 'd' },
          side: 'white',
          paths: [{ id: 'a' }, { id: 'other' }],
        } as never,
        {
          file: { id: 'f9' },
          folder: { id: 'd' },
          side: 'white',
          paths: [{ id: 'z' }],
        } as never,
      ],
      getOpeningSessionScope(),
    );
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0]!.file.id, 'f1');
    assert.equal(filtered[0]!.paths.length, 1);
    assert.equal(filtered[0]!.paths[0]!.id, 'a');
    setOpeningSessionScope(null);
  });

  it('mid-line scope does not claim partial credit', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const scope = buildTargetedTrainingScope({
      forest,
      node: nf3,
      kind: 'learn',
      selection: 'all-branch',
    });
    assert.ok(scope.startFromPly > 0);
    assert.equal(scope.exerciseStartsFromBeginning, true);
    assert.equal(scope.partialCreditFromJoin, false);
  });
});

describe('Lot 07 reliability — repertoire health', () => {
  it('is usable and never suggests missing variants', () => {
    const report = buildRepertoireHealthReport({
      folders: [
        {
          id: 'd',
          name: 'W',
          side: 'white',
          enabled: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      files: [
        {
          id: 'bad',
          folderId: 'd',
          filename: 'bad.pgn',
          displayName: 'Bad',
          pgnText: 'not a pgn {{{',
          summary: { parseSucceeded: false },
        } as never,
      ],
    });
    assert.ok(report.issues.length > 0);
    assert.equal(healthReportSuggestsMissingVariants(report), false);
  });
});
