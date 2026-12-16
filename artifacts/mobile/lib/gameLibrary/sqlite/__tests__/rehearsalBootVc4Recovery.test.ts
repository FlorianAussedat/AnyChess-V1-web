/**
 * vc4 — resume vc3 leftover states without wipe (marker / owner / fixture / published).
 */
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { __setProductRehearsalRuntimeForTests } from '../isolatedRuntime.ts';
import { bootstrapProductRehearsalWorkspace } from '../productRehearsalBootstrap.ts';
import { clearProductRehearsalSession } from '../productRehearsalSession.ts';
import { createSqliteGameLibraryRepository } from '../createSqliteGameLibrary.ts';
import { recordWorkspace } from '../../../openingsSqlite/workspaceControl.ts';
import { ExpoOpeningsSqlDatabase } from '../../../openingsSqlite/ExpoOpeningsSqlDatabase.ts';
import { MemoryKeyValueStorage } from '../../../storage/KeyValueStorage.ts';
import { StorageKeys } from '../../../storage/StorageKeys.ts';
import { CLOUD_ACTIVE_USER_KEY } from '../../../cloud/syncableKeys.ts';
import { sourceKey } from '../migrationSource.ts';
import { buildRehearsalLibraryJson } from '../productRehearsalFixtures.ts';
import { libraryRoute } from '../migrationCoordinator.ts';
import {
  getActiveGameLibraryStore,
  setActiveGameLibraryStore,
} from '../../activeLibraryStore.ts';
import { pixelVc2PreferenceFixtures } from '../rehearsalPreferenceKeys.ts';

afterEach(() => {
  __setProductRehearsalRuntimeForTests(null);
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
});

async function openPath(path: string) {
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

async function harness(seed: {
  marker?: boolean;
  owner?: boolean;
  fixture?: boolean;
  source?: boolean;
  prefs?: boolean;
}) {
  const path = mkdtempSync(tmpdir() + '/rehearsal-vc4-rec-') + '/rehearsal-openings.db';
  let db = await openPath(path);
  await createSqliteGameLibraryRepository(db);
  if (seed.owner) await recordWorkspace(db, null, 'guest', null);
  if (seed.fixture) await db.run("INSERT INTO meta VALUES('fixture.02c','isolated')");
  const kv = new MemoryKeyValueStorage();
  if (seed.marker) await kv.setItem(StorageKeys.schemaVersion.key, '2');
  if (seed.owner) await kv.setItem(CLOUD_ACTIVE_USER_KEY, 'guest');
  if (seed.source) await kv.setItem(sourceKey, buildRehearsalLibraryJson(10));
  if (seed.prefs) {
    for (const [key, value] of Object.entries(pixelVc2PreferenceFixtures())) {
      await kv.setItem(key, value);
    }
  }
  return {
    kv,
    get db() {
      return db;
    },
    async reopen() {
      if (db.usable) await db.close();
      db = await openPath(path);
      return db;
    },
  };
}

test('vc4: resumes when marker+owner+fixture already present', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await harness({ marker: true, owner: true, fixture: true, source: true });
  const report = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(report.stage, 'ready');
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
  await d.db.close();
});

test('vc4: resumes preference residue + partial stamp (marker missing, owner set)', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await harness({ marker: false, owner: true, fixture: true, prefs: true });
  const report = await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  assert.equal(report.stage, 'ready');
  assert.equal(await d.kv.getItem(StorageKeys.schemaVersion.key), '2');
  await d.db.close();
});

test('vc4: second boot after publish keeps edits', async () => {
  __setProductRehearsalRuntimeForTests(true);
  const d = await harness({ marker: false, owner: false, fixture: false, prefs: true });
  await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  const route1 = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  const before = await getActiveGameLibraryStore().getSnapshot();
  await getActiveGameLibraryStore().renameGame(before.games[0]!.id, 'Vc4 Persist');
  clearProductRehearsalSession();
  setActiveGameLibraryStore(null);
  await bootstrapProductRehearsalWorkspace({
    kv: d.kv,
    openDb: async () => d.db,
    reopen: () => d.reopen(),
  });
  const route2 = await d.db.withTransaction((tx) => libraryRoute(tx, 'guest'));
  assert.equal(route2.generation, route1.generation);
  const after = await getActiveGameLibraryStore().getSnapshot();
  assert.equal(after.games.find((g) => g.id === before.games[0]!.id)?.displayName, 'Vc4 Persist');
  await d.db.close();
});
