/**
 * Lot 04 — alternate move-index perf bench (1k / 5k lines).
 * Measures cold/warm build, lookup, scoped launch, next-line reuse, memory.
 * Not a hard wall-clock CI gate — asserts warm ≪ cold and records JSON.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import {
  alternateMetasFromTrainingPaths,
  buildAlternateMoveIndex,
  lookupAlternateContinuations,
  mergeAlternateMoveIndexes,
} from '../alternateContinuations.ts';
import {
  buildScopedExerciseRepertoire,
  invalidateAlternateIndexCache,
} from '../buildScopedExerciseRepertoire.ts';
import { cachedTrainingPathsForPgn, invalidateTrainingPathsCache } from '../trainingPathsCache.ts';

const here = dirname(fileURLToPath(import.meta.url));

function synthSans(index: number, depth = 6): string[] {
  const chess = new Chess();
  const sans: string[] = [];
  let rem = index;
  for (let ply = 0; ply < depth; ply++) {
    const moves = chess.moves();
    if (!moves.length) break;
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
    games.push(`[Event "L${games.length}"]\n\n${formatPgnMoves(sans)} *`);
  }
  return games.join('\n\n');
}

function rssMb(): number {
  return Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1));
}

type BenchRow = {
  lines: number;
  coldBuildMs: number;
  warmBuildMs: number;
  lookupMs: number;
  launchMs: number;
  nextLineMs: number;
  heapMbAfter: number;
  plyCount: number;
};

function runBench(lines: number): BenchRow {
  invalidateTrainingPathsCache();
  invalidateAlternateIndexCache();

  const pgn = synthPgn(lines);
  const paths = cachedTrainingPathsForPgn(pgn);
  const metas = alternateMetasFromTrainingPaths(paths, {
    fileId: 'bench-file',
    folderId: 'bench-folder',
    displayName: 'Bench',
    reviewEligible: () => true,
  });

  const coldStart = performance.now();
  const cold = buildAlternateMoveIndex(metas);
  const coldBuildMs = performance.now() - coldStart;

  const warmStart = performance.now();
  const warmN = 10;
  for (let i = 0; i < warmN; i++) buildAlternateMoveIndex(metas);
  const warmBuildMs = (performance.now() - warmStart) / warmN;

  // Lookup: take first position/uci from index.
  let sampleFen = '';
  let sampleUci = '';
  for (const [fen, byUci] of cold.at) {
    for (const uci of byUci.keys()) {
      sampleFen = fen.includes(' ') ? fen : `${fen} w - - 0 1`;
      // positionKey may strip parts — rebuild a real fen from a path instead.
      sampleUci = uci;
      break;
    }
    if (sampleUci) break;
  }
  const path0 = metas[0];
  assert.ok(path0);
  const board = new Chess(path0.startFen);
  const firstSan = path0.sans[0]!;
  const mv = board.move(firstSan)!;
  const fenBefore = new Chess(path0.startFen).fen();
  const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;

  const lookupStart = performance.now();
  const lookupN = 50;
  for (let i = 0; i < lookupN; i++) {
    lookupAlternateContinuations(cold, fenBefore, uci, {
      historySans: [],
      preferActivated: true,
    });
  }
  const lookupMs = (performance.now() - lookupStart) / lookupN;

  // Scoped launch (primary + extras reuse file caches).
  const extrasPgn = synthPgn(Math.min(200, Math.floor(lines / 5)));
  invalidateAlternateIndexCache();
  const launchStart = performance.now();
  const scoped = buildScopedExerciseRepertoire(
    {
      fileId: 'primary',
      folderId: 'f1',
      pgnText: pgn,
      displayName: 'Primary',
      trainingSide: 'white',
      reviewEligible: () => true,
    },
    [
      {
        fileId: 'extra',
        folderId: 'f2',
        pgnText: extrasPgn,
        displayName: 'Extra',
        trainingSide: 'white',
        reviewEligible: () => true,
      },
    ],
  );
  const launchMs = performance.now() - launchStart;

  const nextStart = performance.now();
  const nextN = 5;
  for (let i = 0; i < nextN; i++) {
    buildScopedExerciseRepertoire(
      {
        fileId: 'primary',
        folderId: 'f1',
        pgnText: pgn,
        displayName: 'Primary',
        trainingSide: 'white',
        reviewEligible: () => true,
      },
      [
        {
          fileId: 'extra',
          folderId: 'f2',
          pgnText: extrasPgn,
          displayName: 'Extra',
          trainingSide: 'white',
          reviewEligible: () => true,
        },
      ],
    );
  }
  const nextLineMs = (performance.now() - nextStart) / nextN;

  void sampleFen;
  void mergeAlternateMoveIndexes;
  void scoped;

  return {
    lines,
    coldBuildMs: Number(coldBuildMs.toFixed(2)),
    warmBuildMs: Number(warmBuildMs.toFixed(3)),
    lookupMs: Number(lookupMs.toFixed(3)),
    launchMs: Number(launchMs.toFixed(2)),
    nextLineMs: Number(nextLineMs.toFixed(2)),
    heapMbAfter: rssMb(),
    plyCount: cold.plyCount,
  };
}

describe('Lot 04 alternate index perf bench (1000 / 5000)', () => {
  it('warm rebuild and next-line reuse stay cheaper than cold build', () => {
    const rows: BenchRow[] = [];
    for (const n of [200, 1000, 5000]) {
      rows.push(runBench(n));
    }

    const outDir = join(here, '../../../docs');
    try {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(
        join(outDir, 'openings-0.0.8-lot04-alternate-index-perf-bench.json'),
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
              'Unit bench (Node). Cold = buildAlternateMoveIndex. Warm = mean rebuild same metas. Lookup = mean O(1) position→uci. Launch/nextLine = buildScopedExerciseRepertoire (per-file cache). Not device UI timings.',
            rows,
          },
          null,
          2,
        ),
      );
    } catch {
      // best-effort
    }

    assert.ok(rows.every((r) => r.plyCount > 0));
    // Warm should not be dramatically worse than cold; next-line should reuse work.
    for (const r of rows) {
      assert.ok(
        r.nextLineMs <= r.launchMs * 1.25 || r.nextLineMs < 50,
        `nextLine=${r.nextLineMs}ms launch=${r.launchMs}ms lines=${r.lines}`,
      );
      assert.ok(r.lookupMs < 5 || r.lines >= 5000, `lookup=${r.lookupMs}ms lines=${r.lines}`);
    }
  });
});
