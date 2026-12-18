/**
 * RPC library sync stays off for vc30-compatible clients. Missing production
 * schema must not be treated as a document-sync failure.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { CloudOperationError } from '../../../cloud/diagnostics.ts';
import {
  PREVIEW_LIBRARY_SQLITE_SYNC,
  __setPreviewLibrarySqliteSyncForTests,
} from '../previewLibrarySqliteActivation.ts';
import {
  isLibrarySyncSchemaMissing,
  probePaginatedLibrarySyncReadiness,
} from '../publishedLibrarySync.ts';
import { lab } from './lab02c.ts';

afterEach(() => {
  __setPreviewLibrarySqliteSyncForTests(null);
});

test('Preview library sync flag is compile-time OFF', () => {
  assert.equal(PREVIEW_LIBRARY_SQLITE_SYNC, false);
});

test('paginated library sync stays not ready while the flag is off', async () => {
  const d = await lab(2);
  try {
    await d.run();
    const ready = await probePaginatedLibrarySyncReadiness(d.db, d.owner);
    assert.equal(ready.ready, false);
    if (!ready.ready) assert.equal(ready.reason, 'library_sync_flag_off');
  } finally {
    if (d.db.usable) await d.db.close();
  }
});

test('schema_missing from unapplied library RPCs is recognized for document-sync fallback', () => {
  assert.equal(isLibrarySyncSchemaMissing(new Error('schema_missing')), true);
  assert.equal(
    isLibrarySyncSchemaMissing(
      new CloudOperationError('schema_missing', 'library.transfer', 'remote', 404),
    ),
    true,
  );
  assert.equal(isLibrarySyncSchemaMissing(new Error('library_sync_offline')), false);
});
