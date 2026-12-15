/**
 * Real .anychess personal backup on a published SQLite library.
 * Distinguishes fixture reload from personal backup create/restore.
 *
 * Root cause of Pixel vc5 « La sauvegarde n'a pas pu être créée »:
 * createPersonalBackup → withLibraryDocuments → checkLegacy → consumer_suspended
 * when publication evidence exists. Transfer / archive / Android share never run.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { lab } from './lab02c.ts';
import {
  prepareWorkspaceRestore,
  resumeWorkspaceRestore,
  workspaceBackup,
} from '../workspaceRecovery.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import {
  __setProductRehearsalPortForTests,
  clearProductRehearsalSession,
  getProductRehearsalPort,
} from '../productRehearsalSession.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { sourceKey } from '../migrationSource.ts';
import { classifyPersonalBackupFailure } from '../../../personalBackup/backupFailure.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  __setProductRehearsalPortForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function publishedLab(n = 12) {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(n);
  await d.run();
  d.kv.locked = false;
  for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
    await d.kv.inject(key, value);
  }
  // Use the lab object as RecoveryPort so reopen updates d.db in place.
  const port = Object.assign(d, {
    owner: 'guest' as const,
  });
  __setProductRehearsalPortForTests(port);
  const bundle = await createPublishedStorageBundle(port, 'rehearsal');
  return { d, bundle, port, library: getActiveGameLibraryStore() };
}

test('published library: legacy createPersonalBackup admits consumer_suspended (Pixel root cause)', async () => {
  const d = await lab(8);
  await d.run();
  d.kv.locked = false;
  __setProductRehearsalPortForTests(null);
  const { OpeningsCorpusKeyValueStorage } = await import(
    '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts'
  );
  const { createPersonalBackup } = await import(
    '../../../personalBackup/createBackup.ts'
  );
  const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
  await assert.rejects(
    () => createPersonalBackup({ storage: corpus, omitProfile: true }),
    /library_published_backup_requires_workspace_port/,
  );
  const failure = classifyPersonalBackupFailure(new Error('consumer_suspended'));
  assert.equal(failure.code, 'consumer_suspended');
  assert.equal(failure.phase, 'admission');
  await d.db.close();
});

test('published library: createPersonalBackup routes via workspace port to a restorable .anychess', async () => {
  const { d, port, library, bundle } = await publishedLab(10);
  try {
    assert.ok(getProductRehearsalPort());
    await library.renameGame('g0', 'Pixel Backup Marker');
    const { OpeningsCorpusKeyValueStorage } = await import(
      '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts'
    );
    const { createPersonalBackup } = await import(
      '../../../personalBackup/createBackup.ts'
    );
    const { previewPersonalBackup } = await import(
      '../../../personalBackup/restoreBackup.ts'
    );
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    const created = await createPersonalBackup({ storage: corpus, omitProfile: true });
    assert.ok(created.fileText.length > 100);
    assert.equal(created.envelope.inventory.gameCount, 10);
    assert.ok(created.envelope.docs[sourceKey]);
    const libraryDoc = JSON.parse(created.envelope.docs[sourceKey]!);
    assert.equal(
      libraryDoc.games.find((g: { id: string }) => g.id === 'g0')?.displayName,
      'Pixel Backup Marker',
    );
    assert.equal(created.envelope.inventory.preferencesIncluded, true);
    assert.ok(created.envelope.docs[StorageKeys.userPreferences.key]);

    const preview = await previewPersonalBackup(created.fileText, 'guest');
    assert.equal(preview.ok, true);
    if (preview.ok) {
      assert.equal(preview.preview.envelope.inventory.gameCount, 10);
    }

    const direct = await workspaceBackup(port);
    assert.deepEqual(
      JSON.parse(created.envelope.docs[sourceKey]!).games.map(
        (g: { id: string; displayName?: string }) => ({
          id: g.id,
          displayName: g.displayName,
        }),
      ),
      JSON.parse(direct.envelope.docs[sourceKey]!).games.map(
        (g: { id: string; displayName?: string }) => ({
          id: g.id,
          displayName: g.displayName,
        }),
      ),
    );
  } finally {
    bundle.invalidate();
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});

test('published library: real .anychess create → mutate → restore compares content (not fixture reload)', async () => {
  const { d, port, library, bundle } = await publishedLab(10);
  try {
    await library.renameGame('g0', 'Before Export');
    const target = await workspaceBackup(port);
    const targetLibrary = JSON.parse(target.envelope.docs[sourceKey]!);
    assert.equal(
      targetLibrary.games.find((g: { id: string }) => g.id === 'g0')?.displayName,
      'Before Export',
    );

    await library.renameGame('g0', 'After Export Drift');
    await library.renameGame('g1', 'Should Vanish On Restore');
    const safety = await workspaceBackup(port);
    assert.notEqual(
      JSON.parse(safety.envelope.docs[sourceKey]!).games.find(
        (g: { id: string }) => g.id === 'g0',
      )?.displayName,
      'Before Export',
    );

    clearProductRehearsalSession();
    __setProductRehearsalPortForTests(port);
    bundle.invalidate();
    setActiveGameLibraryStore(null);

    await prepareWorkspaceRestore(port, target.fileText, safety);
    await resumeWorkspaceRestore(port);

    const rebound = await createPublishedStorageBundle(
      { owner: 'guest', kv: d.kv, db: d.db, reopen: () => d.reopen() },
      'rehearsal',
    );
    const after = getActiveGameLibraryStore();
    const g0 = await after.getGame('g0');
    assert.equal(g0?.displayName, 'Before Export');
    const g1 = await after.getGame('g1');
    assert.notEqual(g1?.displayName, 'Should Vanish On Restore');

    const final = await workspaceBackup(port);
    assert.deepEqual(
      JSON.parse(final.envelope.docs[sourceKey]!).games.map(
        (g: { id: string; displayName?: string }) => ({
          id: g.id,
          displayName: g.displayName,
        }),
      ),
      targetLibrary.games.map((g: { id: string; displayName?: string }) => ({
        id: g.id,
        displayName: g.displayName,
      })),
    );
    assert.equal(
      final.envelope.docs[StorageKeys.userPreferences.key],
      target.envelope.docs[StorageKeys.userPreferences.key],
    );
    rebound.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    await d.db.close();
  }
});
