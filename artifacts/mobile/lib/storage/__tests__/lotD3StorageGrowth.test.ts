import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AsyncKeyValueStorage } from '../AsyncKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../KeyValueStorage.ts';
import { inspectStorage } from '../storageDiagnostics.ts';
import {
  planBlockCollection,
  setBlockCollectionEnabledForTests,
} from '../blockLifecycle.ts';
import { backupRetentionPlan } from '../../cloud/verifiedBackup.ts';
import { StorageKeys } from '../StorageKeys.ts';

const KEY = StorageKeys.repertoires.key;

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

describe('Lot D3 storage growth', () => {
  it('SAT-07 does not create a new block for 1000 identical writes', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    const value = payload(1);
    for (let i = 0; i < 1000; i++) await storage.setItem(KEY, value);
    const report = await inspectStorage(raw);
    assert.equal(report.blocks.count, 1);
    assert.equal(report.blocks.referencedCount, 1);
    assert.equal(report.blocks.unreferencedCandidateCount, 0);
    assert.equal(await storage.getItem(KEY), value);
  });

  it('SAT-06 measures unbounded growth when superseded blocks are retained', async () => {
    setBlockCollectionEnabledForTests(false);
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    for (let i = 0; i < 40; i++) await storage.setItem(KEY, payload(i));
    const report = await inspectStorage(raw);
    const plan = await planBlockCollection(raw);
    assert.equal(report.blocks.referencedCount, 1);
    assert.equal(report.blocks.unreferencedCandidateCount, 39);
    assert.equal(plan.inventoryComplete, true);
    assert.equal(plan.candidates.length, 39);
    assert.ok(report.blocks.unreferencedCandidateBytes > report.blocks.referencedBytes);
    assert.equal(await storage.getItem(KEY), payload(39));
    setBlockCollectionEnabledForTests(false);
  });

  it('does not authorize backup deletion while unique recovery states remain', async () => {
    const raw = new MemoryKeyValueStorage();
    const storage = new AsyncKeyValueStorage(raw);
    await storage.setItem(KEY, payload(1));
    await raw.setItem(
      'anychess.cloud.backup.one.v1',
      JSON.stringify({ version: 2, ownerId: 'owner-a', docs: { [KEY]: payload(1) } }),
    );
    await raw.setItem(
      'anychess.cloud.backup.two.v1',
      JSON.stringify({ version: 2, ownerId: 'owner-a', docs: { [KEY]: payload(2) } }),
    );
    const plan = await backupRetentionPlan(raw, 'owner-a', 1);
    assert.equal(plan.deletionAuthorized, false);
    assert.equal(plan.distinct, 2);
    assert.equal(plan.uniqueBeyondTarget, 1);
    assert.equal(await raw.getItem('anychess.cloud.backup.one.v1') != null, true);
    assert.equal(await raw.getItem('anychess.cloud.backup.two.v1') != null, true);
  });
});
