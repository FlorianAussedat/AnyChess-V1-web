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
import { writeSnapshot, readSnapshot } from '../snapshotStorage.ts';
import { cloudBackupKey, cloudWorkspaceKey } from '../../cloud/syncableKeys.ts';
import {
  __resetPersonalBackupBootGateForTests,
  runPersonalBackupBootGate,
} from '../../personalBackup/bootResume.ts';
import { writeRestoreJournal } from '../../personalBackup/restoreJournal.ts';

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

  it('keeps workspace and backup snapshot roots after a complete collection', async () => {
    const raw = new MemoryKeyValueStorage();
    const workspace = cloudWorkspaceKey('owner-a');
    const backup = cloudBackupKey('stamp-1');
    const workspaceText = `workspace-${'w'.repeat(70_000)}`;
    const backupText = `backup-${'b'.repeat(70_000)}`;
    await writeSnapshot(raw, workspace, workspaceText);
    await writeSnapshot(raw, backup, backupText);
    await raw.setItem('anychess.storage.pool.v1.chunks.orphan.0', 'orphan');
    const before = await raw.getAllKeys();
    const workspaceChunks = before.filter((key) => key.startsWith(`${workspace}.chunks.`));
    const backupChunks = before.filter((key) => key.startsWith(`${backup}.chunks.`));
    assert.ok(workspaceChunks.length >= 2);
    assert.ok(backupChunks.length >= 2);
    const result = await collectUnreferencedBlocks(raw);
    assert.deepEqual(result.deleted, ['anychess.storage.pool.v1.chunks.orphan.0']);
    assert.equal(await readSnapshot(raw, workspace), workspaceText);
    assert.equal(await readSnapshot(raw, backup), backupText);
    for (const key of [...workspaceChunks, ...backupChunks]) {
      assert.ok(await raw.getItem(key));
    }
  });

  it('refuses collection when a backup snapshot root is unreadable', async () => {
    const raw = new MemoryKeyValueStorage();
    const backup = cloudBackupKey('stamp-2');
    await writeSnapshot(raw, backup, `backup-${'c'.repeat(70_000)}`);
    await raw.setItem(backup, '@anychess/snapshot-chunks/1:{bad');
    await raw.setItem('anychess.storage.pool.v1.chunks.orphan.0', 'orphan');
    const before = await raw.getAllKeys();
    const plan = await planBlockCollection(raw);
    const result = await collectUnreferencedBlocks(raw);
    assert.equal(plan.inventoryComplete, false);
    assert.deepEqual(result.deleted, []);
    assert.deepEqual(await raw.getAllKeys(), before);
  });

  it('resumes an interrupted collection from the boot gate on a physical backend', async () => {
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
    __resetPersonalBackupBootGateForTests();
    const gate = await runPersonalBackupBootGate(raw);
    assert.equal(gate.status, 'ready');
    assert.equal(await storage.getItem(KEY), payload(2));
    assert.equal(await raw.getItem(BLOCK_COLLECTION_JOURNAL_KEY), null);
    const after = await inspectStorage(raw);
    assert.equal(after.blocks.unreferencedCandidateCount, 0);
  });

  it('does not resume block collection while a personal restore journal is unresolved', async () => {
    const raw = new MemoryKeyValueStorage();
    await raw.setItem('anychess.storage.pool.v1.chunks.orphan.0', 'orphan');
    await raw.setItem(
      BLOCK_COLLECTION_JOURNAL_KEY,
      JSON.stringify({ version: 1, keys: ['anychess.storage.pool.v1.chunks.orphan.0'] }),
    );
    await writeRestoreJournal(raw, {
      version: 1,
      phase: 'committing',
      ownerId: 'alice',
      backupId: 'b-open',
      safetyBackupKey: 'anychess.cloud.backup.missing.v1',
      previousDocsDigest: 'x',
      targetDocsDigest: 'y',
      startedAtIso: new Date().toISOString(),
      holdPersisted: true,
    });
    __resetPersonalBackupBootGateForTests();
    const gate = await runPersonalBackupBootGate(raw);
    assert.notEqual(gate.status, 'ready');
    assert.equal(await raw.getItem('anychess.storage.pool.v1.chunks.orphan.0'), 'orphan');
    assert.ok(await raw.getItem(BLOCK_COLLECTION_JOURNAL_KEY));
  });
});
