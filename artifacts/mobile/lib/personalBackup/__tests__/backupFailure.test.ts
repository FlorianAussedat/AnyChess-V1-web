import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudOperationError } from '../../cloud/diagnostics.ts';
import {
  classifyPersonalBackupFailure,
  collectErrorMessages,
  formatPersonalBackupFailure,
  isPersonalBackupAdmissionSuspended,
} from '../backupFailure.ts';

test('classifyPersonalBackupFailure maps admission and transfer codes', () => {
  assert.deepEqual(classifyPersonalBackupFailure(new Error('consumer_suspended')), {
    code: 'consumer_suspended',
    phase: 'admission',
    detail: 'consumer_suspended',
  });
  assert.equal(
    classifyPersonalBackupFailure(new Error('library_published_backup_requires_workspace_port'))
      .code,
    'library_published_no_port',
  );
  assert.equal(
    classifyPersonalBackupFailure('transfer_failed', 'transfer').code,
    'transfer_failed',
  );
  assert.equal(
    classifyPersonalBackupFailure(new Error('sqlite_handle_expired')).code,
    'sqlite_handle_expired',
  );
});

test('formatPersonalBackupFailure keeps user text and appends machine code', () => {
  const formatted = formatPersonalBackupFailure(
    classifyPersonalBackupFailure(new Error('consumer_suspended')),
    'La sauvegarde n’a pas pu être créée.',
  );
  assert.match(formatted, /La sauvegarde/);
  assert.match(formatted, /\[admission\/consumer_suspended\]/);
});

test('wrapped CloudOperationError(local_storage) retains consumer_suspended via cause', () => {
  const wrapped = new CloudOperationError(
    'local_storage',
    'workspace.read_document.0',
    'local',
    undefined,
    undefined,
    { cause: new Error('consumer_suspended') },
  );
  assert.deepEqual(collectErrorMessages(wrapped), [
    'local_storage',
    'consumer_suspended',
  ]);
  assert.equal(isPersonalBackupAdmissionSuspended(wrapped), true);
  const failure = classifyPersonalBackupFailure(wrapped);
  assert.equal(failure.code, 'consumer_suspended');
  assert.equal(failure.phase, 'admission');
  assert.equal(failure.detail, 'local_storage ← consumer_suspended');
  const formatted = formatPersonalBackupFailure(
    failure,
    'La sauvegarde n’a pas pu être créée.',
  );
  assert.match(formatted, /\[admission\/consumer_suspended\]/);
  assert.match(formatted, /local_storage ← consumer_suspended/);
  // Pixel vc6 surface must not stay [admission/unknown] local_storage.
  assert.doesNotMatch(formatted, /\[admission\/unknown\]/);
});

test('create artifact integrity is write, not unknown/unknown', () => {
  const failure = classifyPersonalBackupFailure(
    new Error('create_artifact_integrity:readback_mismatch'),
  );
  assert.equal(failure.code, 'create_artifact_integrity');
  assert.equal(failure.phase, 'write');
  const formatted = formatPersonalBackupFailure(
    failure,
    'La sauvegarde n’a pas pu être créée.',
  );
  assert.match(formatted, /\[write\/create_artifact_integrity\]/);
});

test('Pixel vc7 library_page_required is collect, not unknown/unknown', () => {
  const failure = classifyPersonalBackupFailure(new Error('library_page_required'));
  assert.equal(failure.code, 'library_page_required');
  assert.equal(failure.phase, 'collect');
  const formatted = formatPersonalBackupFailure(
    failure,
    'La sauvegarde n’a pas pu être créée.',
  );
  assert.match(formatted, /\[collect\/library_page_required\]/);
  assert.doesNotMatch(formatted, /\[unknown\/unknown\]/);
});

test('exact-message-only compare would miss wrapped admission — helper does not', () => {
  const wrapped = new CloudOperationError(
    'local_storage',
    'storage.read',
    'local',
    undefined,
    undefined,
    { cause: new Error('consumer_suspended') },
  );
  const topLevel = wrapped instanceof Error ? wrapped.message : String(wrapped);
  assert.equal(topLevel, 'local_storage');
  assert.notEqual(topLevel, 'consumer_suspended');
  assert.equal(isPersonalBackupAdmissionSuspended(wrapped), true);
});
