/**
 * Lot 07 — reading modes, aggregation, search, targeted training, health.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildOpeningTree } from '../buildTree.ts';
import {
  knowledgeVisualForNode,
  difficultyVisualFromPerformance,
} from '../nodeVisual.ts';
import { buildNodeMovePerformance } from '../nodeDifficulty.ts';
import { buildTargetedTrainingScope } from '../targetedTraining.ts';
import { searchOpeningTree } from '../treeSearch.ts';
import {
  buildRepertoireHealthReport,
  healthReportSuggestsMissingVariants,
} from '../repertoireHealth.ts';
import {
  TREE_FREQUENT_ERROR_MIN_PRESENTATIONS,
  TREE_KNOWLEDGE_COLORS,
  TREE_DIFFICULTY_COLORS,
} from '../readingMode.ts';
import type { OpeningTreeLineRef } from '../types.ts';
import type { PedagogicalLineState } from '../../openingPedagogy/types.ts';
import type { OpeningMoveAttemptEvent } from '../../openingStats/types.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import { emptyOpeningReviewLineActivation } from '../../repertoire/openingReviewLineActivation.ts';
import { KNOWLEDGE_STATE_COLORS } from '../../openingStatsDashboard/visualTokens.ts';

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

describe('Lot 07 knowledge aggregation', () => {
  it('does not paint a mixed branch as acquired because one line is acquired', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'f',
          pathId: 'a',
          pathSans: ['e4', 'c5', 'Nf3'],
          displayName: 'Open',
        }),
        line({
          fileId: 'f',
          pathId: 'b',
          pathSans: ['e4', 'c5', 'Nc3'],
          displayName: 'Closed',
        }),
      ],
    });
    const c5 = [...forest.nodes.values()].find((n) => n.san === 'c5')!;
    assert.ok(c5);
    const states = new Map<string, PedagogicalLineState>([
      [openingStatsLineKey('f', 'a'), ped('f', 'a', 'acquired')],
      [openingStatsLineKey('f', 'b'), ped('f', 'b', 'unworked')],
    ]);
    const visual = knowledgeVisualForNode({
      node: c5,
      pedagogicalStates: states,
    });
    assert.equal(visual.mixed, true);
    assert.equal(visual.uniformState, null);
    assert.ok(visual.segments.length >= 2);
    assert.notEqual(visual.uniformState, 'acquired');
  });

  it('reuses Lot 06 knowledge palette', () => {
    assert.equal(TREE_KNOWLEDGE_COLORS.acquired, KNOWLEDGE_STATE_COLORS.acquired);
    assert.equal(TREE_KNOWLEDGE_COLORS.learning, '#7DADE0');
  });
});

describe('Lot 07 difficulty bands', () => {
  it('marks frequent errors only at ≥3 distinct presentations with a miss', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f', pathId: 'p', pathSans: ['e4', 'e5', 'Nf3'] }),
      ],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    const events: OpeningMoveAttemptEvent[] = [];
    for (let i = 0; i < TREE_FREQUENT_ERROR_MIN_PRESENTATIONS; i += 1) {
      events.push({
        id: `e${i}`,
        sessionId: `s${i}`,
        line: {
          fileId: 'f',
          pathId: 'p',
          contentRevision: 1,
          chessFingerprint: null,
          side: 'white',
        },
        exerciseMode: 'play',
        trainingSide: 'white',
        plyIndex: 2,
        fenBefore: null,
        expectedSan: 'Nf3',
        proposedSan: 'Nc3',
        attemptsOnPly: 1,
        wrongCountOnPly: 1,
        firstTrySuccess: false,
        autonomousSuccess: false,
        assisted: false,
        revealed: false,
        hintUsed: false,
        responseTimeMs: null,
        outcome: 'wrong-legal',
        atMs: i,
        atIso: `2026-01-0${i + 1}T10:00:00.000Z`,
      });
    }
    const perf = buildNodeMovePerformance({ node: nf3, events });
    assert.equal(perf.presentationsWithError, 3);
    assert.equal(perf.isFrequentError, true);
    const visual = difficultyVisualFromPerformance(perf);
    assert.equal(visual.band, 'frequent');
    assert.equal(visual.color, TREE_DIFFICULTY_COLORS.frequent);
  });

  it('unknown when never evaluated', () => {
    const visual = difficultyVisualFromPerformance(null);
    assert.equal(visual.band, 'unknown');
  });
});

describe('Lot 07 search & targeted training', () => {
  it('finds lines by SAN and FEN without inventing hits', () => {
    const forest = buildOpeningTree({
      lines: [
        line({
          fileId: 'f',
          pathId: 'sic',
          pathSans: ['e4', 'c5'],
          displayName: 'Sicilian',
          folderName: 'Noirs',
        }),
        line({
          fileId: 'f',
          pathId: 'fr',
          pathSans: ['e4', 'e6'],
          displayName: 'French',
          folderName: 'Noirs',
        }),
      ],
    });
    const byName = searchOpeningTree({ forest, query: 'sicil' });
    assert.ok(byName.some((h) => h.kind === 'opening-name'));
    const bySan = searchOpeningTree({ forest, query: 'e4 c5' });
    assert.ok(bySan.some((h) => h.kind === 'san-sequence'));
    const empty = searchOpeningTree({ forest, query: '   ' });
    assert.equal(empty.length, 0);
  });

  it('review scope excludes deactivated lines; learn keeps them', () => {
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
    const learn = buildTargetedTrainingScope({
      forest,
      node: root,
      kind: 'learn',
      selection: 'all-branch',
      foldersById: foldersById as never,
      filesById: filesById as never,
      activationSnap: snap,
    });
    assert.equal(learn.lineCount, 2);
    const review = buildTargetedTrainingScope({
      forest,
      node: root,
      kind: 'review',
      selection: 'all-branch',
      foldersById: foldersById as never,
      filesById: filesById as never,
      activationSnap: snap,
    });
    // f2 file disabled → not effectively activated
    assert.equal(review.lineCount, 1);
    assert.equal(review.lines[0]!.fileId, 'f1');
  });

  it('mid-line start is honest about beginning-of-line exercises', () => {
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

describe('Lot 07 repertoire health', () => {
  it('flags unreadable PGN and never suggests missing variants', () => {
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
      skippedTreeLines: [
        {
          lineKey: 'f:p',
          fileId: 'bad',
          pathId: 'p',
          reason: 'illegal-san',
          displayName: 'Bad',
          failedSan: 'Ke9',
        },
      ],
    });
    assert.ok(report.issues.some((i) => i.code === 'pgn-unreadable'));
    assert.ok(report.issues.some((i) => i.code === 'illegal-move'));
    assert.equal(healthReportSuggestsMissingVariants(report), false);
  });
});
