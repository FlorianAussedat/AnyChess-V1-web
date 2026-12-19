import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { AsyncKeyValueStorage } from '../AsyncKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { inspectStorage } from '../storageDiagnostics.ts';
import {
  BLOCK_COLLECTION_JOURNAL_KEY,
  collectUnreferencedBlocks,
  planBlockCollection,
  resumeInterruptedBlockCollection,
  setBlockCollectionEnabledForTests,
} from '../blockLifecycle.ts';
import { StorageKeys } from '../StorageKeys.ts';

const KEY = StorageKeys.repertoires.key;

afterEach(() => setBlockCollectionEnabledForTests(true));

function payload(version: number): string {
  return JSON.stringify({
    version: 2,
    folders: [{ id: 'root', name: 'Root', parentId: null }],
    files: [
      {
        id: `file-${version}`,
        filename: 'study.pgn',
        pgnText: `1. e4 e5 ${'variation '.repeat(400)}${version} *`,
        folderId: 'root',
        importedAt: '2026-01-01',
      },
    ],
  });
}

describe('Lot D4 historical block lifecycle', () => {
  it('SAT-06 keeps rewrite growth bounded after a complete inventory', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    for (let i = 0; i < 40; i++) await storage.setItem(KEY, payload(i));
    const report = await inspectStorage(raw);
    assert.equal(await storage.getItem(KEY), payload(39));
    assert.equal(report.blocks.referencedCount, 1);
    assert.equal(report.blocks.unreferencedCandidateCount, 0);
    assert.equal(report.blocks.count, report.blocks.referencedCount);
    assert.equal(report.blocks.unreferencedCandidateCount, 0);
  });

  it('SAT-04 keeps the previous root readable when a block write fails', async () => {
    class Fault extends MemoryKeyValueStorage {
      failBlocks = false;
      override async setItem(key: string, value: string) {
        if (this.failBlocks && key.includes('.chunks.')) {
          throw new Error('SQLITE_FULL database or disk is full');
        }
        return super.setItem(key, value);
      }
    }
    const raw = new Fault();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(KEY, payload(1));
    raw.failBlocks = true;
    await assert.rejects(() => storage.setItem(KEY, payload(2)));
    assert.equal(await storage.getItem(KEY), payload(1));
  });

  it('SAT-05 keeps the previous document when root publication fails', async () => {
    class Fault extends MemoryKeyValueStorage {
      failRoot = false;
      override async setItem(key: string, value: string) {
        if (this.failRoot && key === KEY) {
          throw new Error('SQLITE_FULL database or disk is full');
        }
        return super.setItem(key, value);
      }
    }
    const raw = new Fault();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(KEY, payload(1));
    raw.failRoot = true;
    await assert.rejects(() => storage.setItem(KEY, payload(2)));
    assert.equal(await storage.getItem(KEY), payload(1));
  });

  it('deletes nothing when collection is asked to read reconstructed documents', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(KEY, payload(1));
    const before = await raw.getAllKeys();
    const plan = await planBlockCollection(storage);
    const result = await collectUnreferencedBlocks(storage);
    assert.equal(plan.inventoryComplete, false);
    assert.equal(plan.refusedReason, 'reconstructing_adapter');
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(await raw.getAllKeys(), before);
    assert.equal(await storage.getItem(KEY), payload(1));
  });

  it('deletes nothing when a root is unreadable', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    setBlockCollectionEnabledForTests(false);
    await storage.setItem(KEY, payload(1));
    await storage.setItem(KEY, payload(2));
    const before = await raw.getAllKeys();
    await raw.setItem(StorageKeys.userPreferences.key, '@anychess/shared-documents/1:{bad');
    const plan = await planBlockCollection(raw);
    const result = await collectUnreferencedBlocks(raw);
    assert.equal(plan.inventoryComplete, false);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(await raw.getAllKeys(), [...before, StorageKeys.userPreferences.key]);
  });

  it('resumes an interrupted collection without deleting a referenced block', async () => {
    class Fault extends MemoryKeyValueStorage {
      failRemove = false;
      override async removeItem(key: string) {
        if (this.failRemove && key.includes('.chunks.')) {
          this.failRemove = false;
          throw new Error('interrupted');
        }
        return super.removeItem(key);
      }
    }
    setBlockCollectionEnabledForTests(false);
    const raw = new Fault();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(KEY, payload(1));
    await storage.setItem(KEY, payload(2));
    setBlockCollectionEnabledForTests(true);
    raw.failRemove = true;
    await assert.rejects(() => collectUnreferencedBlocks(raw), /interrupted/);
    assert.ok(await raw.getItem(BLOCK_COLLECTION_JOURNAL_KEY));
    const active = await planBlockCollection(raw);
    assert.equal(active.referenced.length, 1);
    const resumed = await resumeInterruptedBlockCollection(raw);
    assert.ok(resumed.deleted.length >= 1);
    assert.equal(await storage.getItem(KEY), payload(2));
    const after = await inspectStorage(raw);
    assert.equal(after.blocks.referencedCount, 1);
    assert.equal(after.blocks.unreferencedCandidateCount, 0);
    assert.equal(await raw.getItem(BLOCK_COLLECTION_JOURNAL_KEY), null);
  });
});
