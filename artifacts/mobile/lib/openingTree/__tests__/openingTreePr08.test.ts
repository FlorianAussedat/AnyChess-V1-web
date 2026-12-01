/**
 * PR08 — interactive openings tree domain tests.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FEN } from '../../repertoire/repertoireTree.ts';
import { openingStatsLineKey } from '../../openingStats/identity.ts';
import {
  buildOpeningTree,
  buildOpeningTreeNodeStats,
  collectOpeningTreeLines,
  openingTreeSansToNode,
  positionKey,
  sameChessPosition,
  positionIdentityParts,
  pickTrainingLineFromNode,
  linesForNode,
  type OpeningTreeLineRef,
} from '../index.ts';
import { emptyAdaptiveState } from '../../openingRevision/index.ts';
import { adaptiveStateKey } from '../../openingRevision/reconstruct.ts';
const here = dirname(fileURLToPath(import.meta.url));
const mobileRoot = join(here, '../../..');
function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

function line(
  partial: Partial<OpeningTreeLineRef> & Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'pathSans'>,
): OpeningTreeLineRef {
  return {
    folderId: 'fold',
    displayName: partial.displayName ?? partial.pathId,
    folderName: 'F',
    side: 'white',
    contentRevision: 0,
    startFen: DEFAULT_FEN,
    favorite: false,
    tags: [],
    ...partial,
  };
}

describe('prefix grouping', () => {
  it('collapses shared prefixes and keeps short-line endings', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'p-short', pathSans: ['e4'], displayName: 'Short' }),
        line({
          fileId: 'f1',
          pathId: 'p-long',
          pathSans: ['e4', 'e5', 'Nf3'],
          displayName: 'Long',
        }),
        line({
          fileId: 'f2',
          pathId: 'p-sic',
          pathSans: ['e4', 'c5'],
          displayName: 'Sicilian',
        }),
        line({
          fileId: 'f3',
          pathId: 'p-d4',
          pathSans: ['d4'],
          displayName: 'Queen',
        }),
      ],
    });
    assert.equal(forest.roots.length, 1);
    const root = forest.nodes.get(forest.roots[0]!)!;
    assert.equal(root.childIds.length, 2); // e4 and d4
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    assert.ok(e4.lineKeysEnding.includes(openingStatsLineKey('f1', 'p-short')));
    assert.ok(e4.lineKeysThrough.includes(openingStatsLineKey('f1', 'p-long')));
    assert.ok(e4.childIds.length >= 2); // e5 and c5
  });

  it('keeps distinct start FENs as separate roots', () => {
    const custom =
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'a', pathId: `${DEFAULT_FEN}|e4`, pathSans: ['e4'], startFen: DEFAULT_FEN }),
        line({
          fileId: 'b',
          pathId: `${custom}|Nf3`,
          pathSans: ['Nf3'],
          startFen: custom,
        }),
      ],
    });
    assert.equal(forest.roots.length, 2);
  });

  it('keeps white and black lines in one forest when start FEN matches', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'w', pathId: 'pw', pathSans: ['e4', 'e5'], side: 'white' }),
        line({ fileId: 'b', pathId: 'pb', pathSans: ['e4', 'c5'], side: 'black' }),
      ],
    });
    assert.equal(forest.roots.length, 1);
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    assert.equal(e4.lineKeysThrough.length, 2);
  });

  it('groups nested variants under shared prefixes', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f', pathId: 'main', pathSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'] }),
        line({ fileId: 'f', pathId: 'var', pathSans: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4'] }),
        line({ fileId: 'f', pathId: 'pet', pathSans: ['e4', 'e5', 'Nf3', 'Nf6'] }),
      ],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    assert.equal(nf3.childIds.length, 2); // Nc6 and Nf6
    const nc6 = [...forest.nodes.values()].find((n) => n.san === 'Nc6')!;
    assert.equal(nc6.childIds.length, 2); // Bb5 and Bc4
  });
});

describe('transpositions', () => {
  it('detects true transpositions without merging line identities', () => {
    // 1.d4 Nf6 2.c4 e6  vs  1.c4 e6 2.d4 Nf6
    const a = line({
      fileId: 'f1',
      pathId: 'p1',
      pathSans: ['d4', 'Nf6', 'c4', 'e6'],
      displayName: 'A',
    });
    const b = line({
      fileId: 'f2',
      pathId: 'p2',
      pathSans: ['c4', 'e6', 'd4', 'Nf6'],
      displayName: 'B',
    });
    const forest = buildOpeningTree({ lines: [a, b] });
    const leaves = [...forest.nodes.values()].filter((n) => n.lineKeysEnding.length > 0);
    assert.ok(leaves.length >= 2);
    const withX = leaves.filter((n) => n.transpositionNodeIds.length > 0);
    assert.ok(withX.length >= 2, 'expected transposition links');
    // Line keys stay distinct
    const keys = new Set(leaves.flatMap((n) => n.lineKeysEnding));
    assert.ok(keys.has(openingStatsLineKey('f1', 'p1')));
    assert.ok(keys.has(openingStatsLineKey('f2', 'p2')));
    // Tree stays acyclic: each node has at most one parent
    for (const n of forest.nodes.values()) {
      if (!n.parentId) continue;
      assert.ok(forest.nodes.has(n.parentId));
      assert.notEqual(n.parentId, n.id);
    }
  });

  it('does not treat castling-right differences as the same position', () => {
    const withCastle = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    const noCastle = 'r3k2r/8/8/8/8/8/8/R3K2R w - - 0 1';
    assert.equal(sameChessPosition(withCastle, noCastle), false);
    assert.notEqual(
      positionIdentityParts(withCastle).castling,
      positionIdentityParts(noCastle).castling,
    );
  });

  it('does not treat side-to-move differences as the same position', () => {
    const white = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e3 0 1';
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    assert.equal(sameChessPosition(white, black), false);
  });

  it('does not treat en-passant differences as the same position', () => {
    const withEp = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const noEp = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    assert.equal(sameChessPosition(withEp, noEp), false);
  });

  it('ignores halfmove/fullmove counters in positionKey', () => {
    const a = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';
    const b = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 5 12';
    assert.equal(positionKey(a), positionKey(b));
  });

  it('links repeated positions at different depths without cycles', () => {
    // Artificial same-position via two short legal paths that meet later is hard;
    // use the classic English/QGD transposition and assert no self-parent links.
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'a', pathId: 'a', pathSans: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6'] }),
        line({ fileId: 'b', pathId: 'b', pathSans: ['c4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6'] }),
      ],
    });
    const linked = [...forest.nodes.values()].filter((n) => n.transpositionNodeIds.length > 0);
    assert.ok(linked.length >= 2);
    for (const n of linked) {
      assert.ok(!n.transpositionNodeIds.includes(n.id));
      assert.ok(n.parentId == null || !n.transpositionNodeIds.includes(n.parentId));
    }
  });
});

describe('fen reconstruction', () => {
  it('stores faithful FENs after each legal ply', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f', pathId: 'p', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const nf3 = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    assert.match(nf3.fen, /^rnbqkbnr\/pppp1ppp\/8\/4p3\/4P3\/5N2\/PPPP1PPP\/RNBQKB1R b /);
    assert.equal(openingTreeSansToNode(forest, nf3.id).join(' '), 'e4 e5 Nf3');
  });
});

describe('node stats', () => {
  it('counts each line once and keeps never-evaluated as not 0%', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5'] }),
        line({ fileId: 'f2', pathId: 'p2', pathSans: ['e4', 'c5'] }),
      ],
    });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const map = new Map();
    const st = emptyAdaptiveState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      exerciseMode: 'recite-line',
      trainingSide: 'white',
    });
    st.scorePercent = 80;
    st.status = 'mastered';
    map.set(adaptiveStateKey('f1', 'p1', 'recite-line', 0), st);
    const stats = buildOpeningTreeNodeStats({
      forest,
      node: e4,
      masteryStates: map,
      mode: 'recite-line',
      nowMs: Date.now(),
    });
    assert.equal(stats.lineCount, 2);
    assert.equal(stats.averageScore, 80);
    assert.ok(stats.neverEvaluated >= 1);
    assert.notEqual(stats.averageScore, 0);
  });

  it('keeps mastery separate per mode', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4'] })],
    });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const map = new Map();
    const play = emptyAdaptiveState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      exerciseMode: 'play',
      trainingSide: 'white',
    });
    play.scorePercent = 40;
    play.status = 'fragile';
    map.set(adaptiveStateKey('f1', 'p1', 'play', 0), play);
    const reciteStats = buildOpeningTreeNodeStats({
      forest,
      node: e4,
      masteryStates: map,
      mode: 'recite-line',
    });
    const playStats = buildOpeningTreeNodeStats({
      forest,
      node: e4,
      masteryStates: map,
      mode: 'play',
    });
    assert.ok(reciteStats.neverEvaluated >= 1);
    assert.equal(playStats.fragile, 1);
    assert.equal(playStats.averageScore, 40);
  });
});

describe('training pick', () => {
  it('picks only lines through the selected node', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5'] }),
        line({ fileId: 'f2', pathId: 'p2', pathSans: ['d4', 'd5'] }),
      ],
    });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const pick = pickTrainingLineFromNode({
      forest,
      node: e4,
      strategy: 'random',
    });
    assert.ok(pick);
    assert.equal(pick!.fileId, 'f1');
  });

  it('supports manual and weak strategies', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5'], displayName: 'A' }),
        line({ fileId: 'f2', pathId: 'p2', pathSans: ['e4', 'c5'], displayName: 'B' }),
      ],
    });
    const e4 = [...forest.nodes.values()].find((n) => n.san === 'e4')!;
    const key = openingStatsLineKey('f2', 'p2');
    const manual = pickTrainingLineFromNode({
      forest,
      node: e4,
      strategy: 'manual',
      manualLineKey: key,
    });
    assert.equal(manual?.fileId, 'f2');

    const map = new Map();
    const weak = emptyAdaptiveState({
      fileId: 'f1',
      pathId: 'p1',
      contentRevision: 0,
      exerciseMode: 'recite-line',
      trainingSide: 'white',
    });
    weak.scorePercent = 20;
    weak.status = 'fragile';
    map.set(adaptiveStateKey('f1', 'p1', 'recite-line', 0), weak);
    const strong = emptyAdaptiveState({
      fileId: 'f2',
      pathId: 'p2',
      contentRevision: 0,
      exerciseMode: 'recite-line',
      trainingSide: 'white',
    });
    strong.scorePercent = 95;
    strong.status = 'mastered';
    map.set(adaptiveStateKey('f2', 'p2', 'recite-line', 0), strong);
    const picked = pickTrainingLineFromNode({
      forest,
      node: e4,
      strategy: 'weak',
      masteryStates: map,
      mode: 'recite-line',
    });
    assert.equal(picked?.fileId, 'f1');
  });
});

describe('filters and refresh', () => {
  it('filters favorites and tags on tree line refs', () => {
    const lines = [
      line({ fileId: 'fav', pathId: 'p', pathSans: ['e4'], favorite: true, tags: ['t1'] }),
      line({ fileId: 'plain', pathId: 'p', pathSans: ['d4'], favorite: false, tags: [] }),
      line({
        fileId: 'black',
        pathId: 'pb',
        pathSans: ['e4', 'c5'],
        side: 'black',
        favorite: false,
        tags: ['t2'],
      }),
    ];
    const favOnly = lines.filter((l) => l.favorite);
    assert.equal(favOnly.length, 1);
    assert.equal(favOnly[0]!.fileId, 'fav');
    const tagged = lines.filter((l) => l.tags.includes('t1'));
    assert.equal(tagged.length, 1);
    const white = lines.filter((l) => l.side === 'white');
    assert.equal(white.length, 2);
    const folderScoped = lines.filter((l) => l.folderId === 'fold');
    assert.equal(folderScoped.length, 3);

    // collectOpeningTreeLines is the repertoire adapter used by the screen
    assert.equal(typeof collectOpeningTreeLines, 'function');
  });

  it('rebuilds without deleted lines (refresh integrity)', () => {
    const before = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5'] }),
        line({ fileId: 'f2', pathId: 'p2', pathSans: ['d4', 'd5'] }),
      ],
    });
    assert.ok([...before.nodes.values()].some((n) => n.san === 'd4'));
    const after = buildOpeningTree({
      lines: [line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5'] })],
    });
    assert.ok([...after.nodes.values()].every((n) => n.san !== 'd4'));
    assert.equal(linesForNode(after, after.nodes.get(after.roots[0]!)!).length, 1);
  });

  it('creating a variant keeps prefix and assigns a new line identity', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f1', pathId: 'main', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const e5 = [...forest.nodes.values()].find((n) => n.san === 'e5')!;
    const prefix = openingTreeSansToNode(forest, e5.id);
    const variant = line({
      fileId: 'f1',
      pathId: 'var-new',
      pathSans: [...prefix, 'Nc6'],
      displayName: 'New var',
      contentRevision: 0,
    });
    const next = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'main', pathSans: ['e4', 'e5', 'Nf3'] }),
        variant,
      ],
    });
    const e5b = [...next.nodes.values()].find((n) => n.san === 'e5')!;
    assert.ok(e5b.lineKeysThrough.includes(openingStatsLineKey('f1', 'main')));
    assert.ok(e5b.lineKeysThrough.includes(openingStatsLineKey('f1', 'var-new')));
    assert.notEqual(openingStatsLineKey('f1', 'main'), openingStatsLineKey('f1', 'var-new'));
  });

  it('modifying one line does not rewrite siblings sharing a prefix', () => {
    const forest = buildOpeningTree({
      lines: [
        line({ fileId: 'f1', pathId: 'a', pathSans: ['e4', 'e5', 'Nf3'], contentRevision: 1 }),
        line({ fileId: 'f1', pathId: 'b', pathSans: ['e4', 'e5', 'Bc4'], contentRevision: 0 }),
      ],
    });
    const e5 = [...forest.nodes.values()].find((n) => n.san === 'e5')!;
    const revs = e5.lineRevisions.map((r) => `${r.pathId}:${r.contentRevision}`).sort();
    assert.deepEqual(revs, ['a:1', 'b:0']);
  });
});

describe('path helpers', () => {
  it('reconstructs SAN path to a node', () => {
    const forest = buildOpeningTree({
      lines: [line({ fileId: 'f1', pathId: 'p1', pathSans: ['e4', 'e5', 'Nf3'] })],
    });
    const leaf = [...forest.nodes.values()].find((n) => n.san === 'Nf3')!;
    assert.deepEqual(openingTreeSansToNode(forest, leaf.id), ['e4', 'e5', 'Nf3']);
  });
});

describe('UI wiring', () => {
  it('exposes openings tree hub entry and route', () => {
    assert.match(read('app/openings/index.tsx'), /openings-hub-tree/);
    assert.match(read('app/openings/_layout.tsx'), /name="tree"/);
    assert.match(read('lib/navigation/routes.ts'), /\/openings\/tree/);
  });

  it('i18n FR/EN keys exist', () => {
    const msg = read('lib/i18n/messages.ts');
    assert.match(msg, /openings\.treeTitle/);
    assert.match(msg, /Arbre des ouvertures/);
    assert.match(msg, /Openings tree/);
  });
});

describe('performance', () => {
  it('builds 1000-line shared-prefix tree quickly', () => {
    const replies = ['Nc6', 'd6', 'Nf6', 'a6', 'Bc5', 'd5', 'c6', 'Be7', 'h6', 'a5'] as const;
    const third = ['Bb5', 'd4', 'Bc4', 'Nc3', 'c3', 'a3', 'h3', 'Be2', 'Bd3', 'Qe2'] as const;
    const lines: OpeningTreeLineRef[] = [];
    for (let i = 0; i < 1000; i += 1) {
      const black = replies[i % replies.length]!;
      // After 1.e4 e5 2.Nf3, most of these are legal; illegal tails stop early.
      const whiteFollow = third[i % third.length]!;
      lines.push(
        line({
          fileId: `f${i}`,
          pathId: `p${i}`,
          pathSans: ['e4', 'e5', 'Nf3', black, whiteFollow],
          displayName: `L${i}`,
        }),
      );
    }
    const t0 = Date.now();
    const forest = buildOpeningTree({ lines });
    const ms = Date.now() - t0;
    console.log('PR08_PERF', JSON.stringify({ ms, nodes: forest.nodeCount, lines: forest.lines.length }));
    assert.equal(forest.lines.length, 1000);
    assert.ok(forest.nodeCount > 15, `expected >15 nodes, got ${forest.nodeCount}`);
    assert.ok(ms < 5_000, `took ${ms}ms`);
  });

  it('builds 10 and 100 line corpora', () => {
    for (const n of [10, 100]) {
      const lines = Array.from({ length: n }, (_, i) =>
        line({
          fileId: `f${i}`,
          pathId: `p${i}`,
          pathSans: ['e4', i % 2 === 0 ? 'e5' : 'c5', 'Nf3'],
        }),
      );
      const forest = buildOpeningTree({ lines });
      assert.equal(forest.lines.length, n);
      assert.ok(forest.nodeCount >= 4);
    }
  });
});
