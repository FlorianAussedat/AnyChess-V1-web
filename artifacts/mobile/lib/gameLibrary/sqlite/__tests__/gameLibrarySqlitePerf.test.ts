import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { memoryUsage } from 'node:process';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { NodeOpeningsSqlDatabase } from '../../../openingsSqlite/NodeOpeningsSqlDatabase.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import type { SqliteGameLibraryRepository } from '../SqliteGameLibraryRepository.ts';
import { synthGame } from './fixtures.ts';

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

async function timeMs(fn: () => Promise<void>): Promise<number> {
  const start = performance.now();
  await fn();
  return performance.now() - start;
}

describe('lot 02B game library performance (Node, not Android)', () => {
  let db: NodeOpeningsSqlDatabase;
  let repo: SqliteGameLibraryRepository;

  beforeEach(async () => {
    db = NodeOpeningsSqlDatabase.open(':memory:');
    repo = await createSqliteGameLibraryRepository(db);
    await recordWorkspace(db, null, 'guest', null);
    await repo.ensureGeneration();
  });

  afterEach(async () => {
    await db.close();
  });

  it('compares AsyncStorage monolith vs SQLite targeted ops at 1_000 games', async () => {
    const n = 1000;
    const games = Array.from({ length: n }, (_, i) => synthGame(i));

    const kv = new MemoryKeyValueStorage();
    const store = new GameLibraryStore(kv);
    const asyncImportMs = await timeMs(async () => {
      await store.addGames(games);
    });
    const asyncEditMs = await timeMs(async () => {
      await store.renameGame('game_10', 'Edited async');
    });
    const asyncReadMs = await timeMs(async () => {
      await store.getGame('game_10');
    });
    const asyncListMs = await timeMs(async () => {
      await store.listGames();
    });
    const asyncBlob = (await kv.getItem('anychess.gameLibrary.v1')) ?? '';

    const sqlImportMs = await timeMs(async () => {
      await repo.batchImport(games);
    });
    repo.resetWriteCount();
    const sqlEditMs = await timeMs(async () => {
      await repo.updateGame('game_10', { displayName: 'Edited sql' });
    });
    const sqlEditWrites = repo.getWriteCount();
    const sqlReadMs = await timeMs(async () => {
      await repo.getGame('game_10', { includePgn: true });
    });
    const sqlPageMs = await timeMs(async () => {
      await repo.listGamesPage({}, { limit: 50 });
    });
    const sqlSearchMs = await timeMs(async () => {
      await repo.search({ query: 'White_10' }, { limit: 20 });
    });
    repo.resetWriteCount();
    const sqlMoveMs = await timeMs(async () => {
      const folder = await repo.createFolder('Perf');
      await repo.moveGame('game_10', folder.id);
    });
    const sqlMoveWrites = repo.getWriteCount();

    const rss = memoryUsage().heapUsed;

    // Targeted SQL edit must not touch ~1000 rows worth of rewrite budget.
    assert.ok(sqlEditWrites < 20, `edit writes ${sqlEditWrites}`);
    assert.ok(sqlMoveWrites < 25, `move writes ${sqlMoveWrites}`);

    // Publish numbers for the report (Node only).
    console.log(
      JSON.stringify({
        note: 'Node measurements — not native Android performance',
        n,
        asyncImportMs: Math.round(asyncImportMs),
        asyncEditMs: Math.round(asyncEditMs),
        asyncReadMs: Math.round(asyncReadMs),
        asyncListMs: Math.round(asyncListMs),
        asyncUtf16: asyncBlob.length,
        sqlImportMs: Math.round(sqlImportMs),
        sqlEditMs: Math.round(sqlEditMs),
        sqlReadMs: Math.round(sqlReadMs),
        sqlPageMs: Math.round(sqlPageMs),
        sqlSearchMs: Math.round(sqlSearchMs),
        sqlMoveMs: Math.round(sqlMoveMs),
        sqlEditWrites,
        sqlMoveWrites,
        heapUsedMb: Math.round(rss / 1024 / 1024),
      }),
    );
  });

  it('batch import 10_000 games and page/search', async () => {
    const n = 10_000;
    const games = Array.from({ length: n }, (_, i) => synthGame(i));
    const importMs = await timeMs(async () => {
      // Chunked import without per-row duplicate scans (synthetic unique ids).
      for (let i = 0; i < n; i += 1000) {
        await repo.batchImport(games.slice(i, i + 1000), {
          detectDuplicates: false,
        });
      }
    });
    assert.equal((await repo.count()).games, n);
    const pageSamples: number[] = [];
    for (let i = 0; i < 5; i++) {
      pageSamples.push(
        await timeMs(async () => {
          await repo.listGamesPage({}, { limit: 50 });
        }),
      );
    }
    const searchMs = await timeMs(async () => {
      await repo.search({ query: 'White_9999' }, { limit: 10 });
    });
    repo.resetWriteCount();
    const editMs = await timeMs(async () => {
      await repo.updateGame('game_5000', { displayName: 'edited-10k' });
    });
    assert.ok(repo.getWriteCount() < 20);
    console.log(
      JSON.stringify({
        note: 'Node 10k — not Android',
        n,
        importMs: Math.round(importMs),
        pageMedianMs: Math.round(median(pageSamples)),
        searchMs: Math.round(searchMs),
        editMs: Math.round(editMs),
        editWrites: repo.getWriteCount(),
        heapUsedMb: Math.round(memoryUsage().heapUsed / 1024 / 1024),
      }),
    );
  });
});
