/**
 * Compatibility matrix after real migration + Lot 03 imports:
 * openings corpus keys, preferences, published browse, backup port path,
 * and sync suspension stay coherent without Preview activation.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { DEVICE_PREFERENCES_KEY } from '../../../cloud/syncableKeys.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { persistPgnImportVerified } from '../../importPipeline.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { migrateExistingLibrary } from '../migrateExistingLibrary.ts';
import { probeLibrarySyncReadiness } from '../publishedLibrarySync.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { workspaceBackup } from '../workspaceRecovery.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { lab } from './lab02c.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

const PGN = `[Event "Compat"]
[White "W"]
[Black "B"]
[Result "1-0"]
[Date "2024.07.01"]

1. e4 e5 1-0
`;

test('compatibility matrix: prefs, openings facade, import, backup, sync gate after real migrate', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await lab(0, { text: null });
  try {
    d.kv.locked = false;
    for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
      await d.kv.inject(key, value);
    }
    await d.kv.setItem(
      StorageKeys.userPreferences.key,
      JSON.stringify({ locale: 'fr', boardTheme: 'compat' }),
    );
    await d.kv.setItem(DEVICE_PREFERENCES_KEY, JSON.stringify({ haptics: true }));

    const kvStore = new GameLibraryStore(d.kv);
    await kvStore.importPgnText(PGN, 'compat.pgn');
    assert.equal((await kvStore.getSnapshot()).games.length, 1);
    d.kv.locked = true;

    await migrateExistingLibrary({
      owner: d.owner,
      kv: d.kv,
      db: d.db,
      reopen: () => d.reopen(),
    });

    const port = {
      owner: 'guest' as const,
      kv: d.kv,
      get db() {
        return d.db;
      },
      reopen: () => d.reopen(),
    };
    const bundle = await createPublishedStorageBundle(port, 'rehearsal');
    const store = await GameLibraryStore.forWorkspaceRehearsal(port);
    setActiveGameLibraryStore(store);

    // Preferences remain on KV.
    assert.match((await d.kv.getItem(StorageKeys.userPreferences.key)) ?? '', /compat/);
    assert.match((await d.kv.getItem(DEVICE_PREFERENCES_KEY)) ?? '', /haptics/);

    // Openings corpus facade still admits non-library keys.
    const corpus = new OpeningsCorpusKeyValueStorage(d.kv, async () => d.db);
    assert.match((await corpus.getItem(StorageKeys.userPreferences.key)) ?? '', /fr/);
    await assert.rejects(() => corpus.getItem(StorageKeys.gameLibrary.key), /consumer_suspended/);

    // Lot 03 import path on published + port.
    const imported = await persistPgnImportVerified({
      store,
      pgnText: PGN.replace('Compat', 'Compat2').replace('1. e4 e5', '1. d4 d5'),
      fileName: 'compat2.pgn',
      source: 'pgn-file',
      receivedCount: 1,
    });
    assert.equal(imported.verifiedIds.length, 1);
    assert.match(imported.report.storageBackend ?? '', /sqlite_v1/);
    assert.equal((await store.libraryCounts()).games, 2);

    // Personal backup via workspace port (.anychess may be gzip-wrapped).
    const backup = await workspaceBackup(port);
    assert.match(backup.fileText, /^ANYCHESS1\n/);
    assert.ok(backup.fileText.length > 100);

    // Sync readiness: library blob refused, not async_v1.
    const sync = await probeLibrarySyncReadiness(d.db, d.owner);
    assert.equal(sync.ready, false);

    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
});
