import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  __resetStorageCoordinationForTests,
  classifyStorageFailure,
  getCombinedBusyLock,
  runStorageExclusive,
  storageBarrierCopy,
} from '../storageCoordination.ts';
import {
  cloudOperationCoordinator,
  __resetCloudOperationCoordinatorForTests,
} from '../../cloud/operationCoordinator.ts';

test('storage coordination: exclusive kinds serialize and classify failures', async () => {
  __resetStorageCoordinationForTests();
  __resetCloudOperationCoordinatorForTests();
  const order: string[] = [];
  await runStorageExclusive('library-mutation', 'guest', async () => {
    order.push('a');
    assert.ok(getCombinedBusyLock());
    await assert.rejects(
      () => runStorageExclusive('workspace-restore', 'guest', async () => 'no'),
      /storage_busy/,
    );
    order.push('b');
    return 'ok';
  });
  assert.deepEqual(order, ['a', 'b']);
  assert.equal(getCombinedBusyLock(), null);

  const diag = classifyStorageFailure(new Error('SQLITE_BUSY: database is locked'));
  assert.equal(diag.reason, 'sqlite_locked');
  assert.equal(diag.recoverable, false);
  assert.match(storageBarrierCopy('recoverable', 'fr'), /récupérable/i);
  assert.match(storageBarrierCopy('recoverable', 'en'), /Recoverable/i);
  assert.equal(classifyStorageFailure(new Error('owner_changed')).reason, 'owner_mismatch');
  assert.equal(classifyStorageFailure(new Error('quota exceeded')).reason, 'async_quota');
});

test('storage coordination: cloud exclusive blocks library mutation', async () => {
  __resetStorageCoordinationForTests();
  const { MemoryKeyValueStorage } = await import('../KeyValueStorage.ts');
  const { CLOUD_ACTIVE_USER_KEY } = await import('../../cloud/syncableKeys.ts');
  const kv = new MemoryKeyValueStorage();
  await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'A');
  __resetCloudOperationCoordinatorForTests(kv);
  await cloudOperationCoordinator.runExclusive('personal-restore', 'A', async () => {
    await assert.rejects(
      () => runStorageExclusive('library-mutation', 'A', async () => 'x'),
      /storage_busy/,
    );
    return true;
  });
});
