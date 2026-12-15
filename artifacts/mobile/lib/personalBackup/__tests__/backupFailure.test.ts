import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  classifyPersonalBackupFailure,
  formatPersonalBackupFailure,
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
