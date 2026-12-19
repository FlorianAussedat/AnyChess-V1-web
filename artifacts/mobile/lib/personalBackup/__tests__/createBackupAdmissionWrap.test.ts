/**
 * createPersonalBackup must route on wrapped admission errors, not exact
 * message === 'consumer_suspended' (Pixel vc6 local_storage mask).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudOperationError } from '../../cloud/diagnostics.ts';
import { createPersonalBackup } from '../createBackup.ts';
import type { KeyValueStorage } from '../../storage/KeyValueStorage.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
} from '../../gameLibrary/sqlite/productRehearsalSession.ts';
import { classifyPersonalBackupFailure } from '../backupFailure.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

function storageThrowingWrappedAdmission(): KeyValueStorage {
  const wrapped = new CloudOperationError(
    'local_storage',
    'workspace.read_document.0',
    'local',
    undefined,
    undefined,
    { cause: new Error('consumer_suspended') },
  );
  return {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
    withLibraryDocuments: async () => {
      throw wrapped;
    },
  };
}

test('createPersonalBackup: wrapped local_storage←consumer_suspended takes admission path', async () => {
  // No port → library_published_backup_requires_workspace_port proves the
  // wrapped error was recognized (exact message compare would have rethrown).
  __setProductRehearsalPortForTests(null);
  try {
    await assert.rejects(
      () =>
        createPersonalBackup({
          storage: storageThrowingWrappedAdmission(),
          omitProfile: true,
        }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(
          error.message,
          /library_published_backup_requires_workspace_port/,
        );
        const failure = classifyPersonalBackupFailure(error);
        assert.equal(failure.code, 'library_published_no_port');
        return true;
      },
    );
  } finally {
    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(null);
  }
});

test('sauvegardes.tsx retains create diagnostic across refresh finally', () => {
  const src = readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../app/sauvegardes.tsx',
    ),
    'utf8',
  );
  assert.match(src, /retainError:\s*true/);
  assert.match(src, /isPersonalBackupAdmissionSuspended/);
  assert.match(src, /sauvegardes-create-ok/);
  assert.match(src, /createAndOfferPersonalBackup/);
  const flow = readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      '../backupFlow.ts',
    ),
    'utf8',
  );
  assert.match(flow, /writePersonalBackupCreateArtifact/);
  assert.match(flow, /decodeAndValidateBackup/);
  assert.doesNotMatch(src, /transfer:ok/);
  assert.doesNotMatch(src, /await refresh\(\);\s*\n\s*\}\s*;/);
});

test('createPersonalBackup: exact-message-only would rethrow local_storage; helper does not', async () => {
  const wrapped = new CloudOperationError(
    'local_storage',
    'storage.read',
    'local',
    undefined,
    undefined,
    { cause: new Error('consumer_suspended') },
  );
  assert.equal(wrapped.message, 'local_storage');
  assert.notEqual(wrapped.message, 'consumer_suspended');
  __setProductRehearsalPortForTests(null);
  try {
    await assert.rejects(
      () =>
        createPersonalBackup({
          storage: {
            getItem: async () => null,
            setItem: async () => {},
            removeItem: async () => {},
            withLibraryDocuments: async () => {
              throw wrapped;
            },
          },
          omitProfile: true,
        }),
      /library_published_backup_requires_workspace_port/,
    );
  } finally {
    __setProductRehearsalPortForTests(null);
    clearProductRehearsalSession();
  }
});
