/**
 * Account/workspace switches must drop the live GameLibraryStore cache
 * (domain-map gap found during lot 02B).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  GameLibraryStore,
  GAME_LIBRARY_STORAGE_KEY,
} from '../GameLibraryStore.ts';
import { MemoryKeyValueStorage } from '../../storage/KeyValueStorage.ts';

const here = dirname(fileURLToPath(import.meta.url));
const engineSource = readFileSync(
  join(here, '../../cloud/CloudSyncEngine.ts'),
  'utf8',
);

function libraryDoc(id: string, white: string): string {
  return JSON.stringify({
    version: 2,
    folders: [],
    games: [
      {
        id,
        fingerprint: `fp-${id}`,
        headers: { white },
        initialFen:
          'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
        moves: [],
        hasVariations: false,
        source: { importedAt: 1, rawPgn: '1. e4 *' },
      },
    ],
  });
}

describe('game library cache on account change', () => {
  it('CloudSyncEngine discards the active library store when invalidating workspace caches', () => {
    assert.match(
      engineSource,
      /getActiveGameLibraryStore\(\)\.discardCachedSnapshot\s*\(/,
    );
    assert.match(
      engineSource,
      /discardRepertoireCache[\s\S]*getActiveGameLibraryStore\(\)\.discardCachedSnapshot/,
    );
  });

  it('discardCachedSnapshot clears a hot cache so the next read uses storage', async () => {
    const storage = new MemoryKeyValueStorage();
    const store = new GameLibraryStore(storage);
    await storage.setItem(GAME_LIBRARY_STORAGE_KEY, libraryDoc('a1', 'Alice'));
    assert.equal((await store.getSnapshot()).games[0]?.id, 'a1');

    await storage.setItem(GAME_LIBRARY_STORAGE_KEY, libraryDoc('b2', 'Bob'));
    // Simulate a switch that replaced the document while a cache existed.
    store.discardCachedSnapshot();
    const next = await store.getSnapshot();
    assert.equal(next.games[0]?.id, 'b2');
    assert.equal(next.games[0]?.headers.white, 'Bob');
  });
});
