import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  dropIndexFromPointer,
  dropIndexFromTranslation,
  OPENING_DRAG_ROW_FALLBACK,
} from '../openingDragIndex.ts';

describe('opening drag drop index', () => {
  it('keeps index on tiny / cancelled movement', () => {
    assert.equal(dropIndexFromTranslation(0, 2, 5), 2);
    assert.equal(dropIndexFromTranslation(10, 2, 5, [80, 80, 80, 80, 80]), 2);
  });

  it('moves across uneven measured heights', () => {
    const heights = [40, 120, 40, 200];
    assert.equal(dropIndexFromTranslation(100, 0, 4, heights), 1);
    assert.equal(dropIndexFromTranslation(200, 0, 4, heights), 2);
    assert.equal(dropIndexFromTranslation(-80, 3, 4, heights), 2);
  });

  it('clamps first and last', () => {
    assert.equal(dropIndexFromTranslation(-999, 0, 3), 0);
    assert.equal(dropIndexFromTranslation(999, 2, 3), 2);
  });

  it('falls back to uniform estimate without heights', () => {
    assert.equal(
      dropIndexFromTranslation(OPENING_DRAG_ROW_FALLBACK * 2 + 10, 0, 4),
      2,
    );
  });

  it('prefers absolute pointer vs measured frames (long names / mixed sizes)', () => {
    const frames = [
      { pageY: 100, height: 48 },
      { pageY: 160, height: 140 },
      { pageY: 320, height: 56 },
    ];
    assert.equal(dropIndexFromPointer(180, 50, 0, 3, frames), 1);
    assert.equal(dropIndexFromPointer(340, 200, 0, 3, frames), 2);
    assert.equal(dropIndexFromPointer(110, -20, 1, 3, frames), 0);
  });
});
