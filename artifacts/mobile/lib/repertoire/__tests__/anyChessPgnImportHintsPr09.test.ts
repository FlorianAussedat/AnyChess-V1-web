/**
 * PR09 — explicit AnyChess PGN metadata restore (tags/favorite).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';
import { OpeningEnrichmentStore } from '../OpeningEnrichmentStore.ts';
import {
  hintsFromPgnText,
  pgnBatchHasRestorableHints,
  applyAnyChessPgnImportHints,
} from '../applyAnyChessPgnImportHints.ts';
import { readAnyChessPgnImportHints } from '../anyChessPgnMeta.ts';

const SAMPLE = `[Event "PR09"]
[AnyChessSide "black"]
[AnyChessFolder "Noirs/Sicilienne"]
[AnyChessTags "qa, tree, qa"]
[AnyChessFavorite "1"]

1. e4 c5 *
`;

describe('PR09 AnyChess PGN import hints', () => {
  it('decodes headers without inventing ids', () => {
    const hints = hintsFromPgnText(SAMPLE);
    assert.equal(hints.side, 'black');
    assert.equal(hints.folderPath, 'Noirs/Sicilienne');
    assert.deepEqual(hints.tags, ['qa', 'tree', 'qa']);
    assert.equal(hints.favorite, true);
    assert.equal(
      readAnyChessPgnImportHints({ AnyChessFavorite: 'true' }).favorite,
      true,
    );
  });

  it('detects restorable presentation hints', () => {
    assert.equal(pgnBatchHasRestorableHints([{ pgnText: SAMPLE }]), true);
    assert.equal(pgnBatchHasRestorableHints([{ pgnText: '1. e4 e5 *' }]), false);
  });

  it('applies tags/favorite explicitly without duplicating tag catalog', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new OpeningEnrichmentStore(storage);
    await store.ensureLoaded();
    await store.createTag('qa');

    const r1 = await applyAnyChessPgnImportHints(
      store,
      [{ id: 'f1', pgnText: SAMPLE }],
      { applyFavorite: true, applyTags: true },
    );
    assert.equal(r1.favorites, 1);
    assert.ok(store.isFavorite('f1'));
    const tags = store.getTags();
    assert.equal(tags.filter((t) => t.name.toLowerCase() === 'qa').length, 1);
    assert.ok(tags.some((t) => t.name === 'tree'));
    assert.ok(store.tagIdsForFile('f1').length >= 2);

    // Second apply reuses same tags.
    await applyAnyChessPgnImportHints(
      store,
      [{ id: 'f2', pgnText: SAMPLE }],
      { applyFavorite: false, applyTags: true },
    );
    assert.equal(store.getTags().filter((t) => t.name.toLowerCase() === 'qa').length, 1);
    assert.equal(store.isFavorite('f2'), false);
  });

  it('does nothing when options are off', async () => {
    const store = new OpeningEnrichmentStore(new MemoryKeyValueStorage());
    const r = await applyAnyChessPgnImportHints(
      store,
      [{ id: 'f1', pgnText: SAMPLE }],
      { applyFavorite: false, applyTags: false },
    );
    assert.deepEqual(r, { favorites: 0, tagsAttached: 0 });
    assert.equal(store.isFavorite('f1'), false);
  });
});
