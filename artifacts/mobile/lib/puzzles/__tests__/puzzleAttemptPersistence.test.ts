/**
 * One finished puzzle attempt is stored as a whole.
 * A retry of the same attempt id does not count twice.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../storage/StorageKeys.ts';
import { PuzzleHistoryStorage } from '../PuzzleHistoryStorage.ts';
import { PuzzleStreakStore } from '../PuzzleStreakStore.ts';
import { PuzzleAttemptStore } from '../PuzzleAttemptStore.ts';
import type { PuzzleHistoryRecord } from '../types.ts';

function record(id: string, solved = true): PuzzleHistoryRecord {
  return {
    puzzleId: id,
    playedAt: '2026-12-23T00:00:00.000Z',
    solved,
    solvedWithoutHelp: solved,
    firstAttemptSuccess: solved,
    wrongChessMoves: solved ? 0 : 1,
    recognitionFailures: 0,
    solutionRequested: false,
    themes: [],
    rating: 1200,
  };
}

describe('puzzle attempt persistence', () => {
  it('writes history, recent ids, streak, and record together', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore(memory);
    const history = new PuzzleHistoryStorage(memory);
    const streaks = new PuzzleStreakStore(memory);

    const saved = await attempts.commit({
      attemptId: 'a1',
      recentId: 'p1',
      history: record('p1'),
      streak: { bandId: 'band', solved: true },
      expectedPreviousAttemptId: null,
    });

    assert.equal(saved.applied, true);
    assert.equal(saved.streak?.current, 1);
    assert.deepEqual(await history.getRecentIds(), ['p1']);
    assert.equal((await history.getHistory())[0]?.attemptId, 'a1');
    assert.equal((await streaks.getSnapshot()).bestByBand.band, 1);
  });

  it('still records an attempt when the storage has no multi-key transaction', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore({
      getItem: (key) => memory.getItem(key),
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
    });
    const saved = await attempts.commit({
      attemptId: 'legacy',
      recentId: 'legacy',
      history: record('legacy'),
      streak: { bandId: 'band', solved: true },
    });
    assert.equal(saved.applied, true);
    assert.equal((await new PuzzleStreakStore(memory).getSnapshot()).currentByBand.band, 1);
    assert.equal((await new PuzzleHistoryStorage(memory).getHistory())[0]?.puzzleId, 'legacy');
  });

  it('retries the same attempt id without counting the streak twice', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore(memory);
    const streaks = new PuzzleStreakStore(memory);
    const request = {
      attemptId: 'a1',
      recentId: 'p1',
      history: record('p1'),
      streak: { bandId: 'band', solved: true },
      expectedPreviousAttemptId: null,
    };

    await attempts.commit(request);
    const again = await attempts.commit(request);
    assert.equal(again.applied, false);
    assert.equal(again.streak?.current, 1);
    assert.equal((await streaks.getSnapshot()).currentByBand.band, 1);
    assert.equal((await new PuzzleHistoryStorage(memory).getHistory()).length, 1);
  });

  it('leaves every document unchanged when the attempt write fails', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore(memory);
    await attempts.commit({
      attemptId: 'kept',
      recentId: 'kept',
      history: record('kept'),
      streak: { bandId: 'band', solved: true },
    });
    const before = {
      attempts: await memory.getItem(StorageKeys.puzzleAttempts.key),
      recent: await memory.getItem(StorageKeys.puzzleRecent.key),
      history: await memory.getItem(StorageKeys.puzzleHistory.key),
      streaks: await memory.getItem(StorageKeys.puzzleStreaks.key),
    };
    const failing = new PuzzleAttemptStore({
      getItem: (key) => memory.getItem(key),
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
      updateItems: async () => {
        throw new Error('disk_full');
      },
    });

    await assert.rejects(
      () => failing.commit({
        attemptId: 'lost',
        recentId: 'lost',
        history: record('lost'),
        streak: { bandId: 'band', solved: true },
      }),
      /disk_full/,
    );
    assert.equal(await memory.getItem(StorageKeys.puzzleAttempts.key), before.attempts);
    assert.equal(await memory.getItem(StorageKeys.puzzleRecent.key), before.recent);
    assert.equal(await memory.getItem(StorageKeys.puzzleHistory.key), before.history);
    assert.equal(await memory.getItem(StorageKeys.puzzleStreaks.key), before.streaks);
  });

  it('keeps chronological order when a failed attempt is retried before the next one', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore(memory);
    const history = new PuzzleHistoryStorage(memory);
    let fail = true;
    const gated = new PuzzleAttemptStore({
      getItem: (key) => memory.getItem(key),
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
      updateItems: async (keys, update) => {
        if (fail) throw new Error('disk_full');
        await memory.updateItems(keys, update);
      },
    });

    await assert.rejects(
      () => gated.commit({
        attemptId: 'A',
        recentId: 'A',
        history: record('A'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: null,
      }),
      /disk_full/,
    );
    fail = false;
    await gated.commit({
      attemptId: 'A',
      recentId: 'A',
      history: record('A'),
      streak: { bandId: 'band', solved: true },
      expectedPreviousAttemptId: null,
    });
    await attempts.commit({
      attemptId: 'B',
      recentId: 'B',
      history: record('B'),
      streak: { bandId: 'band', solved: true },
      expectedPreviousAttemptId: 'A',
    });
    assert.deepEqual((await history.getHistory()).map((item) => item.puzzleId), ['B', 'A']);
    assert.equal((await new PuzzleStreakStore(memory).getSnapshot()).currentByBand.band, 2);
  });

  it('does not apply an older attempt after a newer one has been saved', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore(memory);
    await attempts.commit({
      attemptId: 'B',
      recentId: 'B',
      history: record('B'),
      streak: { bandId: 'band', solved: true },
      expectedPreviousAttemptId: null,
    });
    await assert.rejects(
      () => attempts.commit({
        attemptId: 'A',
        recentId: 'A',
        history: record('A'),
        streak: { bandId: 'band', solved: true },
        expectedPreviousAttemptId: null,
      }),
      /puzzle_attempt_out_of_order/,
    );
    assert.deepEqual((await new PuzzleHistoryStorage(memory).getHistory()).map((item) => item.puzzleId), ['B']);
    assert.equal((await new PuzzleStreakStore(memory).getSnapshot()).currentByBand.band, 1);
  });

  it('keeps concurrent solves, leaves an assisted solve unchanged, and resets on failure', async () => {
    const memory = new MemoryKeyValueStorage();
    const attempts = new PuzzleAttemptStore(memory);
    await Promise.all(['c1', 'c2', 'c3', 'c4'].map((id) => attempts.commit({
      attemptId: id,
      recentId: id,
      history: record(id),
      streak: { bandId: 'band', solved: true },
    })));
    assert.equal((await new PuzzleStreakStore(memory).getSnapshot()).currentByBand.band, 4);
    assert.equal((await new PuzzleStreakStore(memory).getSnapshot()).bestByBand.band, 4);

    await attempts.commit({
      attemptId: 'help',
      recentId: 'help',
      history: record('help'),
      streak: null,
    });
    assert.equal((await new PuzzleStreakStore(memory).getSnapshot()).currentByBand.band, 4);

    await attempts.commit({
      attemptId: 'fail',
      recentId: 'fail',
      history: record('fail', false),
      streak: { bandId: 'band', solved: false },
    });
    const snap = await new PuzzleStreakStore(memory).getSnapshot();
    assert.equal(snap.currentByBand.band, 0);
    assert.equal(snap.bestByBand.band, 4);
    assert.equal((await new PuzzleHistoryStorage(memory).getHistory()).length, 6);
  });
});
