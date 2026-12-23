/**
 * Puzzle history mutations keep sequential and concurrent additions.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKeyValueStorage, type KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { PuzzleHistoryStorage } from '../PuzzleHistoryStorage.ts';
import type { PuzzleHistoryRecord } from '../types.ts';

function record(id: string): PuzzleHistoryRecord {
  return {
    puzzleId: id,
    playedAt: `2026-12-23T00:00:00.000Z`,
    solved: true,
    solvedWithoutHelp: true,
    firstAttemptSuccess: true,
    wrongChessMoves: 0,
    recognitionFailures: 0,
    solutionRequested: false,
    themes: ['fork'],
    rating: 1200,
  };
}

describe('puzzle history storage', () => {
  it('keeps sequential recent ids and detailed results in retention order', async () => {
    const storage = new MemoryKeyValueStorage();
    const hist = new PuzzleHistoryStorage(storage);
    await hist.pushRecentId('a');
    await hist.pushRecentId('b');
    await hist.pushRecentId('a');
    assert.deepEqual(await hist.getRecentIds(), ['a', 'b']);
    await hist.appendHistory(record('a'));
    await hist.appendHistory(record('b'));
    assert.deepEqual((await hist.getHistory()).map((item) => item.puzzleId), ['b', 'a']);

    for (let index = 0; index < 55; index += 1) await hist.pushRecentId(`r${index}`);
    const recent = await hist.getRecentIds();
    assert.equal(recent.length, 50);
    assert.equal(recent[0], 'r54');
    assert.equal(recent.includes('a'), false);

    for (let index = 0; index < 205; index += 1) await hist.appendHistory(record(`h${index}`));
    const history = await hist.getHistory();
    assert.equal(history.length, 200);
    assert.equal(history[0]?.puzzleId, 'h204');
    assert.equal(history.at(-1)?.puzzleId, 'h5');
  });

  it('keeps every concurrent recent id and detailed result', async () => {
    const storage = new MemoryKeyValueStorage();
    const hist = new PuzzleHistoryStorage(storage);
    const ids = Array.from({ length: 12 }, (_, index) => `p${index}`);
    await Promise.all(ids.map((id) => hist.pushRecentId(id)));
    const recent = await hist.getRecentIds();
    assert.equal(recent.length, ids.length);
    assert.deepEqual([...recent].sort(), [...ids].sort());

    await Promise.all(ids.map((id) => hist.appendHistory(record(id))));
    const history = await hist.getHistory();
    assert.equal(history.length, ids.length);
    assert.deepEqual(history.map((item) => item.puzzleId).sort(), [...ids].sort());
  });

  it('keeps concurrent additions on a storage that has no updateItem', async () => {
    const values = new Map<string, string>();
    const storage: KeyValueStorage = {
      async getItem(key: string) {
        return values.get(key) ?? null;
      },
      async setItem(key: string, value: string) {
        values.set(key, value);
      },
      async removeItem(key: string) {
        values.delete(key);
      },
    };
    const hist = new PuzzleHistoryStorage(storage);
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => hist.pushRecentId(id)));
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => hist.appendHistory(record(id))));
    assert.deepEqual((await hist.getRecentIds()).sort(), ['a', 'b', 'c', 'd']);
    assert.deepEqual((await hist.getHistory()).map((item) => item.puzzleId).sort(), ['a', 'b', 'c', 'd']);
  });

  it('leaves the previous document in place when the write fails', async () => {
    const memory = new MemoryKeyValueStorage();
    const hist = new PuzzleHistoryStorage(memory);
    await hist.pushRecentId('kept');
    await hist.appendHistory(record('kept'));
    const failing = new PuzzleHistoryStorage({
      getItem: (key) => memory.getItem(key),
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
      updateItem: async () => {
        throw new Error('disk_full');
      },
    });
    await assert.rejects(() => failing.pushRecentId('lost'), /disk_full/);
    await assert.rejects(() => failing.appendHistory(record('lost')), /disk_full/);
    assert.deepEqual(await hist.getRecentIds(), ['kept']);
    assert.deepEqual((await hist.getHistory()).map((item) => item.puzzleId), ['kept']);
    assert.equal((await memory.getItem(StorageKeys.puzzleRecent.key))?.includes('lost'), false);
  });
});
