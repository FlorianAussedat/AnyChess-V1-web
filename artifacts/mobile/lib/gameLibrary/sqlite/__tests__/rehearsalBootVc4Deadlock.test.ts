/**
 * Rehearsal vc4 — Expo serial-queue re-entrancy on the real product assembly.
 *
 * Unsafe pattern: OpeningsCorpusKeyValueStorage + ExpoOpeningsSqlDatabase queue.
 * Inside withTransaction, identity/getAllKeys or legacyItem schedules outer-handle
 * work behind BEGIN IMMEDIATE → permanent hang (Pixel vc3 splash).
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { migrateSynthetic } from '../migrationCoordinator.ts';
import { buildRehearsalLibraryJson } from '../productRehearsalFixtures.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { OpeningsCorpusKeyValueStorage } from '../../../openingsSqlite/OpeningsCorpusKeyValueStorage.ts';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../../cloud/syncableKeys.ts';
import { identity, sourceKey } from '../migrationSource.ts';
import { resolveMigrationKeyValueStorage } from '../migrationKv.ts';
import { bootstrapProductRehearsalWorkspace } from '../productRehearsalBootstrap.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import {
  getActiveGameLibraryStore,
  hasInjectedGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { libraryRoute } from '../migrationCoordinator.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function productQueuedAssembly(n = 5) {
  const path = mkdtempSync(tmpdir() + '/rehearsal-vc4-') + '/rehearsal-openings.db';
  async function open() {
    const handle = new DatabaseSync(path);
    return ExpoOpeningsSqlDatabase.connect({
      async execAsync(q) {
        handle.exec(q);
      },
      async getFirstAsync<T>(q: string, p = []) {
        return (handle.prepare(q).get(...p) ?? null) as T;
      },
      async getAllAsync<T>(q: string, p = []) {
        return handle.prepare(q).all(...p) as T[];
      },
      async runAsync(q, p = []) {
        handle.prepare(q).run(...(Array.isArray(p) ? p : Object.values(p)));
      },
      async closeAsync() {
        handle.close();
      },
    });
  }
  let db = await open();
  await createSqliteGameLibraryRepository(db);
  await recordWorkspace(db, null, 'guest', null);
  await db.run("INSERT INTO meta VALUES('fixture.02c','isolated')");

  const raw = new MemoryKeyValueStorage();
  await raw.setItem(StorageKeys.schemaVersion.key, '2');
  await raw.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
  await raw.setItem(sourceKey, buildRehearsalLibraryJson(n));

  const facade = new OpeningsCorpusKeyValueStorage(raw, async () => db);
  return {
    path,
    raw,
    facade,
    get db() {
      return db;
    },
    async reopen() {
      if (db.usable) await db.close();
      db = await open();
      return db;
    },
  };
}

test('vc4: identity via corpus facade inside withTransaction hangs (reproduction)', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await productQueuedAssembly(2);
  let settled = false;
  const work = d.db.withTransaction(async () => {
    await identity(d.facade, 'guest');
    settled = true;
  });
  const raced = await Promise.race([
    work.then(() => 'done' as const),
    new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), 400)),
  ]);
  assert.equal(raced, 'timeout');
  assert.equal(settled, false);
  // Do not await close — it shares the same serial queue behind the hung TX.
  void work.catch(() => {});
});

test('vc4: migrateSynthetic unwraps facade and completes on queued SQLite', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await productQueuedAssembly(5);
  assert.equal(resolveMigrationKeyValueStorage(d.facade), d.raw);
  const route = await migrateSynthetic({
    owner: 'guest',
    kv: d.facade,
    db: d.db,
    reopen: () => d.reopen(),
    labKind: 'android_product_rehearsal',
  });
  assert.equal(route.backend, 'sqlite_v1');
  await d.db.close();
});

test('vc4: bootstrap with corpus facade publishes without hang', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await productQueuedAssembly(0);
  // Virgin-ish: marker present from assembly, but bootstrap must still attach.
  // Clear marker to exercise stamp + session on the facade path used on device.
  await d.raw.removeItem(StorageKeys.schemaVersion.key);
  await d.raw.removeItem(sourceKey);
  const report = await bootstrapProductRehearsalWorkspace({
    kv: d.facade,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(report.stage, 'ready');
  assert.equal(hasInjectedGameLibraryStore(), true);
  const snap = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(snap.games.length, 100);
  const route = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  assert.equal(route.backend, 'sqlite_v1');
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  const second = await bootstrapProductRehearsalWorkspace({
    kv: d.facade,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(second.stage, 'ready');
  assert.equal(second.classification, 'stamped');
  await d.db.close();
});
