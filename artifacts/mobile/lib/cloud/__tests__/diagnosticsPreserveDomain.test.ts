/**
 * Non-regression: cloudStep must not mask product admission errors as local_storage.
 * Pixel vc6 NO GO: [admission/unknown] local_storage hid consumer_suspended.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CloudOperationError,
  cloudStep,
  isPreservedLocalDomainError,
  reportCloudError,
} from '../diagnostics.ts';
import {
  classifyPersonalBackupFailure,
  collectErrorMessages,
  isPersonalBackupAdmissionSuspended,
} from '../../personalBackup/backupFailure.ts';

test('isPreservedLocalDomainError keeps consumer_suspended', () => {
  assert.equal(isPreservedLocalDomainError(new Error('consumer_suspended')), true);
  assert.equal(isPreservedLocalDomainError(new Error('library_page_required')), true);
  assert.equal(isPreservedLocalDomainError(new Error('storage_busy')), true);
  assert.equal(isPreservedLocalDomainError(new Error('random_io_failure')), false);
  assert.equal(
    isPreservedLocalDomainError(
      new CloudOperationError('local_storage', 'storage.read', 'local'),
    ),
    false,
  );
});

test('cloudStep rethrows consumer_suspended unchanged (no local_storage wrap)', async () => {
  await assert.rejects(
    () =>
      cloudStep('workspace.read_document.0', 'local', async () => {
        throw new Error('consumer_suspended');
      }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, 'consumer_suspended');
      assert.equal(error instanceof CloudOperationError, false);
      return true;
    },
  );
});

test('cloudStep still classifies opaque local I/O as local_storage with cause', async () => {
  const root = new Error('sqlite blob unreadable');
  await assert.rejects(
    () =>
      cloudStep('storage.read', 'local', async () => {
        throw root;
      }),
    (error: unknown) => {
      assert.ok(error instanceof CloudOperationError);
      assert.equal(error.kind, 'local_storage');
      assert.equal(error.message, 'local_storage');
      assert.equal(error.cause, root);
      return true;
    },
  );
});

test('reportCloudError attaches cause so diagnostics retain the original', () => {
  const root = new Error('consumer_suspended');
  const wrapped = reportCloudError('storage.read', 'local', root);
  assert.equal(wrapped.kind, 'local_storage');
  assert.equal(wrapped.cause, root);
  assert.deepEqual(collectErrorMessages(wrapped), [
    'local_storage',
    'consumer_suspended',
  ]);
  assert.equal(isPersonalBackupAdmissionSuspended(wrapped), true);
  const failure = classifyPersonalBackupFailure(wrapped, 'admission');
  assert.equal(failure.code, 'consumer_suspended');
  assert.equal(failure.phase, 'admission');
  assert.match(failure.detail, /local_storage ← consumer_suspended/);
});
