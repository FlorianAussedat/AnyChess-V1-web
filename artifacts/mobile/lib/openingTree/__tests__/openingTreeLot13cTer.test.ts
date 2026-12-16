/**
 * Lot 13C ter — compact filters, perimeter line filtering, first-try difficulty colors.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { DEFAULT_FEN } from '../../repertoire/repertoireTree.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import type { PedagogicalLineState } from '../../openingPedagogy/types.ts';
import { emptyOpeningReviewLineActivation } from '../../repertoire/openingReviewLineActivation.ts';
import {
  buildOpeningTree,
  colorFromFirstTryErrorRate,
  difficultyVisualFromPerformance,
  filterForestByPedagogicalPerimeter,
  firstTryErrorRate,
  performanceFromSessions,
  TREE_FIRST_TRY_ERROR_COLORS,
  type OpeningTreeLineRef,
} from '../index.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function line(
  partial: Partial<OpeningTreeLineRef> &
    Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'pathSans'>,
): OpeningTreeLineRef {
  return {
    folderId: 'folder',
    displayName: partial.pathId,
    folderName: 'F',
    side: 'white',
    contentRevision: 0,
    startFen: DEFAULT_FEN,
    favorite: false,
    tags: [],
    ...partial,
  };
}

function ped(
  fileId: string,
  pathId: string,
  state: string,
): PedagogicalLineState {
  return {
    fileId,
    pathId,
    contentRevision: 0,
    state: state as PedagogicalLineState['state'],
    independentRcaCount: 0,
    everAcquired: state === 'acquired',
    presentations: [],
    limitedHistoricalData: false,
    independentRcaNeeded: 0,
  };
}

describe('Lot 13C ter first-try error rate colors', () => {
  it('maps error-rate bands to Lot 06 accent palette', () => {
    assert.equal(colorFromFirstTryErrorRate(0), TREE_FIRST_TRY_ERROR_COLORS.none);
    assert.equal(colorFromFirstTryErrorRate(0.1), TREE_FIRST_TRY_ERROR_COLORS.low);
    assert.equal(colorFromFirstTryErrorRate(0.24), TREE_FIRST_TRY_ERROR_COLORS.low);
    assert.equal(colorFromFirstTryErrorRate(0.25), TREE_FIRST_TRY_ERROR_COLORS.high);
    assert.equal(colorFromFirstTryErrorRate(null), TREE_FIRST_TRY_ERROR_COLORS.unknown);
  });

  it('derives rate from autonomous first-try presentations only', () => {
    const perf = performanceFromSessions(
      new Map([
        [
          's1',
          {
            sessionId: 's1',
            atIso: '2026-01-01T00:00:00.000Z',
            hadWrong: true,
            hadReveal: false,
            hadAssist: false,
            autonomousFirstTry: 'error',
            helpBeforeAutonomous: false,
            hints: 0,
          },
        ],
        [
          's2',
          {
            sessionId: 's2',
            atIso: '2026-01-02T00:00:00.000Z',
            hadWrong: false,
            hadReveal: false,
            hadAssist: false,
            autonomousFirstTry: 'success',
            helpBeforeAutonomous: false,
            hints: 0,
          },
        ],
      ]),
    );
    assert.equal(perf.firstTryAutonomousErrors, 1);
    assert.equal(firstTryErrorRate(perf), 0.5);
    const visual = difficultyVisualFromPerformance(perf);
    assert.equal(visual.color, TREE_FIRST_TRY_ERROR_COLORS.high);
    assert.equal(visual.firstTryErrorRate, 0.5);
  });

  it('unknown visual when denominator is empty — no fake rate', () => {
    const visual = difficultyVisualFromPerformance(null);
    assert.equal(visual.firstTryErrorRate, null);
    assert.equal(visual.color, TREE_FIRST_TRY_ERROR_COLORS.unknown);
  });
});

describe('Lot 13C ter pedagogical perimeter', () => {
  it('rebuilds forest from matching lines and keeps ancestor plies', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'a', pathId: 'open', pathSans: ['e4', 'e5', 'Nf3'] }),
        line({ fileId: 'a', pathId: 'sic', pathSans: ['e4', 'c5', 'Nf3'] }),
      ],
    });
    const states = new Map([
      [openingStatsLineKey('a', 'open'), ped('a', 'open', 'acquired')],
      [openingStatsLineKey('a', 'sic'), ped('a', 'sic', 'unworked')],
    ]);
    const filtered = filterForestByPedagogicalPerimeter({
      source: forest,
      perimeter: 'acquired',
      ctx: {
        pedagogicalStates: states,
        activationSnap: emptyOpeningReviewLineActivation(),
        masteryStates: new Map(),
        masteryMode: 'review',
        frequentErrorLineKeys: new Set(),
      },
    });
    assert.equal(filtered.lines.length, 1);
    assert.ok(filtered.nodes.has(forest.roots[0]!));
    const labels = [...filtered.nodes.values()].map((n) => n.san);
    assert.deepEqual(labels.filter(Boolean), ['e4', 'e5', 'Nf3']);
    assert.equal(labels.includes('c5'), false);
  });

  it('returns an empty forest without mutating pedagogical state maps', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'a', pathId: 'p', pathSans: ['d4', 'd5'] })],
    });
    const states = new Map([
      [openingStatsLineKey('a', 'p'), ped('a', 'p', 'acquired')],
    ]);
    const filtered = filterForestByPedagogicalPerimeter({
      source: forest,
      perimeter: 'to-discover',
      ctx: {
        pedagogicalStates: states,
        activationSnap: emptyOpeningReviewLineActivation(),
        masteryStates: new Map(),
        masteryMode: 'review',
        frequentErrorLineKeys: new Set(),
      },
    });
    assert.equal(filtered.roots.length, 0);
    assert.equal(states.get(openingStatsLineKey('a', 'p'))!.state, 'acquired');
  });
});

describe('Lot 13C ter screen wiring', () => {
  it('uses compact filter toolbar and hides mastery captions in standard mode', () => {
    const tree = read('app/openings/tree.tsx');
    const panel = read('components/openings/tree/OpeningTreeScopePanel.tsx');
    assert.match(panel, /tree-filter-toolbar/);
    assert.match(panel, /tree-filter-camp/);
    assert.match(panel, /tree-filter-reading/);
    assert.match(panel, /tree-filter-perimeter/);
    assert.match(panel, /tree-filter-folder/);
    assert.doesNotMatch(panel, /OptionChip/);
    assert.match(tree, /filterForestByPedagogicalPerimeter/);
    assert.match(tree, /globalForestMovePerf/);
    assert.match(tree, /buildForestMovePerformance\(\{\s*forest: displayForest/s);
    assert.match(tree, /hideMasteryCaptions/);
    assert.doesNotMatch(tree, /hideMasteryCaptions=\{readingMode !== 'standard'\}/);
    assert.doesNotMatch(tree, /OpeningTreeReadingModeBar/);
    assert.match(tree, /tree-perimeter-empty/);
  });
});


describe('Lot 13C ter perimeter filter performance', () => {
  it('filters 100 / 1000 / 5000-line forests without pathological cost', () => {
    const sizes = [100, 1000, 5000] as const;
    const timings: Record<string, number> = {};
    for (const size of sizes) {
      const lines = Array.from({ length: size }, (_, i) =>
        line({
          fileId: `f${i % 40}`,
          pathId: `p${i}`,
          pathSans: ['e4', i % 2 === 0 ? 'e5' : 'c5', `N${(i % 6) + 1}`],
          side: i % 2 === 0 ? 'white' : 'black',
        }),
      );
      const forest = buildOpeningTree({ lines });
      const states = new Map(
        lines.map((l, i) => [
          openingStatsLineKey(l.fileId, l.pathId),
          ped(
            l.fileId,
            l.pathId,
            (['acquired', 'learning', 'fragile', 'unworked'] as const)[i % 4]!,
          ),
        ]),
      );
      const t0 = performance.now();
      const filtered = filterForestByPedagogicalPerimeter({
        source: forest,
        perimeter: 'acquired',
        ctx: {
          pedagogicalStates: states,
          activationSnap: emptyOpeningReviewLineActivation(),
          masteryStates: new Map(),
          masteryMode: 'review',
          frequentErrorLineKeys: new Set(),
        },
      });
      timings[`n${size}`] = performance.now() - t0;
      assert.ok(filtered.nodes.size >= 0);
      assert.ok(filtered.nodes.size <= forest.nodes.size);
    }
    // Soft budgets for local CI VM (ms) — not Pixel proof.
    assert.ok(timings.n100! < 250, `100 lines ${timings.n100}`);
    assert.ok(timings.n1000! < 1500, `1000 lines ${timings.n1000}`);
    assert.ok(timings.n5000! < 8000, `5000 lines ${timings.n5000}`);
    console.log('LOT13C_TER_PERIMETER_MS', JSON.stringify(timings));
  });
});
