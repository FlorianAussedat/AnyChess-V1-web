/**
 * Architectural guards so a later store cannot write through a rebound global facade.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const mobileRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..');

function read(rel: string): string {
  return readFileSync(join(mobileRoot, rel), 'utf8');
}

describe('SQLite preview owner storage binding', () => {
  it('captures the starting owner before a serialized write and refuses an unbound facade action', () => {
    const serialized = read('lib/storage/serializedUpdate.ts');
    const binding = read('lib/storage/ownerStorageBinding.ts');
    const facade = read('lib/sqlitePreview/guestAsyncStorage.ts');
    const operation = read('lib/sqlitePreview/ownerStorageOperation.ts');
    const context = read('lib/sqlitePreview/ownerSessionContext.ts');
    assert.match(serialized, /captureSerializedOwnerOperation\(storage\)/);
    assert.match(serialized, /runSerializedOwnerOperation/);
    assert.match(binding, /captured\.assertActive\(\)/);
    assert.match(binding, /captured\.storage/);
    assert.doesNotMatch(binding, /action\.length < 1/);
    assert.match(facade, /registerGlobalAsyncStorageFacade/);
    assert.doesNotMatch(facade, /bindGuestAsyncStorageSession\(\);/);
    assert.doesNotMatch(facade, /setTimeout/);
    assert.match(read('lib/sqlitePreview/ownerPrivateStores.ts'), /ensureOwnerPrivateStores/);
    assert.match(read('lib/preferences/PreferencesStore.ts'), /privateStoreFacade/);
    assert.match(operation, /bindOwnerKeyValueStorage\(session\)/);
    assert.match(operation, /activeSessionOrRefuse/);
    const keyValue = read('lib/sqlitePreview/guestKeyValueStorage.ts');
    assert.doesNotMatch(keyValue, /this\.bound \?\? requireActiveOwnerSession/);
    assert.match(keyValue, /new GuestKeyValueStorage\(null\)/);
    assert.doesNotMatch(context, /async_hooks|AsyncLocalStorage/);
    assert.doesNotMatch(facade, /AsyncLocalStorage/);
  });

  it('requires every AsyncStorage serialized consumer to use the captured storage', () => {
    const consumers = [
      'lib/openingTree/treeUiPrefs.ts',
      'lib/gameRepertoireAnalysis/platformUsernamePrefs.ts',
    ];
    for (const rel of consumers) {
      const source = read(rel);
      assert.match(source, /serializedUpdate\(AsyncStorage,/);
      assert.match(source, /async \(storage\) =>/);
      assert.doesNotMatch(source, /async \(\) => \{\n    const current = await load/);
    }

    const libRoot = join(mobileRoot, 'lib');
    const stack = [libRoot];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
          stack.push(path);
          continue;
        }
        if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue;
        const source = readFileSync(path, 'utf8');
        if (!source.includes("from '@react-native-async-storage/async-storage'")) continue;
        if (!source.includes('serializedUpdate(AsyncStorage')) continue;
        assert.match(
          source,
          /serializedUpdate\(AsyncStorage,[\s\S]*async \(storage\) =>/,
          `${path} queues AsyncStorage without the captured owner storage`,
        );
      }
    }
  });

  it('captures the owner backend before AsyncKeyValueStorage waits on its queue', () => {
    const source = read('lib/storage/AsyncKeyValueStorage.ts');
    assert.match(source, /bindOwnerBackend\(this\.backend, AsyncStorage\)/);
    const update = source.slice(source.indexOf('async updateItem('), source.indexOf('async setItem('));
    assert.match(update, /const backend = this\.boundBackend\(\)/);
    assert.ok(update.indexOf('const backend = this.boundBackend()') < update.indexOf('serializedUpdate'));
    const favorites = read('lib/defendDraw/favoritesStore.ts');
    assert.match(favorites, /const storage = favoriteStorage\(\)/);
    assert.match(favorites, /await persist\(set, storage\)/);
  });
});
