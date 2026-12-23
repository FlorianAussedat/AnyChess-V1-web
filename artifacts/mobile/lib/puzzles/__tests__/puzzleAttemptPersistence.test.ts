/**
 * A finished puzzle retries only the persistence that did not succeed.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { PuzzleHistoryStorage } from '../PuzzleHistoryStorage.ts';
import { PuzzleStreakStore } from '../PuzzleStreakStore.ts';
import { PuzzleAttemptPersistence } from '../puzzleAttemptPersistence.ts';
import type { PuzzleHistoryRecord } from '../types.ts';

function record(id: string): PuzzleHistoryRecord {
  return {
    puzzleId: id,
    playedAt: '2026-12-23T00:00:00.000Z',
    solved: true,
    solvedWithoutHelp: true,
    firstAttemptSuccess: true,
    wrongChessMoves: 0,
    recognitionFailures: 0,
    solutionRequested: false,
    themes: [],
    rating: 1200,
  };
}

describe('puzzle attempt persistence', () => {
  it('retries a failed streak without writing the history twice', async () => {
    const memory = new MemoryKeyValueStorage();
    const history = new PuzzleHistoryStorage(memory);
    const streaks = new PuzzleStreakStore(memory);
    let streakWrites = 0;
    const persistence = new PuzzleAttemptPersistence();
    persistence.enqueue({
      history: record('p1'),
      streak: { bandId: 'band', solved: true },
      appendHistory: (item) => history.appendHistory(item),
      recordResult: async (bandId, solved) => {
        streakWrites += 1;
        if (streakWrites === 1) throw new Error('disk_full');
        return streaks.recordResult(bandId, solved);
      },
    });

    const first = await persistence.flush();
    assert.equal(first.failed, true);
    assert.equal(first.historySaved, true);
    assert.equal(first.streakSaved, false);
    assert.equal((await history.getHistory()).length, 1);
    assert.equal((await streaks.getSnapshot()).currentByBand.band, undefined);

    const second = await persistence.flush();
    assert.equal(second.failed, false);
    assert.equal(second.streak?.current, 1);
    assert.equal((await history.getHistory()).length, 1);
    assert.equal((await streaks.getSnapshot()).currentByBand.band, 1);
    assert.equal(persistence.hasPending(), false);
  });

  it('retries a failed history without incrementing the streak again', async () => {
    const memory = new MemoryKeyValueStorage();
    const history = new PuzzleHistoryStorage(memory);
    const streaks = new PuzzleStreakStore(memory);
    let historyWrites = 0;
    const persistence = new PuzzleAttemptPersistence();
    persistence.enqueue({
      history: record('p2'),
      streak: { bandId: 'band', solved: true },
      appendHistory: async (item) => {
        historyWrites += 1;
        if (historyWrites === 1) throw new Error('disk_full');
        await history.appendHistory(item);
      },
      recordResult: (bandId, solved) => streaks.recordResult(bandId, solved),
    });

    const first = await persistence.flush();
    assert.equal(first.failed, true);
    assert.equal(first.historySaved, false);
    assert.equal(first.streakSaved, true);
    assert.equal(first.streak?.current, 1);
    assert.deepEqual(await history.getHistory(), []);

    const second = await persistence.flush();
    assert.equal(second.failed, false);
    assert.equal((await history.getHistory()).map((item) => item.puzzleId).join(','), 'p2');
    assert.equal((await streaks.getSnapshot()).currentByBand.band, 1);
  });
});
