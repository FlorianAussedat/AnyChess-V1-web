import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareOverlayContent } from './compare-overlay-content.mjs';

describe('preview overlay content comparator', () => {
  it('refuses empty content identifier lists even when versions increase', () => {
    const result = compareOverlayContent({
      versionBefore: '31',
      versionAfter: '32',
      contentIdsBefore: [],
      contentIdsAfter: [],
    });
    assert.equal(result.ok, false);
    assert.equal(result.contentMatch, false);
    assert.deepEqual(result.reasons, ['content_ids_empty']);
  });

  it('accepts the same non-empty identifiers after a version increase', () => {
    const result = compareOverlayContent({
      versionBefore: '31',
      versionAfter: '32',
      contentIdsBefore: ['study-b', 'study-a'],
      contentIdsAfter: ['study-a', 'study-b'],
    });
    assert.equal(result.ok, true);
    assert.equal(result.contentMatch, true);
  });
});
