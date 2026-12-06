import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  cachedTrainingPathsForPgn,
  invalidateTrainingPathsCache,
  trainingPathsCacheSize,
} from '../trainingPathsCache.ts';

const PGN = `[Event "?"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *`;

describe('trainingPathsCache', () => {
  it('parses once and reuses paths for the same PGN', () => {
    invalidateTrainingPathsCache();
    assert.equal(trainingPathsCacheSize(), 0);
    const a = cachedTrainingPathsForPgn(PGN);
    const sizeAfterFirst = trainingPathsCacheSize();
    assert.ok(sizeAfterFirst >= 1);
    const b = cachedTrainingPathsForPgn(PGN);
    assert.equal(trainingPathsCacheSize(), sizeAfterFirst);
    assert.equal(a.length, b.length);
    assert.equal(a[0]?.id, b[0]?.id);
    assert.ok(a === b);
  });

  it('invalidates a fingerprint so the next read reparses', () => {
    invalidateTrainingPathsCache();
    const first = cachedTrainingPathsForPgn(PGN);
    invalidateTrainingPathsCache(PGN);
    const second = cachedTrainingPathsForPgn(PGN);
    assert.deepEqual(
      first.map((p) => p.id),
      second.map((p) => p.id),
    );
    assert.notEqual(first, second);
  });
});
