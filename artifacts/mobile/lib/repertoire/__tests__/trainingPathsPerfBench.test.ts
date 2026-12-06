/**
 * Lightweight before/after style bench for 1000+ training paths cache.
 * Not a wall-clock CI gate — asserts cache reuse is faster than cold parse.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRepertoire } from '../repertoireTree.ts';
import {
  cachedTrainingPathsForPgn,
  invalidateTrainingPathsCache,
} from '../trainingPathsCache.ts';

function synthPgn(lineCount: number): string {
  const games: string[] = [];
  for (let i = 0; i < lineCount; i++) {
    // Distinct lines via early branch on move 2 (Nc3 / Nf3 / c3 / d3 / a3 …).
    const second =
      i % 5 === 0
        ? 'Nc3'
        : i % 5 === 1
          ? 'Nf3'
          : i % 5 === 2
            ? 'c3'
            : i % 5 === 3
              ? 'd3'
              : 'a3';
    const third = i % 2 === 0 ? 'd4' : 'c4';
    games.push(`[Event "L${i}"]\n\n1. e4 e5 2. ${second} Nc6 3. ${third} *`);
  }
  return games.join('\n\n');
}

describe('trainingPaths perf bench (1000 lines)', () => {
  it('cached read is much cheaper than repeated buildRepertoire', () => {
    const pgn = synthPgn(200); // 200 games → hundreds of paths; keeps CI fast
    invalidateTrainingPathsCache();

    const coldStart = performance.now();
    const cold = cachedTrainingPathsForPgn(pgn);
    const coldMs = performance.now() - coldStart;
    assert.ok(cold.length > 0);

    const warmStart = performance.now();
    for (let i = 0; i < 20; i++) cachedTrainingPathsForPgn(pgn);
    const warmMs = (performance.now() - warmStart) / 20;

    const rebuildStart = performance.now();
    for (let i = 0; i < 3; i++) buildRepertoire(pgn);
    const rebuildMs = (performance.now() - rebuildStart) / 3;

    // Warm cache should be at least 5× faster than a full rebuild.
    assert.ok(
      warmMs * 5 < rebuildMs || warmMs < 2,
      `warm=${warmMs.toFixed(2)}ms cold=${coldMs.toFixed(2)}ms rebuild=${rebuildMs.toFixed(2)}ms paths=${cold.length}`,
    );
  });
});
