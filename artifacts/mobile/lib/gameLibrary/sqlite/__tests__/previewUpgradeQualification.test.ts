/**
 * In-place Preview upgrade qualification harness (Node).
 * Simulates: KV library → interrupted migration → resume → new SQLite writes →
 * source still intact → sync offline interrupt → personal backup.
 * No APK. Flags off by default; tests opt in only for the migration/sync gates.
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { createPublishedStorageBundle } from '../../../storage/productStorageServices.ts';
import { GameLibraryStore } from '../../GameLibraryStore.ts';
import { persistPgnImportVerified } from '../../importPipeline.ts';
import { setActiveGameLibraryStore } from '../../activeLibraryStore.ts';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { migrateExistingLibrary } from '../migrateExistingLibrary.ts';
import { maybeMigratePreviewLibrary } from '../maybeMigratePreviewLibrary.ts';
import {
  __setPreviewLibrarySqliteMigrateForTests,
  __setPreviewLibrarySqliteSyncForTests,
} from '../previewLibrarySqliteActivation.ts';
import {
  MemoryLibrarySyncRemote,
  ensureLibrarySyncSchema,
  eventDigest,
  loadLibrarySyncCheckpoint,
  replaceLibrarySyncOutbox,
  transferLibraryJournal,
} from '../librarySyncProtocol.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';
import { workspaceBackup } from '../workspaceRecovery.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import { lab } from './lab02c.ts';

const prevClient = process.env.EXPO_PUBLIC_APP_CLIENT;

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  __setPreviewLibrarySqliteMigrateForTests(null);
  __setPreviewLibrarySqliteSyncForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  if (prevClient === undefined) delete process.env.EXPO_PUBLIC_APP_CLIENT;
  else process.env.EXPO_PUBLIC_APP_CLIENT = prevClient;
});

const PGN = (n: number) => `[Event "Upg${n}"]
[White "W${n}"]
[Black "B${n}"]
[Result "1-0"]
[Date "2024.08.0${(n % 9) + 1}"]
[Site "https://lichess.org/upg${n}"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0
`;

test('upgrade qualification: interrupt-safe migrate, new writes, offline sync, backup, rollback sources', async () => {
  process.env.EXPO_PUBLIC_APP_CLIENT = 'preview';
  __setPreviewLibrarySqliteMigrateForTests(true);
  __setProductRehearsalRuntimeForTests(true);

  const d = await lab(0, { text: null });
  try {
    d.kv.locked = false;
    for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
      await d.kv.inject(key, value);
    }
    await d.kv.setItem(
      StorageKeys.userPreferences.key,
      JSON.stringify({ locale: 'fr', boardTheme: 'upgrade' }),
    );
    const kvStore = new GameLibraryStore(d.kv);
    for (let i = 0; i < 5; i++) await kvStore.importPgnText(PGN(i), `u${i}.pgn`);
    const before = await kvStore.getSnapshot();
    assert.equal(before.games.length, 5);
    const sourceBefore = await d.kv.getItem(StorageKeys.gameLibrary.key);
    d.kv.locked = true;

    // Interrupted migration: cut before_publish leaves async_v1.
    let cut = false;
    await assert.rejects(
      () =>
        migrateExistingLibrary({
          owner: d.owner,
          kv: d.kv,
          db: d.db,
          reopen: () => d.reopen(),
          labKind: 'android_preview_isolated',
          point: async (stage) => {
            if (!cut && stage === 'before_publish') {
              cut = true;
              throw Error('interrupted');
            }
          },
        }),
      /interrupted/,
    );
    assert.equal(cut, true);
    let route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'async_v1');
    assert.equal(await d.kv.getItem(StorageKeys.gameLibrary.key), sourceBefore);

    // Resume via startup hook.
    const migrated = await maybeMigratePreviewLibrary({
      db: d.db,
      kv: d.kv,
      owner: d.owner,
      reopen: () => d.reopen(),
    });
    assert.equal(migrated.status, 'migrated');
    route = await d.db.withTransaction((tx) => libraryRoute(tx, d.owner));
    assert.equal(route.backend, 'sqlite_v1');
    assert.ok(await d.kv.getItem(StorageKeys.gameLibrary.key));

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
    assert.equal((await store.libraryCounts()).games, 5);

    // New writes after upgrade.
    const added = await persistPgnImportVerified({
      store,
      pgnText: PGN(9),
      fileName: 'post-upgrade.pgn',
      source: 'file',
      receivedCount: 1,
    });
    assert.equal(added.verifiedIds.length, 1);
    assert.equal((await store.libraryCounts()).games, 6);
    assert.match((await d.kv.getItem(StorageKeys.userPreferences.key)) ?? '', /upgrade/);

    // Offline sync interrupt then resume (Memory remote — no production server).
    __setPreviewLibrarySqliteSyncForTests(true);
    await ensureLibrarySyncSchema(d.db);
    const generation = Number(route.generation ?? 0);
    const outbox = [];
    for (let i = 0; i < 6; i++) {
      const payload = JSON.stringify({ id: `sync-${i}`, n: i });
      outbox.push({
        kind: 'game' as const,
        id: `sync-${i}`,
        revision: 1,
        digest: await eventDigest(payload),
        payload,
      });
    }
    await replaceLibrarySyncOutbox(d.db, d.owner, generation, outbox);
    const remote = new MemoryLibrarySyncRemote();
    remote.interruptPushAt(1);
    await assert.rejects(
      () =>
        transferLibraryJournal({
          db: d.db,
          owner: d.owner,
          generation,
          remote,
          assertCurrent: () => undefined,
        }),
      /library_sync_offline/,
    );
    assert.equal((await loadLibrarySyncCheckpoint(d.db, d.owner, generation)).uploadedCursor, '0');
    let more = true;
    for (let i = 0; i < 10 && more; i++) {
      more = (
        await transferLibraryJournal({
          db: d.db,
          owner: d.owner,
          generation,
          remote,
          assertCurrent: () => undefined,
        })
      ).more;
    }
    assert.equal(remote.peek(generation).length, 6);

    // Rollback posture: historical source still present; backup after new writes.
    assert.ok(await d.kv.getItem(StorageKeys.gameLibrary.key));
    const backup = await workspaceBackup(port);
    assert.match(backup.fileText, /^ANYCHESS1\n/);
    assert.ok(backup.fileText.length > 100);

    bundle.invalidate();
  } finally {
    setActiveGameLibraryStore(null);
    clearProductRehearsalSession();
    if (d.db.usable) await d.db.close();
  }
});
