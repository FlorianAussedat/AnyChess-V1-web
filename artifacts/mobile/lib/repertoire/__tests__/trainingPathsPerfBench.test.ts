/**
 * Before/after style bench for trainingPaths cache at 1k and 5k games.
 * Not a hard wall-clock CI gate — asserts warm cache ≪ cold rebuild, and
 * records timings for the audit report (hub / revision / stats navigation).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { buildRepertoire } from '../repertoireTree.ts';
import {
  cachedTrainingPathsForPgn,
  invalidateTrainingPathsCache,
} from '../trainingPathsCache.ts';

const here = dirname(fileURLToPath(import.meta.url));

/** Mixed-radix walk of legal moves → unique SAN mainlines (legal by construction). */
function synthSans(index: number, depth = 6): string[] {
  const chess = new Chess();
  const sans: string[] = [];
  let rem = index;
  for (let ply = 0; ply < depth; ply++) {
    const moves = chess.moves();
    if (moves.length === 0) break;
    const pick = moves[rem % moves.length]!;
    rem = Math.floor(rem / moves.length);
    chess.move(pick);
    sans.push(pick);
  }
  return sans;
}

function formatPgnMoves(sans: string[]): string {
  const parts: string[] = [];
  for (let i = 0; i < sans.length; i++) {
    if (i % 2 === 0) parts.push(`${Math.floor(i / 2) + 1}.`);
    parts.push(sans[i]!);
  }
  return parts.join(' ');
}

function synthPgn(lineCount: number): string {
  const games: string[] = [];
  const seen = new Set<string>();
  let i = 0;
  let guard = 0;
  while (games.length < lineCount && guard < lineCount * 8) {
    guard += 1;
    const sans = synthSans(i, 6);
    i += 1;
    const key = sans.join(' ');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const n = games.length;
    games.push(`[Event "L${n}"]\n\n${formatPgnMoves(sans)} *`);
  }
  return games.join('\n\n');
}

type BenchRow = {
  games: number;
  paths: number;
  coldMs: number;
  warmMs: number;
  rebuildMs: number;
  speedup: number;
};

function runBench(games: number): BenchRow {
  const pgn = synthPgn(games);
  invalidateTrainingPathsCache();

  const coldStart = performance.now();
  const cold = cachedTrainingPathsForPgn(pgn);
  const coldMs = performance.now() - coldStart;
  // Dedup is by SAN fingerprint — synth must keep nearly one path per game.
  assert.ok(
    cold.length >= Math.floor(games * 0.85),
    `expected ~${games} distinct paths, got ${cold.length}`,
  );

  const warmStart = performance.now();
  const warmReads = 20;
  for (let i = 0; i < warmReads; i++) cachedTrainingPathsForPgn(pgn);
  const warmMs = (performance.now() - warmStart) / warmReads;

  const rebuildStart = performance.now();
  const rebuildN = games >= 5000 ? 1 : 3;
  for (let i = 0; i < rebuildN; i++) buildRepertoire(pgn);
  const rebuildMs = (performance.now() - rebuildStart) / rebuildN;

  const speedup = rebuildMs / Math.max(warmMs, 0.001);
  assert.ok(
    warmMs * 5 < rebuildMs || warmMs < 2,
    `warm=${warmMs.toFixed(2)}ms cold=${coldMs.toFixed(2)}ms rebuild=${rebuildMs.toFixed(2)}ms paths=${cold.length} games=${games}`,
  );

  return {
    games,
    paths: cold.length,
    coldMs: Number(coldMs.toFixed(2)),
    warmMs: Number(warmMs.toFixed(3)),
    rebuildMs: Number(rebuildMs.toFixed(2)),
    speedup: Number(speedup.toFixed(1)),
  };
}

describe('trainingPaths perf bench (1000 / 5000 lines)', () => {
  it('cached read is much cheaper than repeated buildRepertoire at 200 / 1000 / 5000', () => {
    const rows: BenchRow[] = [];
    // 200 keeps a fast CI sample; 1000 + 5000 match the audit brief.
    for (const n of [200, 1000, 5000]) {
      rows.push(runBench(n));
    }

    const outDir = join(here, '../../../docs');
    try {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, 'openings-0.0.8-prompt01-perf-bench.json'),
        JSON.stringify(
          {
            hardware: {
              platform: process.platform,
              arch: process.arch,
              node: process.version,
              cpus: cpus()?.[0]?.model ?? 'unknown',
            },
            measuredAt: new Date().toISOString(),
            note:
              'Unit bench (Node). Warm = cachedTrainingPathsForPgn mean of 20 hits. Rebuild = buildRepertoire mean. Not device UI timings.',
            rows,
          },
          null,
          2,
        ),
      );
    } catch {
      // Docs write is best-effort in restricted sandboxes.
    }

    assert.ok(rows.every((r) => r.paths > 0));
    assert.ok(rows.every((r) => r.speedup >= 5 || r.warmMs < 2));
  });
});
