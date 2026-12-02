/**
 * PR09 — openings tree performance with multi-thousand nodes.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Chess } from 'chess.js';
import { DEFAULT_FEN } from '../../repertoire/repertoireTree.ts';
import {
  buildOpeningTree,
  buildOpeningTreeNodeStats,
  type OpeningTreeLineRef,
} from '../index.ts';
import { emptyAdaptiveState } from '../../openingRevision/index.ts';
import { adaptiveStateKey } from '../../openingRevision/reconstruct.ts';

function line(
  partial: Partial<OpeningTreeLineRef> & Pick<OpeningTreeLineRef, 'fileId' | 'pathId' | 'pathSans'>,
): OpeningTreeLineRef {
  return {
    folderId: 'fold',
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

/** Build a deep legal path by repeatedly picking a legal move index. */
function deepLegalPath(seed: number, depth: number): string[] {
  const chess = new Chess();
  const path: string[] = [];
  let s = seed >>> 0;
  for (let d = 0; d < depth; d += 1) {
    const moves = chess.moves();
    if (!moves.length) break;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const mv = moves[s % moves.length]!;
    chess.move(mv);
    path.push(mv);
  }
  return path;
}

describe('PR09 tree performance', () => {
  it('builds a corpus with several thousand distinct nodes', () => {
    const lines: OpeningTreeLineRef[] = [];
    // Systematic breadth: every legal first move × many deep continuations.
    const start = new Chess();
    const firstMoves = start.moves();
    let n = 0;
    for (const first of firstMoves) {
      for (let i = 0; i < 35; i += 1) {
        const chess = new Chess();
        chess.move(first);
        const path: string[] = [first];
        let s = (n * 1103515245 + 12345) >>> 0;
        for (let d = 0; d < 14; d += 1) {
          const moves = chess.moves();
          if (!moves.length) break;
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const mv = moves[s % moves.length]!;
          chess.move(mv);
          path.push(mv);
        }
        lines.push(
          line({
            fileId: `g${n}`,
            pathId: `p${n}`,
            pathSans: path,
          }),
        );
        n += 1;
      }
    }
    // Extra independent deep lines with different PRNG family.
    for (let i = 0; i < 200; i += 1) {
      lines.push(
        line({
          fileId: `x${i}`,
          pathId: `xp${i}`,
          pathSans: deepLegalPath(9001 + i * 131, 16),
        }),
      );
    }
    // Second start FEN root (custom) for multi-root load.
    const custom = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
    for (let i = 0; i < 80; i += 1) {
      const c = new Chess(custom);
      const path: string[] = [];
      let s = (i * 131) >>> 0;
      for (let d = 0; d < 10; d += 1) {
        const moves = c.moves();
        if (!moves.length) break;
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const mv = moves[s % moves.length]!;
        c.move(mv);
        path.push(mv);
      }
      lines.push(
        line({
          fileId: `c${i}`,
          pathId: `cp${i}`,
          pathSans: path,
          startFen: custom,
        }),
      );
    }

    const t0 = Date.now();
    const forest = buildOpeningTree({ lines });
    const buildMs = Date.now() - t0;
    const xpose = [...forest.nodes.values()].filter((n) => n.transpositionNodeIds.length > 0)
      .length;
    console.log(
      'PR09_PERF_TREE',
      JSON.stringify({
        buildMs,
        nodes: forest.nodeCount,
        lines: forest.lines.length,
        roots: forest.roots.length,
        transposeNodes: xpose,
      }),
    );
    assert.ok(forest.roots.length >= 2);
    assert.ok(
      forest.nodeCount >= 5000,
      `expected ≥5000 nodes, got ${forest.nodeCount}`,
    );
    assert.ok(buildMs < 20_000, `build took ${buildMs}ms`);

    const map = new Map();
    for (let i = 0; i < 200; i += 1) {
      const st = emptyAdaptiveState({
        fileId: `g${i}`,
        pathId: `p${i}`,
        contentRevision: 0,
        exerciseMode: 'recite-line',
        trainingSide: 'white',
      });
      st.scorePercent = 50;
      st.status = 'learning';
      map.set(adaptiveStateKey(`g${i}`, `p${i}`, 'recite-line', 0), st);
    }
    const root = forest.nodes.get(forest.roots[0]!)!;
    const t1 = Date.now();
    const stats = buildOpeningTreeNodeStats({
      forest,
      node: root,
      masteryStates: map,
      mode: 'recite-line',
    });
    const aggMs = Date.now() - t1;
    console.log('PR09_PERF_AGG', JSON.stringify({ aggMs, lineCount: stats.lineCount }));
    assert.ok(aggMs < 2000);
  });
});
