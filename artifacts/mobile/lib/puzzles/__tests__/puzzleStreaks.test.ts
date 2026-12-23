import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  PuzzleStreakStore,
  applyStreakResult,
  emptyStreakState,
  PUZZLE_STREAK_STORAGE_KEY,
} from '../PuzzleStreakStore.ts';

describe('applyStreakResult', () => {
  it('increments current and best on solve', () => {
    const next = applyStreakResult(emptyStreakState(), '1600-1800', true);
    assert.equal(next.currentByBand['1600-1800'], 1);
    assert.equal(next.bestByBand['1600-1800'], 1);
  });

  it('resets current on fail without clearing best', () => {
    let state = applyStreakResult(emptyStreakState(), 'all', true);
    state = applyStreakResult(state, 'all', true);
    state = applyStreakResult(state, 'all', true);
    assert.equal(state.currentByBand.all, 3);
    assert.equal(state.bestByBand.all, 3);

    state = applyStreakResult(state, 'all', false);
    assert.equal(state.currentByBand.all, 0);
    assert.equal(state.bestByBand.all, 3);
  });

  it('tracks bands independently', () => {
    let state = applyStreakResult(emptyStreakState(), 'lt800', true);
    state = applyStreakResult(state, 'gt2200', true);
    state = applyStreakResult(state, 'gt2200', true);
    assert.equal(state.currentByBand.lt800, 1);
    assert.equal(state.currentByBand.gt2200, 2);
    assert.equal(state.bestByBand.gt2200, 2);
  });
});

describe('PuzzleStreakStore', () => {
  it('persists via KeyValueStorage and exposes recordResult', async () => {
    const mem = new MemoryKeyValueStorage();
    const store = new PuzzleStreakStore(mem);
    const a = await store.recordResult('800-1000', true);
    assert.deepEqual(a, { current: 1, best: 1 });
    await store.recordResult('800-1000', true);
    const snap = await store.getSnapshot();
    assert.equal(snap.currentByBand['800-1000'], 2);
    assert.equal(snap.bestByBand['800-1000'], 2);

    const raw = await mem.getItem(PUZZLE_STREAK_STORAGE_KEY);
    assert.ok(raw && raw.includes('800-1000'));

    await store.recordResult('800-1000', false);
    const afterFail = await store.getSnapshot();
    assert.equal(afterFail.currentByBand['800-1000'], 0);
    assert.equal(afterFail.bestByBand['800-1000'], 2);

    await store.resetAll();
    const cleared = await store.getSnapshot();
    assert.deepEqual(cleared, emptyStreakState());
  });

  it('keeps every concurrent solve in the current streak and the best', async () => {
    const store = new PuzzleStreakStore(new MemoryKeyValueStorage());
    await Promise.all([1, 2, 3, 4].map(() => store.recordResult('band', true)));
    const snap = await store.getSnapshot();
    assert.equal(snap.currentByBand.band, 4);
    assert.equal(snap.bestByBand.band, 4);
  });

  it('applies a later failure after concurrent solves without lowering the best', async () => {
    const store = new PuzzleStreakStore(new MemoryKeyValueStorage());
    await Promise.all([1, 2, 3].map(() => store.recordResult('band', true)));
    await store.recordResult('band', false);
    const snap = await store.getSnapshot();
    assert.equal(snap.currentByBand.band, 0);
    assert.equal(snap.bestByBand.band, 3);
  });

  it('leaves the previous streak in place when the write fails', async () => {
    const memory = new MemoryKeyValueStorage();
    const store = new PuzzleStreakStore(memory);
    await store.recordResult('band', true);
    const failing = new PuzzleStreakStore({
      getItem: (key) => memory.getItem(key),
      setItem: (key, value) => memory.setItem(key, value),
      removeItem: (key) => memory.removeItem(key),
      updateItem: async () => {
        throw new Error('disk_full');
      },
    });
    await assert.rejects(() => failing.recordResult('band', true), /disk_full/);
    const snap = await store.getSnapshot();
    assert.equal(snap.currentByBand.band, 1);
    assert.equal(snap.bestByBand.band, 1);
  });
});
